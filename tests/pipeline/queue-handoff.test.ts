import { afterEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ingest } from '../../tools/manual/core';
import {
  completeQueueTask,
  enqueueManual,
  nextQueueTask,
  saveQueueBatch,
  verifyQueue,
} from '../../tools/manual/queue';
import type { queueHandoff } from '../../tools/manual/queue-handoff';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function directory() {
  const root = await mkdtemp(join(tmpdir(), 'manual-handoff-'));
  roots.push(root);
  return root;
}

// Normal queue validation and builds also work on a source archive without Git.
const gitTest = test.skipIf(!Bun.which('git'));
const env = {
  PATH: process.env.PATH,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_ALLOW_PROTOCOL: 'file',
};
function git(root: string, ...args: string[]) {
  return execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
    { cwd: root, env, encoding: 'utf8' },
  ).trim();
}
function commit(root: string) {
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'synthetic checkpoint', '--allow-empty');
  return git(root, 'rev-parse', 'HEAD');
}

const cliPath = fileURLToPath(new URL('../../tools/manual/queue-cli.ts', import.meta.url));
function handoff(root: string, ok: boolean, token?: string) {
  const { stdout, stderr, exitCode } = Bun.spawnSync([process.execPath, cliPath, 'handoff'], {
    cwd: root,
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  expect(exitCode).toBe(ok ? 0 : 1);
  const output = stdout.toString();
  expect(stderr.toString()).toBe('');
  expect(output).not.toContain('PRIVATE');
  if (token) expect(output).not.toContain(token);
  const report = JSON.parse(output) as Awaited<ReturnType<typeof queueHandoff>>;
  expect(report.ok).toBe(ok);
  return report;
}

async function project(material = false) {
  const root = await directory();
  git(root, 'init', '-q', '--template=');
  await writeFile(join(root, '.gitignore'), 'translation-queue/.lock\n*.tmp\n.DS_Store\n');
  commit(root);
  return register(root, material);
}

async function register(root: string, material = false) {
  const leaf = await ingest(root, {
    identity: {
      provider: 'gnu',
      product: 'tools',
      version: '1',
      variant: 'default',
      section: '1',
      name: 'demo',
    },
    format: 'html',
    bytes: Buffer.from('<main><h1>PRIVATE heading</h1><p>PRIVATE source</p></main>'),
    materials: material
      ? [
          {
            role: 'license',
            path: 'licenses/COPYING',
            bytes: Buffer.from('PRIVATE material'),
            origin: 'fixture',
          },
        ]
      : [],
  });
  const { id, manual } = await enqueueManual(root, leaf);
  return { root, manual, job: `translation-queue/${id}.json` };
}

async function save(root: string, limit: number) {
  const next = await nextQueueTask(root, 'PRIVATE worker', limit);
  if (!next) throw new Error('Expected a translation task.');
  await saveQueueBatch(
    root,
    next.id,
    next.claimToken,
    {
      schemaVersion: 1,
      sourceSha256: next.request.sourceSha256,
      irSha256: next.request.irSha256,
      locale: 'ja',
      segments: Object.fromEntries(next.request.segments.map(({ id }) => [id, 'PRIVATE 訳文'])),
    },
    'PRIVATE note',
  );
}

test('verify runs without Git but handoff fails closed', async () => {
  const root = await directory();
  await register(root);
  const run = (command: string) =>
    Bun.spawnSync([process.execPath, cliPath, command], {
      cwd: root,
      env: { PATH: root },
      stdout: 'pipe',
      stderr: 'pipe',
    });
  expect(run('verify').exitCode).toBe(0);
  const result = run('handoff');
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout.toString())).toMatchObject({ ok: false, head: null, total: 1 });
});

gitTest('handoff requires the Git root and a commit', async () => {
  const root = await directory();
  await register(root);
  expect(await verifyQueue(root)).toHaveLength(1);
  expect(handoff(root, false).issues).toContainEqual({ path: '.', reason: 'not-git-root' });
  git(root, 'init', '-q', '--template=');
  expect(handoff(root, false).issues).toContainEqual({ path: '.', reason: 'no-head' });
  const head = commit(root);
  expect(handoff(root, true)).toMatchObject({ head, total: 1, issues: [] });
  const nested = join(root, 'nested');
  await mkdir(nested);
  await register(nested);
  expect(handoff(nested, false).issues).toContainEqual({ path: '.', reason: 'not-git-root' });
});

