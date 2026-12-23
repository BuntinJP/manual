# Translation queue

`bun run content:queue add` creates one `<job-id>.json` per preserved source and IR
revision here. Each job holds its draft, current claim and handoff history. Commit
the job, `registry.json` and the corresponding `manuals/` artifacts together.

`registry.json` maps each job ID to its original segment count, sorted by ID.
The ID binds the manual path, source hash and IR hash. Keep blocked jobs in the
registry when replacing an IR, even when both jobs share a manual directory.

`bun run content:queue verify` checks both directions of the registry and the
records in `intakes/*.json` directly under `intakes/`. These historical records
cover a subset of jobs. Their status can differ from the current status. Local
verification needs no Git history and never regenerates missing entries. PR CI
also runs `bun tools/manual/queue-base.ts <base-commit-sha>` against the checked
out merge commit to catch deletions even when all local evidence is gone.

Use `bun run content:queue next --worker CHAT_ID --max-segments 20` to claim a
bounded batch with source references and an agent request. Use `save` before the
usage limit to checkpoint even an incomplete batch. `list` is read-only.

Only one checkout owns the queue at a time. The local lock protects concurrent
commands in that checkout; it does not coordinate independent Git worktrees or
machines. Do not edit job JSON by hand or delete it to recover a claim. Stop the
previous worker and use `recover`, preserving drafts and invalidating old tokens.

## Superseding a completed IR

Move the original `ir.json`, `translation/request.ja.json`, `translation/ja.json`
and `translation/review.md` unchanged to `translation/revisions/<oldIrSha256>.<filename>`.
Reparse the same source, then run `bun run content:queue supersede --id OLD_ID --note 'reason'`.
This checks the four records and blocks only a replaced, completed job. Keep its
registry and intake entries. Use `add` for the new IR. Reuse text via `save` only
after comparing all segments including protected content, then review and `complete`.

## Interrupted registration

`add` writes the job first, then replaces the registry under the same lock.
If either side is missing, stop queue writers and follow the lock recovery
instructions below. Preserve existing drafts and history. Restore missing files
or rows from the last known good commit or backup, keeping any newer work.
If a new job survived its first registration but its row was never written,
check its ID, manual, source and IR against the preserved artifacts. Insert only
that ID and its `segmentCount` in sorted order. Never rebuild the registry from
the remaining files or the intake records. Run `bun run content:queue verify`
before retrying `add`.

See [the operator and agent workflow](../docs/translation-queue.md), including
review, completion, source changes and explicit lock recovery. The queue does not
start models, discover subscription reset times, schedule work or deploy the site.
