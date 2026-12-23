import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { manualProviders } from '../../src/lib/providers';
import { listQueue, type QueueJob, verifyQueue } from './queue';
import { manifestSchema } from './schema';

type Issue = { path: string; reason: string };
const paths = ['--', 'translation-queue', 'manuals', 'src/content/docs', 'src/data'];

function git(root: string, ...args: string[]) {
  try {
    const result = Bun.spawnSync(
      ['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
      {
        cwd: root,
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'ignore',
      },
    );
    return result.success ? result.stdout.toString() : null;
  } catch {
    return null;
  }
}

async function requireArtifacts(
  root: string,
  manual: string,
  required: Set<string>,
  issues: Issue[],
) {
  for (const name of [
    'manifest.json',
    'ir.json',
    'translation/glossary.json',
    'translation/request.ja.json',
  ])
    required.add(`${manual}/${name}`);

  // Read only the manifest, even if verifyQueue failed on a missing source or material.
  const path = `${manual}/manifest.json`;
  try {
    const manifest = manifestSchema.parse(JSON.parse(await readFile(join(root, path), 'utf8')));
    required.add(`${manual}/source.${manifest.source.format}`);
    if (manifest.source.format === 'roff') {
      required.add(`${manual}/parser/mandoc.html`);
      required.add(`${manual}/parser/diagnostics.txt`);
    }
    for (const material of manifest.materials ?? []) {
      if (
        !/^(licenses|provenance)\/[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(material.path) ||
        material.path.split('/').includes('..')
      )
        throw new Error('Invalid material path.');
      required.add(`${manual}/${material.path}`);
    }
  } catch {
    issues.push({ path, reason: 'invalid-or-missing-manifest' });
  }
}

function inspectFiles(root: string, manuals: Set<string>, required: Set<string>, issues: Issue[]) {
  const index = git(root, 'ls-files', '-v', '--stage', '-z', ...paths);
  // Report a rename as separate deletion/addition so either side can cross the scope boundary.
  const status = git(
    root,
    'status',
    '--porcelain=v1',
    '-z',
    '--no-renames',
    '--untracked-files=all',
    '--ignored=traditional',
    ...paths,
  );
  if (index === null || status === null) {
    issues.push({ path: '.', reason: 'git-check-failed' });
    return;
  }
  const related = (path: string) =>
    path === 'translation-queue' ||
    path.startsWith('translation-queue/') ||
    manuals.has(path.split('/', 8).join('/')) ||
    required.has(path) ||
    (path.endsWith('.tmp') &&
      (required.has(path.slice(0, -4)) || required.has(path.replace(/\.[^./]+\.tmp$/, ''))));

  // Include clean tracked locks and temporary files. With -v --stage, only H 100... is
  // a regular file without skip-worktree or assume-unchanged hiding local edits.
  const present = new Set<string>();
  for (const entry of index.split('\0')) {
    const path = entry.slice(entry.indexOf('\t') + 1);
    if (!related(path)) continue;
    present.add(path);
    if (!entry.startsWith('H 100')) issues.push({ path, reason: 'unchecked-index-entry' });
  }

  for (const entry of status.split('\0')) {
    const path = entry.slice(3);
    if (!related(path)) continue;
    const xy = entry.slice(0, 2);
    if (xy === '??' || xy === '!!') {
      if (!required.has(path) && /(^|\/)(\.DS_Store|\._[^/]*|Thumbs\.db|desktop\.ini)$/.test(path))
        continue;
      present.add(path);
      issues.push({ path, reason: xy === '??' ? 'untracked' : 'ignored' });
    } else {
      if (xy.includes('D')) {
        present.delete(path);
        required.add(path);
      }
      if (xy[0] !== ' ') issues.push({ path, reason: 'staged' });
      if (xy[1] !== ' ') issues.push({ path, reason: 'unstaged' });
    }
  }
  for (const path of present) {
    if (path === 'translation-queue/.lock') issues.push({ path, reason: 'lock' });
    if (path.endsWith('.tmp')) issues.push({ path, reason: 'temporary' });
  }
  for (const path of required) {
    if (!present.has(path)) issues.push({ path, reason: 'missing' });
  }
}

export async function queueHandoff(root: string) {
  const issues: Issue[] = [];
  const atRoot = git(root, 'rev-parse', '--show-prefix')?.trim() === '';
  const readHead = () => git(root, 'rev-parse', '--verify', 'HEAD^{commit}')?.trim() || null;
  const head = atRoot ? readHead() : null;
  const queue = 'translation-queue/';
  // Validation errors can contain source text. Recover only the scope for missing-file diagnostics.
  let jobs: Pick<QueueJob, 'id' | 'manual' | 'status'>[] | null;
  try {
    jobs = await verifyQueue(root);
  } catch {
    issues.push({ path: queue, reason: 'invalid-queue' });
    jobs = await listQueue(root).catch(() => null);
  }
  if (!existsSync(join(root, queue))) issues.push({ path: queue, reason: 'missing' });
  else if (jobs?.length === 0) issues.push({ path: queue, reason: 'invalid-queue' });
  const counts = { pending: 0, in_progress: 0, blocked: 0, done: 0 };
  const required = new Set<string>();
  const manuals = new Set<string>();
  for (const { id, manual, status } of jobs ?? []) {
    counts[status]++;
    const path = `translation-queue/${id}.json`;
    required.add(path);
    if (status === 'in_progress') issues.push({ path, reason: 'in_progress' });
    if (!/^manuals\/(?:[a-z0-9][a-z0-9._+-]*\/){6}[a-f0-9]{12}$/.test(manual)) {
      issues.push({ path, reason: 'invalid-manual' });
      continue;
    }
    manuals.add(manual);
    if (status !== 'done') continue;
    required.add(`${manual}/translation/ja.json`);
    required.add(`${manual}/translation/review.md`);
    required.add(`${manual}/rendered/ja.md`);
    required.add(`src/content/docs/${manual}.md`);
    required.add('src/data/manual-catalog.json');
    const provider = manual.split('/')[1];
    if (manualProviders.some((item) => item.id === provider && !item.legacyDirectory))
      required.add(`src/content/docs/${provider}/home.md`);
  }
  for (const manual of manuals) await requireArtifacts(root, manual, required, issues);

  if (!atRoot) issues.push({ path: '.', reason: 'not-git-root' });
  else {
    if (!head) issues.push({ path: '.', reason: 'no-head' });
    inspectFiles(root, manuals, required, issues);
    if (head && head !== readHead()) issues.push({ path: '.', reason: 'head-changed' });
  }
  return {
    ok: issues.length === 0,
    head,
    total: jobs?.length ?? null,
    counts: jobs ? counts : null,
    issues,
  };
}
