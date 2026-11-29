# Contributing Workflows

The default workflows are data in [genfeedai/catalog](https://github.com/genfeedai/catalog), one folder each: `workflows/<key>/workflow.json`. The format is `workflows/workflow.schema.json` in that repository.

This package holds the workflow execution contracts and generic Comfy-compatible helpers. The five JSON files in `workflows/` are the Telegram bot's own templates (`apps/server/api/src/services/telegram-bot`), not catalog items; do not add default workflows there.

## Add or change a workflow

1. Open a pull request in `genfeedai/catalog` that adds or edits `workflows/<key>/workflow.json`.
2. Run `node scripts/validate.mjs` there. It checks the format.
3. Once it is merged, the Genfeed app picks it up when its pin moves: `bun run workflows:sync <catalog checkout> <commit>` in this repository.

A key never changes once it is published.

## Public Package Boundary

`@genfeedai/workflows` can include public workflow contracts and generic Comfy-compatible helpers.

Do not add:

- Customer-specific GenfeedAI workflow templates.
- Private model paths, account IDs, organization IDs, brand-specific prompts, or customer assets.
- Managed Fleet provisioning, lifecycle controls, health probes, or runtime secrets.
- Hosted LoRA/customer runtime implementation details.

If a workflow needs ComfyUI, keep it generic: template inputs, public node structure, and self-hosted adapter assumptions are fine. Managed runtime routing and customer model assignment belong outside this public package.
