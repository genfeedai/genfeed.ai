import { toolDataText } from '@mcp/ui/card-text';

export function formatListResult(
  items: readonly unknown[],
  noun: string,
  qualifier = '',
): string {
  return items.length > 0
    ? `Found ${items.length} ${noun}${qualifier}:\n\n${toolDataText(items)}`
    : `No ${noun} found${qualifier}.`;
}
