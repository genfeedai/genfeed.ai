---
description: Judgement-call coding standards for TypeScript and TSX: naming, component shape, UI composition, form spacing, test style. Review reads them; a rule a tool can check lives in that check.
paths:
  - "**/*.ts"
  - "**/*.tsx"
---

# Coding standards (judgement calls)

A rule a tool can check lives in that check. Its failure message is the rule. This file holds what no tool can decide.

## Naming and components

- Booleans take an `is`/`has` prefix: `isActive`, `hasPermission`.
- Components use `function` declarations (not arrow) and a default export.

## UI composition

- Navigation is a `Link`. An action is a `Button`.
- Raw HTML controls and vertical margin on form-stack children fail `scripts/ui/control-guard.ts`. An unstyled control is `Button` with `variant={ButtonVariant.UNSTYLED}` and `withWrapper={false}`. Never nest a `Button` inside a `Button`.

## Tests

- Couple tests to public behavior (returned or persisted results, rendered output), not to internal call order or private structure. A correct refactor must not break a test.
- Assert what the user sees. In component tests query by role, label or text (`getByRole`, `getByLabelText`), not `getByTestId`.
- Keep logic out of tests: no loops, branches or re-implementation of the code under test. Use literal expected values or `it.each` tables.
