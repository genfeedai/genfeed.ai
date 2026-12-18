/** The Clipper tool accepts a project name. Only an explicit tag supplied by
 * the caller selects this preset, never a fetched title or transcript. */
export function podcastSettings(name?: string) {
  return name?.trimStart().startsWith('[podcast]')
    ? { preset: 'podcast' as const, mode: 'raw-cut' as const }
    : {};
}

interface PodcastHighlight {
  id: string;
  start_time: number;
  end_time: number;
  title: string;
  summary: string;
  script?: string;
}

/** One source of truth for the review draft and the ordered recap cuts.
 * Keep qualifying language intact and avoid replaying overlapping excerpts.
 * A creator can still render the overlapping highlights as separate Shorts. */
export function planPodcastRecap(highlights: readonly PodcastHighlight[]) {
  const chapters = [];
  let durationSeconds = 0;
  let previousEnd = 0;
  for (const highlight of [...highlights].sort(
    (a, b) => a.start_time - b.start_time,
  )) {
    const { start_time: start, end_time: end } = highlight;
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < previousEnd ||
      end <= start
    )
      continue;
    chapters.push({
      highlightId: highlight.id,
      start,
      end,
      recapStart: durationSeconds,
      title: highlight.title,
      summary: highlight.summary,
      transcript: highlight.script,
    });
    durationSeconds += end - start;
    previousEnd = end;
  }
  return {
    chapters,
    durationSeconds,
    draft: chapters
      .map(({ title, summary }) => [title, summary].join('\n'))
      .join('\n\n'),
  };
}
