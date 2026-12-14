/**
 * What the caller is told when a tool that spends credits runs out of time.
 * The API may have accepted the work and kept running after the connection
 * closed, so sending the call again could pay for the same work twice.
 */
const AGENT_TOOL_TIMEOUT_RECOVERY: Readonly<Record<string, string>> = {
  transform_media:
    'Genfeed did not answer in time. The transform may still be running. Do not send it again. Check the Library for the result first.',
  generate:
    'Genfeed did not answer in time, but this generation may already be running and holding its credits. Do not send it again: look for it on the Generating shelf of the Library and check that job until it finishes.',
  generate_content:
    'Genfeed did not answer in time, but this draft may still be saved. Do not send it again: read the latest drafts first.',
};

/** The recovery message for a timed-out `name`, or `undefined` when a retry is safe to suggest. */
export function agentToolTimeoutRecovery(name: string): string | undefined {
  return Object.hasOwn(AGENT_TOOL_TIMEOUT_RECOVERY, name)
    ? AGENT_TOOL_TIMEOUT_RECOVERY[name]
    : undefined;
}
