import { filmPets } from '@api/events/event-film-pets';
import { EditorTrackType, IngredientFormat } from '@genfeedai/contracts';
import type { FilmFormat } from '@genfeedai/contracts/constants';
import {
  EDITOR_RENDERER_VERSION,
  type IEditorClip,
  type IEditorRenderJobParams,
  type IEditorTrack,
} from '@genfeedai/contracts/interfaces';
import type { EventFilm, EventFilmItem } from '@genfeedai/prisma';

const FPS = 24;
/** How long the title stays over the opening shot. */
const TITLE = 3 * FPS;
const SLATE = 2 * FPS;
const PAUSE = FPS / 4;

/** Where the shots and the finished film of each format are kept. */
export const FILM_ITEM_KINDS = {
  portrait: { clip: 'clip', render: 'render' },
  landscape: { clip: 'wideClip', render: 'tv' },
} as const satisfies Record<FilmFormat, { clip: string; render: string }>;

export type FilmWithItems = EventFilm & { items: EventFilmItem[] };
type StoryAsset = Pick<
  EventFilmItem,
  'id' | 'kind' | 'storageKey' | 'position' | 'durationMs'
>;
export interface RenderStory {
  items: StoryAsset[];
  sceneCount: number;
  names: string[];
  answers?: unknown;
  addons: string[];
  letter: string | null;
  orderId: string;
  /** Attribution the licence of the pooled score asks for, shown under the closing names. */
  musicCredit?: string;
}

function track(
  type: EditorTrackType,
  volume: number,
  id: string = type,
): IEditorTrack {
  return {
    id,
    name: type,
    type,
    volume,
    isMuted: false,
    isLocked: false,
    clips: [],
  };
}

function segment(
  id: string,
  startFrame: number,
  durationFrames: number,
): IEditorClip {
  return {
    id,
    startFrame,
    durationFrames,
    sourceStartFrame: 0,
    sourceEndFrame: durationFrames,
    effects: [],
    ingredientId: id,
    ingredientUrl: '',
  };
}

// Add-on checkout may settle after approval. Keep separate render checkpoints
// for every combination that changes the soundtrack, even with an older job in flight.
export function filmEdition(addons: readonly string[]) {
  return (
    Number(addons.includes('song')) + 2 * Number(addons.includes('letter'))
  );
}

const seconds = (ms: number | null | undefined) => ((ms ?? 0) * FPS) / 1000;

/**
 * The shots of one format play back to back from the first frame, so no picture is ever held.
 * The title lies over the opening shot. The narrator speaks over them: a line
 * longer than its shot runs on into the next one, and the line after it waits.
 */
function filmTimeline(film: RenderStory, tv: boolean) {
  const { clip } = FILM_ITEM_KINDS[tv ? 'landscape' : 'portrait'];
  const shots = film.items
    .filter((i) => i.kind === clip)
    .sort((a, b) => a.position - b.position);
  const voices = film.items
    .filter((i) => i.kind === 'speech')
    .sort((a, b) => a.position - b.position);
  if (shots.length !== film.sceneCount) throw new Error('Missing film shot');
  const hasLetter = film.addons.includes('letter');
  if (voices.length !== film.sceneCount + Number(hasLetter))
    throw new Error('Missing narration');
  let cursor = 0;
  let quiet = TITLE;
  const lines: { voice: StoryAsset; start: number; frames: number }[] = [];
  const speak = (voice: StoryAsset) => {
    const start = Math.max(cursor, quiet) + PAUSE;
    const frames = Math.ceil(seconds(voice.durationMs));
    lines.push({ voice, start, frames });
    quiet = start + frames;
  };
  const scenes = shots.map((shot, index) => {
    const frames = Math.floor(seconds(shot.durationMs));
    if (frames < 1) throw new Error('Film shot has no length');
    speak(voices[index]);
    const scene = { shot, start: cursor, frames };
    cursor += frames;
    return scene;
  });
  cursor = Math.max(cursor, quiet);
  let letter: { start: number; frames: number } | undefined;
  if (hasLetter) {
    const start = cursor;
    speak(voices[film.sceneCount]);
    letter = { start, frames: Math.max(4 * FPS, quiet + PAUSE - start) };
    cursor += letter.frames;
  }
  const song = film.items.find((row) => row.kind === 'song');
  const credits = {
    start: cursor,
    frames: Math.max(3 * FPS, Math.ceil(seconds(song?.durationMs))),
  };
  return {
    credits,
    letter,
    lines,
    scenes,
    song,
    total: credits.start + credits.frames + SLATE,
  };
}

