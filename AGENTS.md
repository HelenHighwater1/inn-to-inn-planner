# Checks (must pass before committing)

These mirror the CI jobs in `.github/workflows/ci.yml`:

- `npm run lint` — Oxlint
- `npx tsc -b` — typecheck
- `npm test` — Vitest
- `npm run build`

# Workflow

- All changes to `main` go through a PR; never push straight to `main`. Greptile reviews every PR (config: `.greptile/config.json`).
- Agents may open PRs. Helen reviews every PR and merges any an agent may not.
- Open PRs with `gh pr create` using the local `gh` auth, so the PR is authored by the user's account. NEVER create PRs through the Devin GitHub App (`app/devin-ai-integration`) — Greptile does not review app-authored PRs, and a PR's author cannot be changed after creation. If a PR was opened by the app, close it and re-open the same branch via `gh pr create`.
- An agent may merge a PR it opened with `gh pr merge --merge` only when CI is green on the PR's head commit and Greptile's latest review of that commit scores it 5/5. Greptile's "Greptile Review" check runs on each head commit, and it writes the score into the PR description as `<!-- greptile_confidence_score:N -->`; wait for that check to finish on the head commit before reading the score. Never use `--admin` or `--auto`, and never merge a PR the agent didn't open.
- If Greptile scores a PR below 5/5 because of a finding the agent disagrees with, don't merge: tell Helen the finding and why you disagree, and wait for her decision. Fix findings you agree with and let Greptile re-review.

# PR feedback (Greptile)

Greptile reviews every PR and re-reviews on each push (`triggerOnUpdates` in
`.greptile/config.json`). To address its feedback, use the `greptile-review` skill
(`.agents/skills/greptile-review/SKILL.md`). Policy:

- Collect ALL unresolved comments before fixing; batch fixes into ONE push per round — never one push per comment.
- Run lint, typecheck, tests and build locally before every push.
- Maximum 3 fix → push → re-review rounds, then stop and report. If Greptile contradicts a previous fix, flag it instead of oscillating.
- Ambiguous or incorrect comments: ask the user or reply on the thread — do not change code to satisfy a bad comment.
