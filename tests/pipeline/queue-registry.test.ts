import { afterEach, expect, test } from 'bun:test';
import { rejects } from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ingest, json, loadIR } from '../../tools/manual/core';
import {
  enqueueManual,
  listQueue,
  nextQueueTask,
  type QueueJob,
  releaseQueueTask,
  saveQueueBatch,
  verifyQueue,
} from '../../tools/manual/queue';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function add(root: string, name: string) {
  const leaf = await ingest(root, {
    identity: {
      provider: 'gnu',
      product: 'tools',
      version: '1.0',
      variant: 'default',
      section: '1',
      name,
    },
    format: 'html',
    bytes: new TextEncoder().encode(`<main><h1>NAME</h1><p>${name} displays files.</p></main>`),
  });
  return enqueueManual(root, leaf);
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'manual-registry-'));
  roots.push(root);
  const job = await add(root, 'demo');
  const queue = join(root, 'translation-queue');
  const file = join(queue, `${job.id}.json`);
  const registry = join(queue, 'registry.json');
  const intake = join(queue, 'intakes', 'batch.json');
  return { root, job, queue, file, registry, intake };
}

const record = (job: QueueJob) => ({
  jobId: job.id,
  sourceSha256: job.draft.sourceSha256,
  irSha256: job.draft.irSha256,
  segments: job.segmentCount,
  status: 'pending',
});

test('verification never initializes an absent or empty queue or rebuilds its registry', async () => {
  const { root, job, queue, registry } = await fixture();
  await rm(registry);
  await rejects(verifyQueue(root), /registry\.json/);
  await rejects(enqueueManual(root, job.manual), /registry\.json.*Restore/);
  await rejects(readFile(registry), /ENOENT/);
  await rm(queue, { recursive: true });
  await rejects(verifyQueue(root), /translation-queue/);
  await mkdir(queue);
  await writeFile(registry, '{}');
  await rejects(verifyQueue(root), /Empty .*registry\.json/);
});

test('retry preserves a checkpoint and refuses either half of an interrupted registration', async () => {
  const { root, job, file, registry } = await fixture();
  const task = await nextQueueTask(root, 'worker', 1);
  if (!task) throw new Error('Missing queue task.');
  const saved = await saveQueueBatch(root, job.id, task.claimToken, {
    ...job.draft,
    segments: { [task.request.segments[0].id]: '名前' },
  });
  const checkpoint = await readFile(file, 'utf8');
  const ledger = await readFile(registry, 'utf8');
  expect(await enqueueManual(root, job.manual)).toEqual(saved);
  expect(await readFile(registry, 'utf8')).toBe(ledger);

  await writeFile(registry, '{}');
  await rejects(verifyQueue(root), new RegExp(job.id));
  await rejects(enqueueManual(root, job.manual), /Unregistered.*Restore/);
  expect(await readFile(file, 'utf8')).toBe(checkpoint);
  expect(await readFile(registry, 'utf8')).toBe('{}');

  await writeFile(registry, ledger);
  await rm(file);
  await rejects(verifyQueue(root), new RegExp(job.id));
  await rejects(enqueueManual(root, job.manual), /Missing registered job.*Restore/);
  await rejects(readFile(file), /ENOENT/);
  expect(await readFile(registry, 'utf8')).toBe(ledger);
});

test('only registry.json is reserved and duplicate IDs or incorrect bindings fail', async () => {
  const { root, job, queue, file, registry } = await fixture();
  const extra = join(queue, 'unexpected.json');
  await writeFile(extra, '{}');
  await rejects(listQueue(root), /unexpected\.json/);
  await rm(extra);
  const row = `"${job.id}":${job.segmentCount}`;
  await writeFile(registry, `{${row},${row}}`);
  await rejects(verifyQueue(root), /registry\.json.*unique/);
  await writeFile(registry, json({ [job.id]: job.segmentCount + 1 }));
  await rejects(verifyQueue(root), new RegExp(job.id));
  await writeFile(registry, json({ [job.id]: job.segmentCount }));
  await writeFile(file, json({ ...job, manual: job.manual.replace('/demo/', '/other/') }));
  await rejects(verifyQueue(root), /mismatched identity/);
  await writeFile(file, '');
  await rejects(enqueueManual(root, job.manual), new RegExp(job.id));
  expect(await readFile(file, 'utf8')).toBe('');
  await rm(registry);
  await symlink(file, registry);
  await rejects(enqueueManual(root, job.manual), /regular file.*registry\.json/);
});

