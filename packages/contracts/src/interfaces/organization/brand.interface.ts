import type { AssetScope, CredentialPlatform } from '../..';
import type {
  BrandFontRoles,
  BrandPaletteColor,
} from '../../api-types/contracts/brand-kit-style.contract';
import type {
  IAsset,
  IBaseEntity,
  ICredential,
  ILink,
  IOrganization,
  IUser,
} from '../index';
import type {
  HeyGenAvatarRef,
  HeyGenConnectionRef,
} from '../integrations/heygen.interface';
import type { IBrandAgentPrompting } from './brand-profile.interface';
import type { WatermarkPosition } from './watermark-export.interface';

export interface IBrand extends IBaseEntity {
  organizationId?: string;
  userId?: string;
  user: IUser;
  organization: IOrganization;
  credentials: ICredential[];
  links: ILink[];

  label: string;
  description: string;
  text?: string;
  slug: string;

  watermarkText?: string | null;
  watermarkLogoId?: string | null;
  watermarkOpacity?: number;
  watermarkPosition?: WatermarkPosition;
  /** Mark for light footage; empty falls back to `watermarkLogoId`. */
  watermarkLightLogoId?: string | null;
  /** Mark for livestreams; empty falls back to `watermarkLogoId`. */
  watermarkLiveLogoId?: string | null;
  /** Watermark width as a share of the canvas width. Empty keeps the fit-inside default. */
  watermarkSizeRatio?: number | null;
  /** Distance from the left or right edge as a share of the canvas width. */
  watermarkInsetXRatio?: number | null;
  /** Distance from the top or bottom edge as a share of the canvas width. */
  watermarkInsetYRatio?: number | null;

  /** Brand image asset appended to the end of finished videos. */
  endCardAssetId?: string | null;
  /** Seconds the end card stays on screen. */
  endCardDurationSeconds?: number;
  isEndCardEnabled?: boolean;

  /** Name of the `.cube` colour LUT uploaded to the brand, when there is one. */
  lutFileName?: string | null;
  /** Grade the brand's finished videos with the uploaded LUT. */
  isLutEnabled?: boolean;

  logo?: IAsset;
  banner?: IAsset;
  /** Every live logo variant (see `kitSlot`), default logo included. */
  logos?: IAsset[];
  /** Every live banner and platform profile image (see `kitSlot`). */
  banners?: IAsset[];
  references?: IAsset[];

  logoUrl?: string;
  bannerUrl?: string;
  primaryReferenceUrl?: string;

  fontFamily: string;
  primaryColor: string;
  secondaryColor: string;
  backgroundColor: string;
  /** Named colors beyond primary, secondary and background. */
  colorPalette?: BrandPaletteColor[];
  /** The font for headings, body text and captions. */
  fontRoles?: BrandFontRoles;
  /** The look of the brand's images and video. Text generation never reads it. */
  visualDirection?: string;

  voice?: string;
  music?: string;

  defaultVideoModel?: string;
  defaultImageModel?: string;
  defaultImageToVideoModel?: string;
  defaultMusicModel?: string;
  defaultCopywritingModel?: string | null;
  defaultRewritingModel?: string | null;
  defaultImageEditModel?: string | null;
  defaultVoiceModel?: string | null;

  views?: number;
  totalCredentials?: number;

  youtubeHandle?: string;
  youtubeUrl?: string;

  tiktokHandle?: string;
  tiktokUrl?: string;

  instagramHandle?: string;
  instagramUrl?: string;

  twitterHandle?: string;
  twitterUrl?: string;

  linkedinHandle?: string;
  linkedinUrl?: string;

  twitterDeepLink?: string;
  tiktokDeepLink?: string;
  instagramDeepLink?: string;
  youtubeDeepLink?: string;
  linkedinDeepLink?: string;

  isVerified: boolean;
  isDefault: boolean;
  isFleetEnabled: boolean;
  /** Show reach and post metrics on the public profile; on unless the owner turns it off. */
  isPublicAnalyticsEnabled?: boolean;
  scope: AssetScope;
  isActive: boolean;
  isHighlighted?: boolean;
  /** The social accounts the brand connected, as public profile links. */
  socials?: IPublicBrandSocial[];

  agentConfig?: IBrandAgentConfig;
}

