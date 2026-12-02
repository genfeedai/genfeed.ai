import { IngredientFormat, IngredientStatus } from '@genfeedai/contracts';
import { RectangleHorizontal, RectangleVertical, Square } from 'lucide-react';
import type { ReactNode } from 'react';

/** A default option names its label by a `ui.filtersButton` key; a provider or ratio name needs no translation and keeps `label`. */
export interface DefaultFilterOption {
  icon?: ReactNode;
  label?: string;
  labelKey?: string;
  value: string;
}

export const DEFAULT_STATUS_OPTIONS: DefaultFilterOption[] = [
  { labelKey: 'defaults.status.uploaded', value: IngredientStatus.UPLOADED },
  { labelKey: 'defaults.status.completed', value: IngredientStatus.GENERATED },
  { labelKey: 'defaults.status.validated', value: IngredientStatus.VALIDATED },
  { labelKey: 'defaults.status.archived', value: IngredientStatus.ARCHIVED },
  { labelKey: 'defaults.status.draft', value: IngredientStatus.DRAFT },
  {
    labelKey: 'defaults.status.processing',
    value: IngredientStatus.PROCESSING,
  },
  { labelKey: 'defaults.status.failed', value: IngredientStatus.FAILED },
];

export const DEFAULT_FORMAT_OPTIONS: DefaultFilterOption[] = [
  { labelKey: 'all', value: '' },
  {
    icon: <Square size={16} />,
    label: '1:1',
    value: IngredientFormat.SQUARE,
  },
  {
    icon: <RectangleHorizontal size={16} />,
    label: '16:9',
    value: IngredientFormat.LANDSCAPE,
  },
  {
    icon: <RectangleVertical size={16} />,
    label: '9:16',
    value: IngredientFormat.PORTRAIT,
  },
];

export const DEFAULT_TYPE_OPTIONS: DefaultFilterOption[] = [
  { labelKey: 'all', value: '' },
  { labelKey: 'defaults.type.video', value: 'video' },
  { labelKey: 'defaults.type.image', value: 'image' },
  { labelKey: 'defaults.type.audio', value: 'audio' },
  { labelKey: 'defaults.type.clip', value: 'clip' },
  { labelKey: 'defaults.type.avatar', value: 'avatar' },
  { labelKey: 'defaults.type.voice', value: 'voice' },
  { labelKey: 'defaults.type.music', value: 'music' },
  { label: 'GIF', value: 'gif' },
  { labelKey: 'defaults.type.imageToVideo', value: 'image-to-video' },
];

export const DEFAULT_SORT_OPTIONS: DefaultFilterOption[] = [
  { labelKey: 'defaults.sort.latest', value: '' },
  { labelKey: 'defaults.sort.newest', value: 'createdAt: -1' },
  { labelKey: 'defaults.sort.oldest', value: 'createdAt: 1' },
  { labelKey: 'defaults.sort.nameAsc', value: 'label: 1' },
  { labelKey: 'defaults.sort.nameDesc', value: 'label: -1' },
  { labelKey: 'defaults.sort.recentlyUpdated', value: 'updatedAt: -1' },
];

export const DEFAULT_FAVORITE_OPTIONS: DefaultFilterOption[] = [
  { labelKey: 'defaults.favorite.allItems', value: '' },
  { labelKey: 'defaults.favorite.favoritesOnly', value: 'true' },
  { labelKey: 'defaults.favorite.nonFavorites', value: 'false' },
];

export const DEFAULT_PROVIDER_OPTIONS: DefaultFilterOption[] = [
  { labelKey: 'defaults.provider.all', value: '' },
  { label: 'Runway', value: 'runway' },
  { label: 'Leonardo', value: 'leonardo' },
  { label: 'ElevenLabs', value: 'elevenlabs' },
  { label: 'OpenAI', value: 'openai' },
  { label: 'Anthropic', value: 'anthropic' },
  { label: 'Google', value: 'google' },
  { label: 'Stability AI', value: 'stability' },
  { label: 'Midjourney', value: 'midjourney' },
  { label: 'Replicate', value: 'replicate' },
];

export const DEFAULT_MODEL_OPTIONS: DefaultFilterOption[] = [
  { labelKey: 'defaults.model.all', value: '' },
];

export const DEFAULT_ACCOUNT_OPTIONS: DefaultFilterOption[] = [
  { labelKey: 'defaults.brand.all', value: '' },
];

export const DEFAULT_FILTER_OPTIONS = {};

export const DEFAULT_VISIBLE_FILTERS = {
  favorite: false,
  format: true,
  model: false,
  provider: true,
  search: true,
  sort: true,
  status: true,
  type: true,
};
