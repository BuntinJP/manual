import { execFileSync } from 'node:child_process';

// CI only. Compare committed trees, including when the base predates registry.json.
const base = process.argv[2];
if (!base || !/^[a-f0-9]{40}$/.test(base)) throw new Error('Expected a full PR base commit SHA.');

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' });
const registry = 'translation-queue/registry.json';
function registrations(ref: string, path: string): Record<string, number> {
  const data = JSON.parse(git('cat-file', 'blob', `${ref}:${path}`));
  if (path === registry) return data;
  return Object.fromEntries(
    data.records.map((record: { jobId: string; segments: number }) => [
      record.jobId,
      record.segments,
    ]),
  );
}

// No rename pairing: moving an existing job or intake must surface as a deletion.
const changes = git(
  'diff',
  '--no-renames',
  '--no-ext-diff',
  '--no-textconv',
  '--name-status',
  '--diff-filter=DMT',
  '-z',
  `${base}^{commit}`,
  'HEAD',
  '--',
  ':(glob)translation-queue/*.json',
  ':(glob)translation-queue/intakes/*.json',
).split('\0');

for (let i = 0; i < changes.length - 1; i += 2) {
  const status = changes[i];
  const path = changes[i + 1];
  if (status !== 'M') throw new Error(`Removed or replaced ${JSON.stringify(path)} from PR base.`);
  // Job contents can change as work progresses. verifyQueue checks their identities.
  if (path !== registry && !path.startsWith('translation-queue/intakes/')) continue;
  const current = registrations('HEAD', path);
  for (const [id, count] of Object.entries(registrations(base, path))) {
    if (current[id] !== count)
      throw new Error(
        `Lost or changed registration ${id} in ${JSON.stringify(path)} since PR base.`,
      );
  }
}