gitTest('handoff rejects a missing queue and a committed intake without jobs', async () => {
  const root = await directory();
  git(root, 'init', '-q', '--template=');
  commit(root);
  expect(handoff(root, false).issues).toContainEqual({
    path: 'translation-queue/',
    reason: 'missing',
  });

  await mkdir(join(root, 'translation-queue/intakes'), { recursive: true });
  await writeFile(join(root, 'translation-queue/intakes/candidate.md'), 'Unconfirmed candidate');
  commit(root);
  expect(handoff(root, false).issues).toContainEqual({
    path: 'translation-queue/',
    reason: 'invalid-queue',
  });
});

gitTest(
  'registration and partial saves must reach HEAD before another checkout resumes',
  async () => {
    const { root, job, manual } = await project();
    expect(await verifyQueue(root)).toHaveLength(1);
    const added = handoff(root, false);
    for (const path of [
      job,
      ...[
        'source.html',
        'manifest.json',
        'ir.json',
        'translation/request.ja.json',
        'translation/glossary.json',
      ].map((name) => `${manual}/${name}`),
    ])
      expect(added.issues).toContainEqual({ path, reason: 'untracked' });

    commit(root);
    await save(root, 1);
    expect((await verifyQueue(root))[0].savedSegments).toBe(1);
    expect(handoff(root, false).issues).toEqual([{ path: job, reason: 'unstaged' }]);
    git(root, 'add', '--', job);
    expect(handoff(root, false).issues).toEqual([{ path: job, reason: 'staged' }]);
    await appendFile(join(root, job), '\n');
    const both = handoff(root, false);
    expect(both.issues).toContainEqual({ path: job, reason: 'unstaged' });
    expect(both.issues).toContainEqual({ path: job, reason: 'staged' });

    const head = commit(root);
    const sender = handoff(root, true);
    expect(sender).toEqual({
      ok: true,
      head,
      total: 1,
      counts: { pending: 1, blocked: 0, in_progress: 0, done: 0 },
      issues: [],
    });
    const receiver = await directory();
    git(root, 'clone', '-q', '--no-hardlinks', root, receiver);
    expect(handoff(receiver, true)).toEqual(sender);
    const next = await nextQueueTask(receiver, 'receiver', 1);
    expect(next?.savedSegments).toBe(1);
    expect(next?.request.segments[0].id).toBe('s0002');
  },
);

gitTest(
  'committed claims, ignored locks and partial writes are reported without disclosure or repair',
  async () => {
    const { root, job, manual } = await project();
    const task = await nextQueueTask(root, 'PRIVATE worker', 1);
    if (!task) throw new Error('Expected a claim.');
    commit(root);
    expect(handoff(root, false, task.claimToken).issues).toEqual([
      { path: job, reason: 'in_progress' },
    ]);
    const before = await readFile(join(root, job), 'utf8');
    const lock = 'translation-queue/.lock';
    const temporary = `${job}.write.tmp`;
    const request = `${manual}/translation/request.ja.json.write.tmp`;
    for (const file of [lock, temporary, request]) await writeFile(join(root, file), 'PRIVATE');
    const index = await readFile(join(root, '.git/index'));
    const report = handoff(root, false, task.claimToken);
    expect(report.counts?.in_progress).toBe(1);
    expect(report.issues).toContainEqual({ path: job, reason: 'in_progress' });
    expect(report.issues).toContainEqual({ path: lock, reason: 'lock' });
    for (const path of [temporary, request])
      expect(report.issues).toContainEqual({ path, reason: 'temporary' });
    expect(await readFile(join(root, '.git/index'))).toEqual(index);
    expect(await readFile(join(root, job), 'utf8')).toBe(before);
    for (const file of [lock, temporary, request])
      expect(await readFile(join(root, file), 'utf8')).toBe('PRIVATE');

    git(root, 'add', '-f', '--', lock, temporary);
    commit(root);
    const tracked = handoff(root, false, task.claimToken);
    expect(tracked.issues).toContainEqual({ path: lock, reason: 'lock' });
    expect(tracked.issues).toContainEqual({ path: temporary, reason: 'temporary' });
    await writeFile(join(root, job), 'PRIVATE invalid JSON');
    commit(root);
    const invalid = handoff(root, false);
    expect(invalid.total).toBeNull();
    expect(invalid.issues).toContainEqual({ path: 'translation-queue/', reason: 'invalid-queue' });
  },
);

