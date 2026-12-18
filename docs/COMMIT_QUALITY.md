# Commit Quality Tooling (issue #141)

The repository includes local git hooks and a CI check that enforce the commit
quality rules used for the daily commit goal:

1. A commit must change at least one non-generated file.
2. Merge commits are rejected and never counted.
3. The commit message must be descriptive (not empty, too short, or generic
   like `fix`, `update`, `wip`, `changes`, `test`, `tmp`).
4. Lockfiles, `node_modules/`, `.soroban/`, `dist/`, `build/`, `target/`,
   `.out/`, coverage, snapshot files, and similar generated output do not count
   as meaningful changes. Source, tests, CI config, and docs do count.

## Install the hooks

Hooks are tracked in `.githooks/`:

```bash
npm run hooks:install
```

This sets `git config core.hooksPath .githooks` for your clone and makes the
hook scripts executable. The hooks are:

- `.githooks/pre-commit` — rejects staged changes that are empty or only touch
  generated/lock files, and rejects merge commits (`MERGE_HEAD`).
- `.githooks/pre-merge-commit` — rejects automatic merge commits.
- `.githooks/commit-msg` — rejects empty/generic/too-short/merge messages.

The shared checker is `scripts/commit-quality.sh` and can also be run directly:

```bash
scripts/commit-quality.sh --staged
scripts/commit-quality.sh --message-file .git/COMMIT_EDITMSG
scripts/commit-quality.sh --commit <sha>
```

The same checks are wired into `.pre-commit-config.yaml` as local hooks for
users of the `pre-commit` framework.

## CI validation

`.github/workflows/commit-quality.yml` runs on pushes to `main` and on pull
requests. It validates each non-merge commit in the pushed/PR range by calling
`scripts/commit-quality.sh --commit <sha>` in a loop. Merge commits are
excluded from validation/counting (`git rev-list --no-merges`), and the
workflow exits cleanly when there is no history or no non-merge commit to
check (for example on an initial empty repository).

A new push to an existing branch validates only commits in the push range; if
the base commit cannot be resolved (first push/new branch/rewritten history),
it validates the pushed tip commit instead of the entire historical tree.

## Daily report (manual, no fake commits)

The scoring window is Dec 18, 19, and 20 (5+ quality commits per day on
`main`). No automation creates commits; only real changes count. To audit the
current branch (or pass `--rev origin/main` after changes are merged):

```bash
npm run commits:daily-report
node scripts/daily-commit-report.mjs --rev origin/main --year 2026
```

The script lists each day's counted/rejected commits and exits non-zero if a
day has fewer than 5 quality commits. Update the issue #141 daily checklist
manually, and remember that commits merged to `main` that day are what count:
today's real fix commits (including the changes in this branch) can count once
merged, while Dec 19 and Dec 20 still require genuinely new quality commits.
