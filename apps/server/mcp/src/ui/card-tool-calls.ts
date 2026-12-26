/** Set on results of `/mcp/chatgpt`, where each operation is its own tool. */
export const SEPARATE_TOOLS_META_KEY = 'genfeed.ai/separateTools';

/** The tools a card calls, by the merged call it makes on the other endpoints. */
const SEPARATE_CARD_TOOLS: Readonly<Record<string, string>> = {
  'check_job:job': 'get_job_status',
  'get_content:posts': 'get_posts',
  'get_context:organizations': 'get_organizations',
};

/** The tools a card names in the message its own prompt bar sends. */
const SEPARATE_PROMPT_REFERENCES: ReadonlyArray<readonly [string, string]> = [
  ['generate_media(action=media)', 'generate_ tool'],
  ['generate_media(action=versions)', 'show_generated_versions'],
];

/**
 * What a card says for the person, for the endpoint its result came from. The
 * server words the other buttons; the prompt bar writes its message itself.
 */
export function cardMessage(text: string, isSeparate: boolean): string {
  if (!isSeparate) return text;
  return SEPARATE_PROMPT_REFERENCES.reduce(
    (current, [merged, separate]) => current.replaceAll(merged, separate),
    text,
  );
}

interface CardToolCall {
  arguments: Record<string, unknown>;
  name: string;
}

/**
 * The call a card makes, for the endpoint its result came from. A host lets a
 * card call only the tools the server lists, and they have other names there.
 */
export function cardToolCall(
  call: CardToolCall,
  isSeparate: boolean,
): CardToolCall {
  const { action, input, organization } = call.arguments;
  const name = SEPARATE_CARD_TOOLS[`${call.name}:${String(action)}`];
  if (!isSeparate || !name) return call;
  return {
    arguments: {
      ...(input as Record<string, unknown> | undefined),
      ...(organization === undefined ? {} : { organization }),
    },
    name,
  };
}
