import { afterEach, beforeEach, expect, test } from 'bun:test';
import { rejects } from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, posix, sep, win32 } from 'node:path';
import {
  ingest,
  isManualPath,
  json,
  repositoryPath,
  sha256,
  verifyManual,
} from '../../tools/manual/core';
import {
  enqueueManual,
  nextQueueTask,
  releaseQueueTask,
  verifyQueue,
} from '../../tools/manual/queue';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'manual-portability-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test('Git preserves LF, CRLF and Latin-1 bytes on add and checkout with autocrlf enabled', async () => {
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'core.autocrlf=true', ...args], {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1' },
    });
  git('init', '--quiet');
  await copyFile(new URL('../../.gitattributes', import.meta.url), join(root, '.gitattributes'));
  const files = {
    'manuals/demo/source.roff': Buffer.from('.TH DEMO 1\n'),
    'manuals/demo/ir.json': Buffer.from('{}\n'),
    'manuals/demo/licenses/LICENSE': Buffer.from('First\r\nSecond\r\n'),
    'manuals/demo/provenance/original.html': Buffer.from('<p>café</p>\n', 'latin1'),
    'translation-queue/0123456789abcdef.json': Buffer.from('{}\n'),
    'translation-queue/nested/example.json': Buffer.from('{}\r\n'),
  };
  const names = Object.keys(files);
  for (const [name, bytes] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), bytes);
  }
  git('add', '--', ...names);
  for (const [name, bytes] of Object.entries(files)) {
    expect(git('show', `:${name}`)).toEqual(bytes);
    await rm(join(root, name));
  }
  git('checkout-index', '--', ...names);
  for (const [name, bytes] of Object.entries(files))
    expect(await readFile(join(root, name))).toEqual(bytes);
  expect(
    git('check-attr', '--all', '--', ...names, 'README.md')
      .toString()
      .trim()
      .split('\n'),
  ).toEqual(names.map((name) => `${name}: text: unset`));
});

const bytes = Buffer.from('<main><h1>NAME</h1><p>Show files.</p></main>\n');
const manual = `manuals/gnu/tools/1.0/default/1/demo/${sha256(bytes).slice(0, 12)}`;
function source() {
  return ingest(root, {
    identity: {
      provider: 'gnu',
      product: 'tools',
      version: '1.0',
      variant: 'default',
      section: '1',
      name: 'demo',
    },
    format: 'html',
    bytes,
  });
}

test('Windows and POSIX paths yield the same saved path and queue ID', async () => {
  const leaf = await source();
  expect(repositoryPath('/repo', posix.join('/repo', manual), posix)).toBe(manual);
  expect(repositoryPath('C:\\repo', win32.join('C:\\repo', manual), win32)).toBe(manual);
  expect((await verifyManual(root, leaf)).manual).toBe(manual);
  const job = await enqueueManual(root, leaf);
  expect(job.manual).toBe(manual);
  expect(job.id).toBe(
    sha256(`${manual}\n${job.draft.sourceSha256}\n${job.draft.irSha256}`).slice(0, 16),
  );
  expect((await verifyQueue(root))[0].manual).toBe(manual);
  await releaseQueueTask(root, job.id, undefined, 'Hold for review.', true);
  expect((await verifyQueue(root))[0].status).toBe('blocked');
});

test('rejects noncanonical manual paths when reading an existing job by ID', async () => {
  const leaf = await source();
  const job = await enqueueManual(root, leaf);
  const file = join(root, 'translation-queue', `${job.id}.json`);
  expect(isManualPath(job.manual)).toBe(true);
  for (const path of [
    manual.replaceAll('/', '\\'),
    manual.replace('gnu/tools', 'gnu\\tools'),
    manual.replace('gnu/', 'gnu//'),
    manual.replace('gnu/', './gnu/'),
    manual.replace('gnu/', 'extra/../gnu/'),
    `/${manual}`,
    `${manual}/`,
  ]) {
    expect(isManualPath(path)).toBe(false);
    await writeFile(file, json({ ...job, manual: path }));
    await rejects(nextQueueTask(root, 'test-worker', 1, job.id), /canonical manuals/);
  }
});

test('native path checks reject escapes, symlinks and POSIX backslash aliases', async () => {
  const leaf = await source();
  expect(() => repositoryPath('/repo', '/repo-other/demo', posix)).toThrow();
  expect(() => repositoryPath('C:\\repo', 'D:\\repo\\demo', win32)).toThrow();
  const outside = join(root, 'manuals-other');
  await mkdir(outside);
  await rejects(enqueueManual(root, 'manuals/../manuals-other'), /must be below manuals/);
  await symlink(outside, join(root, 'manuals', 'escape'), 'junction');
  await rejects(enqueueManual(root, 'manuals/escape'), /escapes manuals/);
  if (sep === '/') {
    const alias = join(root, manual.replace('gnu/tools', 'gnu\\tools'));
    await cp(leaf, alias, { recursive: true });
    expect(() => repositoryPath(root, alias)).toThrow(/backslash/);
    await rejects(enqueueManual(root, alias), /Manifest identity/);
  }
  expect(await readdir(join(root, 'translation-queue'))).toEqual([]);
});
