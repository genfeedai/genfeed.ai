import type { ClientService } from '@mcp/services/client.service';
import { toolDataText } from '@mcp/ui/card-text';

export const CLIPPER_PROJECTS_TOOL_NAMES = new Set([
  'analyze_clipper_project',
  'create_clipper_project_from_youtube',
  'get_clipper_highlights',
  'get_clipper_project',
]);

/**
 * Clip-projects MCP handlers (issue #1245). Each entry is a thin proxy to the
 * live `clipper-projects` API via {@link ClientService}; org scoping and credit
 * checks are enforced API-side. Writes (analyze / create) are routed through
 * the approval gate in `tool-registry.service.ts`, so this handler only runs
 * for a create once a reviewer has approved it. `run_clipper` and
 * `get_clipper_projects` run in the API agent executor, shared with the agent.
 */
export function handleClipperProjectsTool(
  client: ClientService,
  name: string,
  args: Record<string, unknown>,
) {
  const handlers: Record<
    string,
    (
      args: Record<string, unknown>,
    ) => Promise<{ content: Array<{ text: string; type: 'text' }> }>
  > = {
    analyze_clipper_project: async (a) => {
      const result = await client.analyzeClipperProject({
        language: optionalString(a, 'language'),
        maxClips: optionalNumber(a, 'maxClips'),
        minViralityScore: optionalNumber(a, 'minViralityScore'),
        name: optionalString(a, 'name'),
        youtubeUrl: requiredString(a, 'youtubeUrl'),
      });

      return textDataResult(
        'Started clip analysis. Poll get_clipper_highlights for review',
        result,
        name,
      );
    },
    create_clipper_project_from_youtube: async (a) => {
      const avatarId = optionalString(a, 'avatarId');
      const avatarProvider = optionalString(a, 'avatarProvider') ?? 'heygen';
      const brandId = optionalString(a, 'brandId');
      const voiceId = optionalString(a, 'voiceId');
      if (avatarProvider === 'genfeedai' && !brandId) {
        throw new Error(
          'brandId is required for a GenfeedAI managed clip factory',
        );
      }
      if (
        avatarProvider !== 'genfeedai' &&
        !brandId &&
        (!avatarId || !voiceId)
      ) {
        throw new Error(
          'avatarId and voiceId, or a brandId with saved defaults, are required for HeyGen and Argil clip factories',
        );
      }
      const result = await client.createClipperProjectFromYoutube({
        avatarId,
        avatarProvider,
        brandId,
        language: optionalString(a, 'language'),
        maxClips: optionalNumber(a, 'maxClips'),
        minViralityScore: optionalNumber(a, 'minViralityScore'),
        name: optionalString(a, 'name'),
        voiceId,
        youtubeUrl: requiredString(a, 'youtubeUrl'),
      });

      return textDataResult('Started clip factory from YouTube', result, name);
    },
    get_clipper_highlights: async (a) => {
      const result = await client.getClipperHighlights(
        requiredString(a, 'projectId'),
      );

      if (result.recap && result.status === 'analyzed') {
        return textDataResult(
          'Review the proposed recap and centered speaker crop. After approval, call run_clipper in raw-cut mode with the selected highlight IDs and edits. Read get_clipper_highlights again for the recap',
          result,
          name,
        );
      }
      return textDataResult('Clip highlights', result, name);
    },
    get_clipper_project: async (a) => {
      const result = await client.getClipperProject(
        requiredString(a, 'projectId'),
      );

      return textDataResult('Clip project', result, name);
    },
  };

  const handler = handlers[name];
  if (!handler) throw new Error(`Unknown clip projects tool: ${name}`);
  return handler(args);
}

function textDataResult(label: string, data: unknown, name: string) {
  return {
    structuredContent: { data },
    content: [
      {
        text: `${label}:\n\n${toolDataText(data, name)}`,
        type: 'text' as const,
      },
    ],
  };
}

function requiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${key} is required`);
  }
  return value;
}

function optionalString(
  args: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.trim().length > 0
    ? value
    : undefined;
}

function optionalNumber(
  args: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = args[key];
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}
