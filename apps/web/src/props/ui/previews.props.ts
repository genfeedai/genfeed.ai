import type {
  IChannelTarget,
  ICredential,
  IReleaseGroup,
  IReleaseMediaReference,
} from '@genfeedai/contracts/interfaces';
import type {
  PlatformPreviewLinkCard,
  PlatformPreviewProps,
} from '@genfeedai/props/components/platform-preview.props';

/**
 * The slice of a release group a preview renderer needs. `attachments` is
 * included because signature and first-comment content can live at either
 * level: `release.attachments` carries release-wide entries (e.g. a global
 * signature), while `target.attachments` carries entries scoped to one
 * channel target. Renderers merge both sources.
 */
export type TargetPreviewRelease = Pick<
  IReleaseGroup,
  'attachments' | 'baseContent' | 'media' | 'title'
>;

/** The slice of a connected credential a preview renderer needs for author identity. */
export type TargetPreviewCredential = Pick<
  ICredential,
  'externalAvatar' | 'externalHandle' | 'externalName' | 'label' | 'platform'
> &
  Partial<Pick<ICredential, 'brand' | 'externalId'>>;

/** A later post of the thread, shown as a reply under the first one. */
export interface TargetPreviewReply {
  id: string;
  /** Plain text. */
  caption: string;
  media: IReleaseMediaReference[];
}

export interface TargetPreviewProps {
  release: TargetPreviewRelease;
  target: IChannelTarget;
  credential: TargetPreviewCredential;
  className?: string;
  /**
   * The author's name opens the account's brand page and the `@handle` its
   * profile on the network. For a detail view only: never inside a link or
   * button, and only for a real connected account (one with a handle).
   */
  hasAccountLinks?: boolean;
  /** The card each link in the text shares, keyed by link. */
  linkPreviews?: Readonly<Record<string, PlatformPreviewLinkCard | undefined>>;
  replies?: TargetPreviewReply[];
  /** The privacy levels TikTok allows this account; null when not known. */
  tiktokPrivacyOptions?: string[] | null;
  /** Tallest a single picture or video may be (a CSS length). */
  mediaMaxHeight?: PlatformPreviewProps['mediaMaxHeight'];
  /** `compact` is the flat card for a narrow side panel: author, media, text. */
  presentation?: PlatformPreviewProps['presentation'];
}
