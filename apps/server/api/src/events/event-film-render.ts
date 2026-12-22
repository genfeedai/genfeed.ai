import { filmPets } from '@api/events/event-film-pets';
import { EditorTrackType, IngredientFormat } from '@genfeedai/contracts';
import {
  FILM_TIER_DETAILS,
  filmSceneCount,
  filmTier,
} from '@genfeedai/contracts/constants';
import {
  EDITOR_RENDERER_VERSION,
  type IEditorClip,
  type IEditorRenderJobParams,
  type IEditorTrack,
} from '@genfeedai/contracts/interfaces';
import type { EventFilm, EventFilmItem } from '@genfeedai/prisma';

const FPS = 24;
const TITLE = 3 * FPS;
const SLATE = 2 * FPS;

export type FilmWithItems = EventFilm & { items: EventFilmItem[] };
type StoryAsset = Pick<
  EventFilmItem,
  'id' | 'kind' | 'storageKey' | 'position' | 'durationMs'
>;
export interface RenderStory {
  items: StoryAsset[];
  tier: string;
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

function filmTimeline(film: RenderStory) {
  const tier = FILM_TIER_DETAILS[filmTier(film.tier)];
  const voices = film.items
    .filter((i) => i.kind === 'speech')
    .sort((a, b) => a.position - b.position);
  const song = film.items.find((row) => row.kind === 'song');
  const credits = Math.max(
    3 * FPS,
    Math.ceil(((song?.durationMs ?? 0) * FPS) / 1000),
  );
  if (voices.length !== tier.scenes + Number(film.addons.includes('letter')))
    throw new Error('Missing narration');
  const durations = voices.map((voice, i) =>
    Math.max(
      i === tier.scenes ? 4 * FPS : 5 * FPS,
      Math.ceil((((voice.durationMs ?? 0) + 500) * FPS) / 1000),
    ),
  );
  // Share spare time across the scenes. Never cut a spoken word to hit a nominal length.
  let spare =
    tier.seconds * FPS -
    TITLE -
    SLATE -
    3 * FPS -
    durations.slice(0, tier.scenes).reduce((sum, n) => sum + n, 0);
  for (let i = 0; i < tier.scenes && spare > 0; i++) {
    const frames = Math.ceil(spare / (tier.scenes - i));
    durations[i] += frames;
    spare -= frames;
  }
  return {
    song,
    credits,
    durations,
    voices,
    total: TITLE + SLATE + credits + durations.reduce((sum, n) => sum + n, 0),
  };
}

export function filmRender(
  film: RenderStory,
  title: string,
  base: string,
  tv = false,
): IEditorRenderJobParams {
  const { durations, voices, total, song, credits } = filmTimeline(film);
  const find = (kind: string, position: number) =>
    film.items.find((i) => i.kind === kind && i.position === position);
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
    if (item.kind === 'still' || item.kind === 'wide') {
      clip.mediaType = 'image';
      clip.stillMotion = tv && item.kind === 'still' ? 'contain' : 'cover';
    }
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
  card('title', title, 0, TITLE, film.names.join('').length > 25 ? 58 : 82);
  let cursor = TITLE;
  for (const [index, voice] of voices.entries()) {
    const frames = durations[index];
    asset(
      audio,
      voice,
      cursor,
      Math.min(frames, Math.ceil(((voice.durationMs ?? 0) * FPS) / 1000) + 4),
    );
    if (index === filmSceneCount(film.tier)) {
      card('letter', film.letter ?? '', cursor, frames, tv ? 40 : 44);
    } else {
      // The moving clips are vertical, so a widescreen picture replaces both.
      // One that could not be drawn holds the approved scene and changes nothing.
      const still = find('still', index);
      const drawn = tv ? find('wide', index) : undefined;
      const wide = drawn?.storageKey === still?.storageKey ? undefined : drawn;
      const clip = wide ? undefined : find('clip', index);
      const moving = clip
        ? Math.min(frames, Math.floor(((clip.durationMs ?? 5000) * FPS) / 1000))
        : 0;
      const hold = frames - moving;
      if (hold > 0) asset(video, wide ?? still, cursor, hold);
      if (clip) asset(video, clip, cursor + hold, moving);
    }
    cursor += frames;
  }
  asset(
    music,
    film.items.find((i) => i.kind === 'music'),
    0,
    song ? cursor : total,
  );
  const cast = [
    ...film.names,
    ...filmPets(film.answers).map((pet) => pet.name),
  ];
  card('credits', cast.join(' · '), cursor, credits, 56);
  if (film.musicCredit)
    card(
      'music-credit',
      film.musicCredit,
      cursor,
      credits,
      tv ? 26 : 30,
      notes,
      84,
    );
  if (song) asset(audio, song, cursor, credits);
  cursor += credits;
  card('slate', 'Genfeed', cursor, SLATE, 56);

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
