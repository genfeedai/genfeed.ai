<!--
Title = squash commit subject. Use Conventional Commits: `type(scope): summary`
(feat, fix, docs, refactor, test, chore, build, ci, perf). Lowercase, imperative,
no trailing period, ≤ 72 chars. Add `!` for a breaking change.
Full contract: CONTRIBUTING.md → Pull-request contract.
-->

## Summary

<!-- What changed and what user, developer, or repository outcome does it produce? -->

## Related issue

<!-- Required for anything beyond a typo or docs-only fix. `Closes #123` when this PR fully resolves the work; `Refs #123` for context. If no issue exists, write `No-Issue` and one sentence why — the maintainer may ask you to open one before review. -->

## Scope

<!-- Boundaries, public contracts, migrations, generated files, intentionally excluded work. Aim for ≤ 400 changed lines excluding lockfiles/generated files; if larger, say why it could not be split. -->

## Verification

<!-- Focused commands you ran and their results (paste output for tests). State which broader checks are intentionally left to CI. Fork PRs: CI runs only after a maintainer applies `run-ci`, so this section is what unblocks review. -->

**Finish condition and evidence** (code-changing PRs): state the finish condition, then show it met — bugs: repro before the fix and pass after; features: the walked flow or a read-back value. New tests should not be mostly mock-interaction assertions (`toHaveBeenCalled`); prefer a real-DB test, property test, or Playwright flow.

## Screenshots

<!-- Required for visible UI changes; otherwise write "Not applicable". -->

## AI involvement

<!-- Required. One of:
     - "None"
     - "<tool> drafted <what>; I reviewed/edited/verified <what>"  (e.g. "Claude Code drafted the implementation and tests; I reviewed the diff and ran the checks above")
     A named human (you) is accountable for this description and the verification. Undisclosed agent-authored PRs are closed. -->

## Checklist

- [ ] I have signed the CLA (once per GitHub account per CLA version — a newer version applies to future contributions and does not change rights for prior contributions; the CLA Assistant bot links it on your first PR or when the CLA text changes; `ICLA.md` for individuals, `CCLA.md` for companies).
- [ ] The title is a Conventional Commits subject and describes the whole squash.
- [ ] I reviewed the final diff for unrelated changes.
- [ ] I ran the relevant focused checks or documented why they were left to CI.
- [ ] A UI, route or API change updates the Playwright specs it affects in this PR (the Static Checks summary lists the specs that mention a changed route, test id or endpoint). Leave this unticked on a PR that only repairs specs, and say so in Scope.
- [ ] I updated relevant documentation or explained why no documentation change is needed.
- [ ] I documented migrations, release steps, or external configuration changes, or marked them not applicable. Breaking changes for self-hosters name their Upgrade note.
- [ ] I did not include secrets, credentials, personal data, customer data, or generated build output.
