# ast-grep rules

Structural checks written as YAML instead of a hand-written scanner. Use one
for a new rule that is about the shape of code (a call, a literal, an import);
the existing scripts in `scripts/architecture/` stay as they are.

- `sgconfig.yml` at the repository root points at this folder.
- One rule per file here, `id` equal to the file name. Say in `message` what is
  wrong and in `note` what to do instead and why.
- One snapshot test per rule in `rules/ast-grep-tests/`: `valid` snippets must
  not match, `invalid` ones must, and the snapshot pins the exact ranges.
  `bun run ast-grep test --update-all` writes the snapshot; review the diff.
- `bun run check:ast-grep` runs the tests and scans the repository. It runs in
  `check:architecture` and, on staged files, in lint-staged.
- A rule that lands with existing hits records them in
  `scripts/architecture/ast-grep.baseline.json` (rule, file, count). The count
  can only go down; `check:ratchet-growth` fails a pull request that raises one.