/**
 * A connected social account as a public profile shows it: the platform, the
 * public handle and the profile link. Nothing about the credential itself.
 */
export interface IPublicBrandSocial {
  handle: string;
  platform: CredentialPlatform;
  url: string;
}

/**
 * Totals a public profile shows, summed over every connected platform: lifetime
 * views, impressions and engagements from the creator's post analytics, and the
 * audience (followers, or subscribers on YouTube) at each account's latest
 * snapshot. A metric no platform reports is null.
 */
export interface IPublicBrandReach {
  engagements: number | null;
  followers: number | null;
  /** The larger of a post's views and impressions, summed over its posts. */
  views: number | null;
}

/** One connected platform's share of a profile's reach. */
export interface IPublicBrandPlatformReach {
  engagements: number;
  followers: number | null;
  /** Lowercase platform key, such as `instagram` or `twitter`. */
  platform: string;
  /** Posts that reported numbers on this platform. */
  posts: number;
  views: number;
}

/** The public analytics page: the profile's totals and each platform's share. */
export interface IPublicBrandAnalytics {
  platforms: IPublicBrandPlatformReach[];
  totals: IPublicBrandReach;
}

export interface IBrandAgentVoice {
  canonicalSource?: 'brand' | 'founder' | 'hybrid';
  tone?: string;
  style?: string;
  audience?: string[];
  values?: string[];
  messagingPillars?: string[];
  doNotSoundLike?: string[];
  sampleOutput?: string;
  taglines?: string[];
  hashtags?: string[];
  approvedHooks?: string[];
  bannedPhrases?: string[];
  writingRules?: string[];
  exemplarTexts?: string[];
}

export interface IBrandAgentStrategy {
  contentTypes?: string[];
  platforms?: string[];
  frequency?: string;
  goals?: string[];
  topics?: string[];
  /** What the brand sells and wants content to drive. */
  offers?: string[];
  /** Brands the content positions against. */
  competitors?: string[];
}

export interface IBrandAgentAutoPublish {
  /** Backend stores as `enabled` — aliased here to match project boolean convention */
  isEnabled?: boolean;
  enabled?: boolean;
  /**
   * Publish approval gate. Expert Path brands default to `true`: nothing
   * publishes without the expert's approval, including workflow-driven
   * auto-publish requests. Cleared when the operator enables auto-publish.
   */
  isApprovalRequired?: boolean;
}

export interface IBrandAgentPlatformOverride {
  defaultModel?: string;
  persona?: string;
  voice?: IBrandAgentVoice;
  strategy?: IBrandAgentStrategy;
}

export interface IBrandAgentSchedule {
  cronExpression?: string;
  enabled?: boolean;
  timezone?: string;
}

/** Persisted skill selection written by the enabled-skills endpoint. */
export interface IBrandSkillSelection {
  enabledSkills: string[];
  useDefaultSkills: boolean;
}

/** Effective skill selection after defaults and access rules are applied. */
export interface IBrandEffectiveSkillSelection {
  enabledSlugs: string[];
  isUsingDefaults: boolean;
}

export interface IBrandAgentConfig {
  avatarScenes?: { presenter: string; ingredientId: string }[];
  defaultModel?: string;
  defaultVoiceId?: string | null;
  defaultVoiceRef?: {
    source: 'catalog' | 'cloned';
    provider?: string;
    internalVoiceId?: string;
    externalVoiceId?: string;
    label?: string;
    preview?: string | null;
    ownership?: 'private' | 'public';
    connection?: HeyGenConnectionRef;
  } | null;
  defaultVoiceProvider?: string | null;
  defaultAvatarRef?: HeyGenAvatarRef | null;
  defaultAvatarPhotoUrl?: string | null;
  defaultAvatarIngredientId?: string | null;
  heygenAvatarId?: string | null;
  heygenVoiceId?: string | null;
  persona?: string;
  enabledSkills?: string[];
  /** Defaults apply instead of `enabledSkills`; undefined means defaults while the list is empty. */
  useDefaultSkills?: boolean;
  voice?: IBrandAgentVoice;
  strategy?: IBrandAgentStrategy;
  prompting?: IBrandAgentPrompting;
  autoPublish?: IBrandAgentAutoPublish;
  platformOverrides?: Record<string, IBrandAgentPlatformOverride>;
  schedule?: IBrandAgentSchedule;
}
