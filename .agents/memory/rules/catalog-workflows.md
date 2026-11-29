The default workflows are data in the public `genfeedai/catalog` repository (`workflows/<key>/workflow.json`, format in `workflows/workflow.schema.json` there). This repository holds a pinned copy and loads it. Do not add a default workflow as a TypeScript template.

**Why:** a catalog workflow had no single home: TypeScript objects in the API app, an older set of JSON templates in `packages/workflows`, and none of it reached the store. #11492 moved them into one source that the app, the store sync and the catalog's own checks read.

**How to apply:**
- Add or change a workflow in `genfeedai/catalog`, run `node scripts/validate.mjs` there, merge it, then run `bun run workflows:sync <catalog checkout> <merge commit>` here. It rewrites `workflows/`, `workflows/catalog.lock.json` and `packages/contracts/src/constants/workflow-catalog.generated.ts`; `bun run check:workflows-pin` (CI) fails when they disagree.
- A key never changes: the store listing and the seeded rows identify a workflow by it.
- A workflow that names a node type, input type or action the app does not know is refused whole, by `workflowCatalogProblems` (`packages/contracts/src/constants/workflow-catalog.constant.ts`) at sync and by the loader at runtime, so the previous pin stays. Extend that list in the same change that adds a node type.
- Code-owned system workflows stay in code: daily publishing, the maintenance workflows, trends digest, research to content, and the scheduled platform automations with their child graphs. Values in a catalog file are final (model names, prompts, cron), not looked up in code.
- The store sync lists every pinned workflow as a free `workflow` listing: `genfeed admin marketplace sync --only workflows` previews, `--yes` writes.
