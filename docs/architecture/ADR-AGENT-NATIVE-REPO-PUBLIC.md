# ADR: Agent-Native Repository Is Public

## Status

Accepted · 2026-08-16. Amended 2026-12-04: the instruction ablation removed `.agents/`;
`AGENTS.md` is the only agent text, and the checks hold the rules.

## Decision

`AGENTS.md` is committed and public on purpose: it is how this repository is built and is
presented in the README as a feature ("How agents work in this repo"), not hidden as an
implementation detail.

## Trade-off

Transparency and agent-contributor onboarding win over the risk that internal notes leak. The
cost is discipline: strategy, credentials, customer detail, and console-side operations never
enter the tree (they live in private `genfeedai/vault` / `console.genfeed.ai`), and internal
automation labels (`shipcode:*`) are described as internal rather than removed.

## Guardrail

Publishing cannot be undone. Anything unfit for a public reader is kept out of the tree, not
committed and later scrubbed.
