const AGENT_TURN_CANONICAL_ID = 'agent.turn.execute';

// A graph run flattens node errors into `Nodes failed: <node>: <message>`.
// Only a single failed node counts, so a turn that failed for another reason
// besides credits is still reported.
const SINGLE_NODE_INSUFFICIENT_CREDITS_PATTERN =
  /^Nodes failed: [\w.-]+: Insufficient credits\b(?!.*, [\w.-]+: )/s;

// Match both the turn graph and older single-action runs. An additional failed
// fail-turn node means the thread may never have received the explanation.
const RETIRED_MODEL =
  /^Nodes failed: (?:infer-turn|execute): The model [^,\r\n]+ was retired\. Pick a new model, then run it again\.$/;
const BRAND_REQUIRED =
  'Nodes failed: execute: Select a brand before generating. Pass brandId from get_brands; the first organization brand is not used automatically.';

export function agentTurnStopReason(
  canonicalId: string,
  message: string | undefined,
): string | null {
  if (canonicalId !== AGENT_TURN_CANONICAL_ID || !message) return null;
  if (SINGLE_NODE_INSUFFICIENT_CREDITS_PATTERN.test(message))
    return 'insufficient credits';
  if (RETIRED_MODEL.test(message)) return 'retired model';
  if (message === BRAND_REQUIRED) return 'missing brand selection';
  return null;
}
