import type {
  AdMultiplierAccounts,
  AdMultiplierChange,
  AdMultiplierQuote,
  AdMultiplierRun,
  AdMultiplierVersion,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import type { SourceVideoEditLimits } from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { ReactNode, RefObject } from 'react';

export type AdMultiplierChangeKind = AdMultiplierChange['kind'];

/** A person who can take the original person's place. */
export interface AdMultiplierPerson {
  imageId: string;
  name: string;
  /** The voice saved with a character, when this brand can use it. */
  ownVoiceId?: string;
}

/** The suppliers that run on the customer's own account. */
export type AdMultiplierSupplier = 'ElevenLabs' | 'HeyGen';

export interface AdMultiplierVoice {
  gender?: string;
  id: string;
  name: string;
  previewUrl?: string;
  /** The supplier, by its own name. */
  source: AdMultiplierSupplier;
}

export interface AdMultiplierPicks {
  changes: Partial<
    Record<AdMultiplierChangeKind, { imageId?: string; instruction: string }>
  >;
  hasOriginalPerson: boolean;
  /** Picked people, by picture, in the order they were picked. */
  imageIds: string[];
  languages: ContentLanguage[];
  modelKey?: string;
  /**
   * Voices chosen by hand, by picture; null is the original voice. A person
   * who is missing here speaks with the voice saved with the character.
   */
  voiceIds: Record<string, string | null>;
}

export interface AdMultiplierDialogProps {
  brandId: string;
  onClose: () => void;
  onCreatePost: (video: IIngredient) => void;
  video: IIngredient;
}

/** What an avatar or a change needs of the video, and what is wrong with it. */
export interface AdMultiplierVideoCheck {
  limits: SourceVideoEditLimits;
  problem?: 'large' | 'long' | 'short' | 'small';
  video: { duration?: number; height?: number; width?: number };
}

export interface AdMultiplierPickerProps {
  brandId: string;
  onStarted: (run: AdMultiplierRun) => void;
  onViewVersions?: () => void;
  people: readonly AdMultiplierPerson[];
  video: IIngredient;
}

export interface AdMultiplierLanguagesFieldProps {
  /** Missing while it is being read. */
  accounts?: AdMultiplierAccounts;
  /** The language the original speaks, when it is known. */
  language?: string | null;
  languages: ContentLanguage[];
  onChange: (languages: ContentLanguage[]) => void;
}

export interface AdMultiplierConnectNoticeProps {
  children: ReactNode;
}

export interface AdMultiplierPeopleFieldProps {
  images: ReadonlyMap<string, IIngredient>;
  onOpenLibrary: () => void;
  onToggleOriginal: () => void;
  onTogglePerson: (person: AdMultiplierPerson) => void;
  people: readonly AdMultiplierPerson[];
  picks: AdMultiplierPicks;
  video: IIngredient;
}

export interface AdMultiplierVoicesFieldProps {
  hasError: boolean;
  images: ReadonlyMap<string, IIngredient>;
  isLoading: boolean;
  onChange: (imageId: string, voiceId: string | null) => void;
  people: readonly AdMultiplierPerson[];
  /** Suppliers of saved voices that wait for an account. */
  missingSuppliers: readonly AdMultiplierSupplier[];
  /** The voice each person gets, after the defaults. */
  voiceIds: ReadonlyMap<string, string>;
  voices: readonly AdMultiplierVoice[];
}

export interface AdMultiplierVoiceSelectProps {
  hasError: boolean;
  isLoading: boolean;
  onChange: (voiceId: string | null) => void;
  person: AdMultiplierPerson;
  voiceId?: string;
  voices: readonly AdMultiplierVoice[];
}

export interface AdMultiplierChangesFieldProps {
  changes: AdMultiplierPicks['changes'];
  images: ReadonlyMap<string, IIngredient>;
  onChange: (changes: AdMultiplierPicks['changes']) => void;
  onOpenLibrary: (kind: AdMultiplierChangeKind) => void;
}

export interface AdMultiplierModelFieldProps {
  modelKey?: string;
  onChange: (modelKey: string | undefined) => void;
  quote?: AdMultiplierQuote;
}

/** Versions of one sort that cost the same, as one part of a price. */
export interface AdMultiplierPricePart {
  count: number;
  /** What one of them can cost at most. */
  credits: number;
  sort: 'languages' | 'newAvatars' | 'originalEdits';
}

export interface AdMultiplierPriceProps {
  error: string | null;
  isLoading: boolean;
  quote?: AdMultiplierQuote;
  versionCount: number;
  /** The suppliers of the picked voices. */
  voiceSuppliers: readonly AdMultiplierSupplier[];
}

export interface AdMultiplierSectionProps {
  children: ReactNode;
  title: string;
}

export interface AdMultiplierResultsProps {
  brandId: string;
  onAddVersions: () => void;
  onCreatePost: (video: IIngredient) => void;
  onSelectRun: (runId: string) => void;
  people: readonly AdMultiplierPerson[];
  run: AdMultiplierRun;
  runs: readonly AdMultiplierRun[];
  video: IIngredient;
}

export interface AdMultiplierVersionCardProps {
  asset?: IIngredient;
  title: string;
  value: string;
  version: AdMultiplierVersion;
}

export interface AdMultiplierVersionActionsProps {
  asset?: IIngredient;
  brandId: string;
  onCreatePost: (video: IIngredient) => void;
  run: AdMultiplierRun;
  version: AdMultiplierVersion;
}

export interface AdMultiplierVideoProps {
  caption: string;
  label: string;
  video: IIngredient;
  videoRef: RefObject<HTMLVideoElement | null>;
}
