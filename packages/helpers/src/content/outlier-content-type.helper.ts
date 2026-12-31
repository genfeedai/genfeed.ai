/** The format an account's baseline is kept under: caption, video, image or article. */
export function normalizeOutlierContentType(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (['tweet', 'text', 'post', 'caption'].includes(normalized))
    return 'caption';
  if (['reel', 'short', 'video'].includes(normalized)) return 'video';
  if (['image', 'photo', 'story'].includes(normalized)) return 'image';
  return normalized || 'caption';
}
