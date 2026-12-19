import type { ChristmasRecipient } from '@genfeedai/contracts/constants';
export type Scene =
  | 'couple-market'
  | 'couple-window'
  | 'family-morning'
  | 'grand-kitchen'
  | 'grand-ornament'
  | 'hero-tv'
  | 'kid-forest'
  | 'kid-moon';

/** The gallery leads with one large frame, then four smaller ones. */
const GALLERY: Scene[] = [
  'grand-ornament',
  'couple-market',
  'kid-moon',
  'family-morning',
  'grand-kitchen',
];

/** Short animated moments; each poster is the clip's first frame. */
const CLIPS = ['couple-window', 'kid-forest'] as const;

/** An example photo beside the character drawn from it. */
const CAST = ['couple', 'grandparents', 'family'] as const;

const RECIPIENT_SCENES: Record<ChristmasRecipient, Scene> = {
  everything: 'couple-window',
  grandparents: 'grand-ornament',
  kids: 'kid-moon',
  mum: 'grand-kitchen',
  parents: 'family-morning',
  partner: 'couple-market',
};

/** Where a scene lives under the CDN. */
export const scenePath = (scene: Scene) =>
  `/assets/events/christmas/film/scenes/${scene}.webp`;

export const fallbackMedia = {
  beforePhoto: '/assets/events/christmas-before.webp',
  ogImage: 'https://genfeed.ai/og',
  recipientScenes: RECIPIENT_SCENES,
  gallery: GALLERY,
  clips: CLIPS,
  cast: CAST,
};
declare const __CHRISTMAS_MEDIA__: string;
export const christmasMedia: typeof fallbackMedia & { sampleUrl?: string } =
  typeof __CHRISTMAS_MEDIA__ === 'string'
    ? JSON.parse(__CHRISTMAS_MEDIA__)
    : fallbackMedia;
