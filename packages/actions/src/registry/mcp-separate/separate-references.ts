import {
  getMcpCatalogOperations,
  MCP_CATALOG_TOOL_NAMES,
} from '../mcp-catalog-calls';
import {
  SEPARATE_EXCLUDED_OPERATIONS,
  SEPARATE_TOOL_NAMES,
} from './operation-names';
import { MCP_SPLIT_TOOLS } from './split-operations';

const WORDS_PATTERN = /\w+/g;
const TOOLS_ENDING = / tools$/;

const SPLIT_BY_NAME = new Map(
  MCP_SPLIT_TOOLS.map((spec) => [spec.executes, spec]),
);

/** What text says instead of an operation this address has no tool for. */
const EXCLUDED_REFERENCES: Readonly<Record<string, string>> = {
  create_chat: 'the Genfeed app',
  execute_workflow: 'the matching run_ tool',
  find_tools: 'the tool list',
  get_chat_reply: 'the Genfeed app',
  install_system_workflow: 'the Genfeed app',
  send_chat_message: 'the Genfeed app',
};

/** What text says for a merged tool named without an action. */
const MERGED_REFERENCES: Readonly<Record<string, string>> = {
  check_channel: 'get_brand_publishing_readiness',
  check_job: 'get_job_status',
  generate_media: 'the generate_ tools',
  get_content: 'get_posts',
  get_context: 'get_brands',
  get_generation_catalog: 'get_generation_options',
  manage_workflow: 'the run_ tools',
  save_post: 'create_post',
  schedule_release: 'schedule_post',
  upload_media: 'request_media_upload',
};

function joinNames(names: readonly string[]): string {
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
    : (names[0] ?? '');
}

/** The tool, or tools, an original operation is listed as. */
export function separateToolReference(executionName: string): string {
  const excluded = EXCLUDED_REFERENCES[executionName];
  if (SEPARATE_EXCLUDED_OPERATIONS.has(executionName) && excluded)
    return excluded;
  const split = SPLIT_BY_NAME.get(executionName);
  if (!split) return SEPARATE_TOOL_NAMES[executionName] ?? executionName;
  return split.reference;
}

const byLength = (a: string, b: string) => b.length - a.length;
const alternatives = (names: Iterable<string>) =>
  [...new Set(names)].sort(byLength).join('|');

const NAMED_TOOLS = alternatives([
  ...MCP_CATALOG_TOOL_NAMES,
  ...Object.keys(SEPARATE_TOOL_NAMES),
  // `generate` is also a plain word.
  ...[...SPLIT_BY_NAME.keys()].filter((name) => name.includes('_')),
  ...SEPARATE_EXCLUDED_OPERATIONS,
]);
const SPLIT_VALUES = alternatives(
  MCP_SPLIT_TOOLS.flatMap((spec) =>
    spec.operations.map((operation) => operation.value),
  ),
);

/**
 * `tool(action=name)`, with the operation of a split tool after it, or `tool`.
 * The words around it are part of the match, so only they are ever reworded.
 */
const REFERENCE = new RegExp(
  `(?<!\\w)([Tt]he |its own )?(?:(${alternatives(MCP_CATALOG_TOOL_NAMES)})\\((?:action=)?([\\w ,]+)\\)(?: (${SPLIT_VALUES})(?!\\w))?|(${NAMED_TOOLS})(?!\\w))( tools?| calls?)?(?!\\w)`,
  'g',
);

/** `generate_media(action=plan_video) quote` names one operation of a split tool. */
function callReference(
  name: string,
  selection: string,
  next: string | undefined,
): string {
  const words = new Set(selection.match(WORDS_PATTERN) ?? []);
  const executed = getMcpCatalogOperations(name)
    .filter((operation) => words.has(operation.action))
    .map((operation) => operation.executionName);
  const operation =
    executed.length === 1
      ? SPLIT_BY_NAME.get(executed[0] ?? '')?.operations.find(
          (candidate) => candidate.value === next,
        )
      : undefined;
  if (operation) return operation.name;
  const reference =
    executed.length > 0
      ? joinNames([...new Set(executed.map(separateToolReference))])
      : (MERGED_REFERENCES[name] ?? name);
  return next === undefined ? reference : `${reference} ${next}`;
}

/** Fits a reference that stands for several tools between the words around it. */
function inSentence(lead: string, reference: string, tail: string): string {
  if (lead === '' || !reference.startsWith('the '))
    return `${lead}${reference}${tail}`;
  const several = reference.slice('the '.length);
  return lead === 'its own '
    ? `${lead}${several.replace(TOOLS_ENDING, ' tool')}${tail === ' call' ? tail : ''}`
    : `${lead}${several}`;
}

function toolReference(name: string): string {
  if (!MCP_CATALOG_TOOL_NAMES.includes(name))
    return separateToolReference(name);
  const examples = getMcpCatalogOperations(name)
    .slice(0, 3)
    .map((operation) => separateToolReference(operation.executionName));
  return MERGED_REFERENCES[name] ?? joinNames([...new Set(examples)]);
}

/**
 * Rewrites text written for the merged tools of `/mcp` so it names the tools
 * this address lists: `get_context(action=brands)` becomes `get_brands`. With
 * `onlyCalls`, a bare tool name is left alone.
 */
export function rewriteSeparateToolReferences(
  text: string,
  { onlyCalls = false }: { onlyCalls?: boolean } = {},
): string {
  return text.replace(
    REFERENCE,
    (
      match,
      lead = '',
      merged?: string,
      selection?: string,
      next?: string,
      named?: string,
      tail = '',
    ) => {
      if (merged && selection)
        return inSentence(lead, callReference(merged, selection, next), tail);
      return named && !onlyCalls
        ? inSentence(lead, toolReference(named), tail)
        : match;
    },
  );
}
