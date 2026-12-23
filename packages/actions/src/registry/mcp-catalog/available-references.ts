import type { McpToolOutput } from '../../adapters/to-mcp-tool';

interface ListedTool {
  actions: ReadonlySet<string>;
  title: string;
}

function listedTools(
  tools: readonly McpToolOutput[],
): ReadonlyMap<string, ListedTool> {
  return new Map(
    tools.map((tool) => {
      const action = tool.inputSchema.properties.action as
        | { enum?: string[] }
        | undefined;
      return [
        tool.name,
        { actions: new Set(action?.enum ?? []), title: tool.title },
      ];
    }),
  );
}

/**
 * Rewrites text that names a tool or action this connection does not offer.
 * The name becomes its plain title and says it is not available, so the text
 * keeps its meaning and never sends the model to a call that must fail.
 */
export function createAvailabilityRewriter(
  catalog: readonly McpToolOutput[],
  available: readonly McpToolOutput[],
): (text: string) => string {
  const all = listedTools(catalog);
  const offered = listedTools(available);
  if (all.size === 0) return (text) => text;
  const pattern = new RegExp(
    `(?<![\\w])(${[...all.keys()]
      .sort((a, b) => b.length - a.length)
      .join('|')})(?![\\w])(?:\\(action=([^)]*)\\))?`,
    'g',
  );
  return (text) =>
    text.replace(pattern, (match, name: string, selection?: string) => {
      const tool = all.get(name);
      if (!tool) return match;
      const named = (selection?.match(/\w+/g) ?? []).filter((word) =>
        tool.actions.has(word),
      );
      const missing = named.filter(
        (action) => !offered.get(name)?.actions.has(action),
      );
      if (offered.has(name) && missing.length === 0) return match;
      const label = [tool.title, ...missing.map((a) => a.replaceAll('_', ' '))];
      return `${label.join(', ')} (not available on this connection)`;
    });
}