gitTest('ignored materials and hidden index changes cannot pass as committed', async () => {
  const { root, manual } = await project(true);
  const license = `${manual}/licenses/COPYING`;
  const glossary = `${manual}/translation/glossary.json`;
  await appendFile(join(root, '.gitignore'), 'manuals/**/licenses/\n');
  commit(root);
  expect(handoff(root, false).issues).toEqual([{ path: license, reason: 'ignored' }]);
  git(root, 'add', '-f', '--', license);
  commit(root);
  git(root, 'update-index', '--assume-unchanged', '--', glossary);
  await appendFile(join(root, glossary), '\n');
  expect(handoff(root, false).issues).toContainEqual({
    path: glossary,
    reason: 'unchecked-index-entry',
  });
});

gitTest(
  'missing artifacts are named even after committing deletions that break queue verification',
  async () => {
    const { root, manual } = await project(true);
    await writeFile(join(root, manual, 'source.html'), 'PRIVATE changed source');
    commit(root);
    expect(handoff(root, false).issues).toEqual([
      { path: 'translation-queue/', reason: 'invalid-queue' },
    ]);
    const paths = [
      'source.html',
      'ir.json',
      'licenses/COPYING',
      'translation/request.ja.json',
      'translation/glossary.json',
    ].map((name) => `${manual}/${name}`);
    for (const path of paths) await rm(join(root, path));
    commit(root);
    const report = handoff(root, false);
    for (const path of paths) expect(report.issues).toContainEqual({ path, reason: 'missing' });
    const manifest = `${manual}/manifest.json`;
    await rm(join(root, manifest));
    expect(handoff(root, false).issues).toContainEqual({ path: manifest, reason: 'missing' });
  },
);

gitTest(
  'done jobs require the accepted text, review and corresponding generated outputs',
  async () => {
    const { root, manual } = await project();
    await save(root, 20);
    const review = await nextQueueTask(root, 'PRIVATE reviewer');
    if (!review) throw new Error('Expected a review task.');
    await writeFile(
      join(root, manual, 'translation/review.md'),
      [review.request.sourceSha256, review.request.irSha256, review.draftSha256].join('\n'),
    );
    await completeQueueTask(root, review.id, review.claimToken);
    commit(root);
    expect(handoff(root, true).counts?.done).toBe(1);
    const temporary = 'src/data/manual-catalog.json.tmp';
    await writeFile(join(root, temporary), 'PRIVATE');
    expect(handoff(root, false).issues).toContainEqual({ path: temporary, reason: 'temporary' });
    await rm(join(root, temporary));

    const paths = [
      `${manual}/translation/ja.json`,
      `${manual}/translation/review.md`,
      `${manual}/rendered/ja.md`,
      `src/content/docs/${manual}.md`,
      'src/content/docs/gnu/home.md',
      'src/data/manual-catalog.json',
    ];
    for (const path of paths) await rm(join(root, path));
    commit(root);
    const report = handoff(root, false);
    for (const path of paths) expect(report.issues).toContainEqual({ path, reason: 'missing' });
  },
);

gitTest(
  'scope includes ignored intake data and both sides of renames but excludes unrelated edits and OS files',
  async () => {
    const { root, manual } = await project();
    const old = 'translation-queue/intakes/old.md';
    const incoming = 'translation-queue/intakes/- name\twith\nline [1].md';
    await mkdir(join(root, 'translation-queue/intakes'));
    await writeFile(join(root, old), 'old');
    await writeFile(join(root, 'incoming'), 'new');
    await writeFile(join(root, 'README.md'), 'before');
    commit(root);
    await writeFile(join(root, 'README.md'), 'after');
    await writeFile(join(root, 'manuals/other.md'), 'unrelated');
    await writeFile(join(root, manual, '.DS_Store'), 'metadata');
    await writeFile(join(root, 'translation-queue/._note'), 'metadata');
    await writeFile(join(root, 'translation-queue/intakes/.DS_Store'), 'metadata');
    handoff(root, true);

    git(root, 'mv', '--', old, 'outside');
    git(root, 'mv', '--', 'incoming', incoming);
    const ignored = 'translation-queue/intakes/archive/record.json';
    await appendFile(join(root, '.gitignore'), 'translation-queue/intakes/archive/\n');
    await mkdir(join(root, 'translation-queue/intakes/archive'));
    await writeFile(join(root, ignored), 'PRIVATE data');
    const report = handoff(root, false);
    for (const path of [old, incoming])
      expect(report.issues).toContainEqual({ path, reason: 'staged' });
    expect(report.issues).toContainEqual({ path: old, reason: 'missing' });
    expect(report.issues).toContainEqual({ path: ignored, reason: 'ignored' });
    expect(report.issues).toHaveLength(4);
  },
);