export function filmRender(
  film: RenderStory,
  title: string,
  base: string,
  tv = false,
): IEditorRenderJobParams {
  const { credits, letter, lines, scenes, song, total } = filmTimeline(
    film,
    tv,
  );
  const video = track(EditorTrackType.VIDEO, 0);
  const audio = track(EditorTrackType.AUDIO, 100);
  const music = track(EditorTrackType.AUDIO, 16, 'score');
  const titles = track(EditorTrackType.TEXT, 100);
  const notes = track(EditorTrackType.TEXT, 100, 'credit');
  const sourceStorageKeys: Record<string, string> = {};
  const assetManifest: IEditorRenderJobParams['assetManifest'] = [];
  function asset(
    layer: IEditorTrack,
    item: StoryAsset | undefined,
    start: number,
    length: number,
  ) {
    if (!item?.storageKey || layer.type === EditorTrackType.TEXT)
      throw new Error('Missing film media');
    const clip = segment(item.id, start, length);
    clip.ingredientUrl = `${base}/${item.storageKey.replace(INGREDIENTS, '')}`;
    // A model's frame is a few pixels off the ratio of the film.
    if (layer === video) clip.placement = 'fill';
    layer.clips.push(clip);
    sourceStorageKeys[clip.id] = item.storageKey;
    assetManifest.push({
      clipId: clip.id,
      ingredientId: clip.id,
      ingredientUrl: clip.ingredientUrl,
      trackId: layer.id,
      type: layer.type,
    });
  }
  function card(
    id: string,
    text: string,
    start: number,
    duration: number,
    size: number,
    layer = titles,
    y = 50,
  ) {
    layer.clips.push({
      ...segment(id, start, duration),
      textOverlay: {
        text,
        position: { x: 50, y },
        color: '#ffe7b0',
        fontFamily: 'Georgia, serif',
        fontSize: size,
        fontWeight: 500,
        layout: 'card',
      },
    });
  }
  // Low in the frame, clear of the faces the opening picture shows.
  card(
    'title',
    title,
    0,
    TITLE,
    film.names.join('').length > 25 ? 58 : 82,
    titles,
    tv ? 82 : 78,
  );
  for (const { shot, start, frames } of scenes)
    asset(video, shot, start, frames);
  for (const { voice, start, frames } of lines)
    asset(audio, voice, start, frames);
  if (letter)
    card(
      'letter',
      film.letter ?? '',
      letter.start,
      letter.frames,
      tv ? 40 : 44,
    );
  asset(
    music,
    film.items.find((i) => i.kind === 'music'),
    0,
    song ? credits.start : total,
  );
  const cast = [
    ...film.names,
    ...filmPets(film.answers).map((pet) => pet.name),
  ];
  card('credits', cast.join(' · '), credits.start, credits.frames, 56);
  if (film.musicCredit)
    card(
      'music-credit',
      film.musicCredit,
      credits.start,
      credits.frames,
      tv ? 26 : 30,
      notes,
      84,
    );
  if (song) asset(audio, song, credits.start, credits.frames);
  card('slate', 'Genfeed', credits.start + credits.frames, SLATE, 56);

  return {
    assetManifest,
    sourceStorageKeys,
    rendererVersion: EDITOR_RENDERER_VERSION,
    snapshot: {
      projectId: film.orderId,
      version: 1,
      totalDurationFrames: total,
      settings: {
        format: tv ? IngredientFormat.LANDSCAPE : IngredientFormat.PORTRAIT,
        width: tv ? 1920 : 1080,
        height: tv ? 1080 : 1920,
        fps: FPS,
        backgroundColor: '#161429',
      },
      tracks: notes.clips.length
        ? [video, audio, music, titles, notes]
        : [video, audio, music, titles],
    },
  };
}

const INGREDIENTS = /^ingredients\//;
