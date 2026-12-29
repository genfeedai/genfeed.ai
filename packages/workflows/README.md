# @genfeedai/workflows

Public Genfeed workflow execution contracts and generic Comfy-compatible helpers. The default workflows are data in [genfeedai/catalog](https://github.com/genfeedai/catalog).

## Install

```bash
npm i @genfeedai/workflows
```

## Usage

Generic ComfyUI helpers are available from the explicit subpath:

```ts
import { ComfyUITemplateRunner } from '@genfeedai/workflows/generation/comfyui';
```

## Podcast to Shorts and recap

1. On the full MCP server, call `analyze_clipper_project` with the `assetId` of a Library video and a name such as `[podcast] Episode 12`. The leading tag selects the podcast preset. In the Genfeed app, the same name works with an uploaded file or a video from a connected YouTube channel.
2. Poll `get_clipper_highlights` until the project is analyzed. Review the proposed chapters, script and times with the creator. Use footage with the speaker in the center of the frame. The crop stays fixed.
3. After approval, call `run_clipper` with `mode` set to `raw-cut`, the project ID, selected highlight IDs and edited highlights. Each Short gets highlighted captions, the brand mark when available and a −14 LUFS target.
4. Check `get_clipper_project` for Shorts and `get_clipper_highlights` for the recap draft. With a brand, the workflow joins the finished Shorts in source order, skipping overlaps. The `recap.ingredientId` identifies the Library video to check for render completion. Nothing is published.

## Package Boundary

This package is public open-source surface area. It includes:

- Execution contracts and provider-agnostic workflow generation helpers.
- Generic Comfy-compatible template and prompt helpers.

It does not include:

- Customer-specific GenfeedAI workflow templates.
- Managed model inventory, model assignment, or account entitlement logic.
- Fleet provisioning, health probes, lifecycle controls, secrets, or private model paths.
- Hosted LoRA/customer runtime operations.

Self-hosted users can connect their own ComfyUI or provider infrastructure. Managed Genfeed Cloud runtime operations are exposed only through explicit Cloud APIs and are outside this public package.

## Related Packages

- `@genfeedai/contracts/types`

## Build Faster with Genfeed

Use production-ready templates in code, or run them in Genfeed at [https://genfeed.ai](https://genfeed.ai).

## License

AGPL-3.0
