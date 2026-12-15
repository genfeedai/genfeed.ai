import type { ClientService } from '@mcp/services/client.service';
import {
  describePreset,
  listPresetSummaries,
} from '@mcp/tools/preset-catalog.util';
import { presetToolSchemas } from '@mcp/tools/presets.schemas';
import { toolDataText } from '@mcp/ui/card-text';

export const PRESET_TOOL_NAMES = new Set<string>(
  Object.keys(presetToolSchemas),
);

function textResult(result: unknown, name: string) {
  return {
    structuredContent: { data: result },
    content: [{ type: 'text' as const, text: toolDataText(result, name) }],
  };
}

/** Read only. Nothing is generated and no credits are spent. */
export async function handlePresetTool(
  client: ClientService,
  name: string,
  args: Record<string, unknown>,
) {
  switch (name) {
    case 'get_presets': {
      const input = presetToolSchemas.get_presets.parse(args);
      return textResult(
        {
          presets: listPresetSummaries(await client.listPresets(), input),
        },
        name,
      );
    }
    case 'get_preset': {
      const input = presetToolSchemas.get_preset.parse(args);
      return textResult(
        describePreset(await client.listPresets(), input),
        name,
      );
    }
    default:
      throw new Error(`Unknown preset tool: ${name}`);
  }
}
