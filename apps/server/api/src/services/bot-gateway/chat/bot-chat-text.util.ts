/** Cut points from best to worst; a word longer than the limit is cut hard. */
const BREAKS = ['\n\n', '\n', ' '];

function cutPoint(text: string, limit: number): number {
  for (const separator of BREAKS) {
    const at = text.lastIndexOf(separator, limit);
    // A cut near the start would send a nearly empty message first.
    if (at > limit / 2) return at;
  }
  const last = text.charCodeAt(limit - 1);
  const isHalfOfPair = last >= 0xd800 && last <= 0xdbff;
  return isHalfOfPair ? limit - 1 : limit;
}

/** Split a long answer over several messages, keeping its line breaks. */
export function splitChatText(text: string, limit: number): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const at = cutPoint(rest, limit);
    parts.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}
