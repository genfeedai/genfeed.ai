export default {
  '*.{js,ts,jsx,tsx,json,css,yml,yaml,md,toml,env*}': [
    'bun scripts/run-secretlint.ts --no-glob',
  ],
  // Recorded E2E API responses are committed to a public repo (#7426): block a
  // token, key, real email or production hostname before it is committed.
  'playwright/e2e/recordings/*.recording.json': (files) =>
    `bun scripts/architecture/check-e2e-recordings.ts ${files.join(' ')}`,
  'packages/twins/fixtures/**':
    'bun scripts/architecture/check-twin-fixtures.ts',
  // Declarative structural rules (rules/ast-grep) and floating or misused
  // promises (type-aware): a staged file may not carry more hits than its
  // baseline.
  '*.{ts,tsx}': (files) => [
    `bun scripts/architecture/check-ast-grep.ts --files ${files.join(' ')}`,
    `bun scripts/architecture/check-promise-lint.ts --files ${files.join(' ')}`,
  ],
  '*.{js,ts,jsx,tsx,json,css}': (files) =>
    `biome check --write --config-path=biome-staged.json --no-errors-on-unmatched ${files.join(' ')}`,
  // Same canonical raw-control scanner CI runs (scripts/ui/check-ui-guards.ts),
  // here in changed-files mode: staged paths are passed as args. `.ts` is
  // included so dead-wrapper imports in plain modules are caught too.
  // Colorless borders, rings and outlines: whole-repo scan (about 7s), since
  // a class const in one .ts file can reach a JSX slot in another.
  '*.{ts,tsx,jsx}': (files) => [
    `bun scripts/ui/control-guard.ts ${files.join(' ')}`,
    'bun scripts/ui/hand-built/colorless-border.ts',
  ],
  // Hand-built card surfaces and Card restyles (whole-repo scan, about 2s).
  // Avatars: restyled Avatar, hand-built letter or picture circles, private
  // initials helpers. View tabs: views and filters are sub bar dropdowns.
  // Nested topbar: one sub bar per page, never a SectionTopbar in a body.
  // Empty states: hand-built centred "No …" blocks and EmptyState restyles.
  '*.tsx': (files) => [
    'bun scripts/ui/hand-built/cards.ts',
    `bun scripts/ui/hand-built/avatars.ts ${files.join(' ')}`,
    `bun scripts/ui/hand-built/view-tabs.ts ${files.join(' ')}`,
    `bun scripts/ui/hand-built/nested-topbar.ts ${files.join(' ')}`,
    `bun scripts/ui/hand-built/empty-states.ts ${files.join(' ')}`,
  ],
};
