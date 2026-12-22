import { isYoutubePlatform } from '@api/action-origin/youtube-app-only.policy';

function hasYoutubeTarget(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasYoutubeTarget);
  const { platform, platforms } = value as Record<string, unknown>;
  return (
    isYoutubePlatform(platform) ||
    (Array.isArray(platforms) && platforms.some(isYoutubePlatform)) ||
    Object.values(value).some(hasYoutubeTarget)
  );
}

/** True when a step of the workflow reads from or publishes to YouTube. */
export function isYoutubeWorkflow(workflow: {
  nodes: ReadonlyArray<{ config?: Record<string, unknown> }>;
}): boolean {
  return workflow.nodes.some(({ config }) => hasYoutubeTarget(config));
}