test('old and current IR share a manual, with or without historical intake records', async () => {
  const { root, job, queue, registry, intake } = await fixture();
  await releaseQueueTask(root, job.id, undefined, 'Superseded IR', true);
  const { ir, leaf } = await loadIR(root, job.manual);
  ir.extraction.warnings.push('Additional parser check.');
  await writeFile(join(leaf, 'ir.json'), json(ir));
  const current = await enqueueManual(root, leaf);
  expect(Object.keys(JSON.parse(await readFile(registry, 'utf8')))).toEqual(
    [job.id, current.id].sort(),
  );
  const analysis = join(queue, 'intakes', 'analysis');
  await mkdir(analysis, { recursive: true });
  await writeFile(join(analysis, 'nested.json'), 'not an intake');
  const old = { ...record(job), manual: job.manual };
  const updated = { ...record(current), newLeaf: current.manual };
  await writeFile(intake, json({ records: [updated] }));
  expect(await verifyQueue(root)).toHaveLength(2);
  await writeFile(intake, json({ records: [old, updated] }));
  expect(await verifyQueue(root)).toHaveLength(2);

  for (const change of [
    { jobId: 'f'.repeat(16) },
    { manual: 'manuals/wrong' },
    { sourceSha256: '0'.repeat(64) },
    { irSha256: current.draft.irSha256 },
    { segments: job.segmentCount + 1 },
  ]) {
    await writeFile(intake, json({ records: [{ ...old, ...change }] }));
    await rejects(verifyQueue(root), /batch\.json/);
  }
  await writeFile(intake, json({ records: [{ ...updated, newLeaf: 'wrong' }] }));
  await rejects(verifyQueue(root), /batch\.json/);
  await writeFile(intake, json({ records: [old, old] }));
  await rejects(verifyQueue(root), /Duplicate job/);
  await writeFile(intake, json({ records: [old, updated] }));
  await rm(join(queue, `${current.id}.json`));
  await writeFile(registry, json({ [job.id]: job.segmentCount }));
  await rejects(verifyQueue(root), new RegExp(current.id));
  await rejects(enqueueManual(root, leaf), /batch\.json.*Restore/);
});

const baseCheck = fileURLToPath(new URL('../../tools/manual/queue-base.ts', import.meta.url));

test('PR check protects the actual base, including pre-registry jobs and direct intake rows', async () => {
  const { root, job, queue, file, registry, intake } = await fixture();
  const options = {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' },
  };
  const git = (...args: string[]) => execFileSync('git', args, options).toString().trim();
  function commit() {
    git('add', '--', 'translation-queue');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  }
  const compare = (base: string) => Bun.spawnSync([process.execPath, baseCheck, base], options);
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  const kept = await add(root, 'kept');
  const analysis = join(queue, 'intakes', 'analysis');
  await mkdir(analysis, { recursive: true });
  await writeFile(join(analysis, 'other.json'), '{}');
  const records = [{ ...record(job), manual: job.manual }];
  await writeFile(intake, json({ records }));
  const ledger = await readFile(registry, 'utf8');
  await rm(registry);
  const legacy = commit();
  await writeFile(registry, ledger);
  await rm(analysis, { recursive: true });
  await releaseQueueTask(root, job.id, undefined, 'Paused', true);
  await writeFile(intake, json({ records, status: 'updated' }));
  const base = commit();
  expect(compare(legacy).exitCode).toBe(0);
  expect(compare('0'.repeat(40)).exitCode).not.toBe(0);
  expect(compare('--help').exitCode).not.toBe(0);

  await writeFile(registry, json({ [kept.id]: kept.segmentCount }));
  commit();
  expect(compare(base).stderr.toString()).toContain(job.id);
  await writeFile(registry, ledger);
  await writeFile(intake, json({ records: [] }));
  commit();
  expect(compare(base).stderr.toString()).toContain(job.id);
  await rm(intake);
  commit();
  expect(compare(base).stderr.toString()).toContain('batch.json');
  await rm(file);
  await writeFile(registry, json({ [kept.id]: kept.segmentCount }));
  commit();
  expect(await verifyQueue(root)).toHaveLength(1);
  for (const reference of [legacy, base]) {
    const result = compare(reference);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.toString()).toContain(job.id);
  }
});
