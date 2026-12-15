import {
  AGENT_VIDEO_PRESET_DIRECTIONS,
  type AgentVideoPreset,
} from '@genfeedai/contracts/constants';

export function resolveCadenceVideoStyle(
  format: string,
  preset: AgentVideoPreset | null | undefined,
): string | undefined {
  return format === 'video' && preset
    ? AGENT_VIDEO_PRESET_DIRECTIONS[preset]
    : undefined;
}

/**
 * The media brief for a cadence draft: the opportunity topic, the video style
 * the owner picked and, once the agent has written it, the post's own caption. Brand identity is applied by
 * the generation endpoint's brand enhancement, never restated here.
 */
export function buildCadenceMediaPrompt(
  topic: string,
  caption?: string,
  style?: string,
): string {
  const copy = caption?.trim();
  return [
    `Visual for a social post about: ${topic.trim()}`,
    ...(style ? [`Style:\n${style}`] : []),
    ...(copy ? [`Post copy:\n${copy}`] : []),
  ].join('\n\n');
}
