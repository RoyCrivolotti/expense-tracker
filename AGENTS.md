# Agent Guide — expense-tracker

Rules for any AI agent (Cursor, Claude Code, Copilot, etc.) working in this repo.

## Branch rules

`main` is not protected on GitHub: there is no branch protection and no ruleset, so
nothing technical stops a direct push or a merge with a red check. The rules here are
a convention, and they still apply. Never push to `main`.

All changes — code, docs, config — must go through a pull request with the
`verify` check passing before merge.

## PR workflow

1. **Branch** off `main` with a descriptive name (e.g. `fix/pie-legend-touch-blink`,
   `feat/wealth-checkins`).
2. **Implement** the change. Run `npm run verify` locally before pushing — it runs
   lint, typecheck, tests with coverage, and a production build.
3. **Diff coverage** — for code changes (`.ts`/`.tsx`), run
   `node scripts/check-diff-coverage.mjs --base origin/main` after `npm run verify`
   (use the branch this PR is actually stacked on instead of `origin/main` if it's
   stacked on another open PR, not yet merged). Use `origin/main`, not local `main`
   — every worktree here branches straight off `origin/main` and nothing ever checks
   `main` itself out, so it silently goes stale and `--base main` reports other
   already-merged PRs as false "uncovered" diffs (`git fetch` first if unsure).
   CI requires 90% of changed lines to be covered. Write tests before pushing if
   coverage is short — this is the single most common cause of a locally-green
   `verify` turning into a red PR, since the global coverage floor `verify` checks
   guards the whole repo's number, not a bar new code has to clear.
4. **Push and open a draft PR** (`gh pr create --draft`). Never create a
   ready-for-review PR directly.
5. **Wait for CI** — both `verify` and `deploy-preview` must pass. If `verify`
   fails, fix locally and push again. An open PR with a failing or not-yet-checked
   CI run is not finished work — don't stop until you've confirmed the actual run
   is green. A red WebKit browser check whose job ran no step (it never got a Mac) is re-run by
   `retry-unstarted-jobs.yml` up to twice; read the job's steps before re-running it by hand
   (`docs/TESTING.md`). `deploy-preview` deploys a staging preview (it does not run `verify`) and posts its URL
   into the PR description automatically once it succeeds — no manual step needed,
   don't hand-add a second one.
6. **Mark ready and merge** — `gh pr ready <n> && gh pr merge <n> --delete-branch`.
7. **Return to main** — `git checkout main && git pull` to pick up the merged commit
   before starting the next piece of work. Don't stack branches off a stale `main`.

## Verify

`npm run verify` is the baseline local gate. It runs, in order:

- Migration doc checks, docs size check, PII scan
- Formatting, ESLint and TypeScript type checking, side by side (lint with a local cache)
- Vitest with coverage (global thresholds enforced)
- Production build + bundle budget check

If it fails, fix before pushing — but passing it locally is necessary, not sufficient: CI separately
enforces diff coverage (see below) and, for UI-facing PRs, a screenshot check (see CLAUDE.md's Pull
request conventions). Neither runs as part of `npm run verify`.

## Coverage

Two checks, both enforced in CI on every PR:

- **Global floor** — overall coverage can't drop below the thresholds in
  `vitest.config.ts`. These reflect the current baseline, not an aspiration.
- **Diff coverage** — 90% of lines changed in the PR must be covered. This is the
  real enforcement mechanism. See `docs/TESTING.md` for details.

## Documentation

[docs/README.md](docs/README.md) lists every doc and who it is for. Docs are read by people who have
never seen this repo, so:

- **One audience per doc**, named in its first line: a user, a contributor, an operator, or an
  engineer deciding something.
- **State what is true and why it matters, at a level that stays true as the code changes.** Do not
  narrate how something was found, name the test that caught a bug, list mutation results, quote
  figures from one machine (unless they are the only evidence for a limit the doc states) or keep a
  status or roadmap list. Plans go in issues. Detail that explains one line of code is a comment next
  to that line.
- **Each kind of fact has one home, and nothing is said twice.** Per-route facts (request, response,
  bounds, errors, caching, cost in rows) live in `docs/API.md`. Rules the code must keep obeying live
  in `docs/ARCHITECTURE.md` as short invariants with the one reason. Steps an operator takes live in
  `docs/DEPLOYMENT.md` or `docs/OPS.md`. A choice between designs lives in a short decision record in
  `docs/decisions/`. Link to the home instead of copying from it.
- No line numbers, private data, or references to a conversation or an internal tracker.
- A doc over 300 lines fails `npm run verify` unless `scripts/check-docs-size.mjs` lists it with a reason.

## Pull request size

A pull request should be reviewable by one person in one sitting. Tests count for less than code and
docs, but a PR whose non-test diff goes past roughly 600 lines should be split by behavior. Stacked PRs
are fine when each one stands alone and merges safely in order. A PR that touches a live write path or
a migration says so in its first sentence.

## Code style

- No narrating comments ("// Import the module"). A comment explains why the code is the
  way it is — not how it came to be. Incident history, PR rationale and "this used to be
  X" belong in git and the PR, not in the source. The test: does it stop the next reader
  breaking something?
- Follow existing patterns — check nearby files before inventing new abstractions.
- Prefer editing existing files over creating new ones.
- Import from another folder tree through a root, not by climbing: `'#src/domain/types.ts'`, not
  `'../../domain/types'`. Lint enforces it; `docs/ARCHITECTURE.md` lists the roots.
- See `docs/ARCHITECTURE.md` for the layering rules (ports-and-adapters / hexagonal).

## Privacy

This repo has **public GitHub source**. Never commit real personal data (personal emails, financial figures, bank
account numbers) in migrations, seed scripts, test fixtures, or any tracked file. Use placeholders like
`owner@example.com` with a comment to substitute the real value at apply time. See `migrations/0003_multi_user.sql`
and `migrations/0011_user_preferences.sql` for the established pattern.

Deployment identifiers (the Cloudflare account id, database, project and hostname names) are not personal data, but
several tracked files still hold the maintainer's and a fork has to replace them (see `docs/DEPLOYMENT.md`). Do not
add more: read such a value from config or the environment.
