const JSON_ARRAY_PATTERN = /\[[\s\S]*\]/;
/** A numbered, bulleted or quoted line; any other line is talk, not a hook. */
const LIST_ITEM_PATTERN = /^(?:\d+[.)]|[-*•]|["'])/;
const LIST_MARKER_PATTERN = /^(?:\d+[.)]|[-*•])\s*/;
const EDGE_QUOTES_PATTERN = /^["']|["'],?$/g;
/** A shorter line is a heading or a stray word, not a hook. */
const MIN_HOOK_LINE_LENGTH = 11;

function readJsonArray(answer: string): unknown[] | undefined {
  const [json] = answer.match(JSON_ARRAY_PATTERN) ?? [];
  if (!json) return undefined;
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The hooks in a model's answer: its JSON list, or else the items of a plain
 * list. An answer with neither, such as a refusal, has none.
 */
export function readGeneratedHooks(answer: string): string[] {
  const list = readJsonArray(answer);
  if (list) {
    return list.flatMap((hook) =>
      typeof hook === 'string' && hook.trim() ? [hook.trim()] : [],
    );
  }
  return answer
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => LIST_ITEM_PATTERN.test(line))
    .map((line) =>
      line
        .replace(LIST_MARKER_PATTERN, '')
        .replace(EDGE_QUOTES_PATTERN, '')
        .trim(),
    )
    .filter((line) => line.length >= MIN_HOOK_LINE_LENGTH);
}
