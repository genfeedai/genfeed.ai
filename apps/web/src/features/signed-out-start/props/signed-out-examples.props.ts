import type { IPublicBrandAnalytics } from '@genfeedai/contracts/interfaces';
import type { ReactNode } from 'react';

/** The sidebar apps a visitor can open, by their id in the app registry. */
export type SignedOutExampleSection = 'analytics' | 'library' | 'publishing';

export interface SignedOutExampleMedia {
  height?: number;
  isVideo: boolean;
  url: string;
  width?: number;
}

/** A public post of Genfeed's own profile, as plain data. */
export interface SignedOutExamplePost {
  comments: number;
  /** The post's page on Genfeed's public profile. */
  href: string;
  id: string;
  likes: number;
  media?: SignedOutExampleMedia;
  /** Lowercase platform keys, the first one being the post's own. */
  platforms: string[];
  publishedAt?: string;
  title: string;
  /** Null when the platform reports no views. */
  views: number | null;
}

export interface SignedOutExamples {
  /** Null when the profile's public analytics cannot be read. */
  analytics: IPublicBrandAnalytics | null;
  posts: SignedOutExamplePost[];
}

export interface SignedOutExampleFrameProps {
  children: ReactNode;
  left?: ReactNode;
  right?: ReactNode;
  section: SignedOutExampleSection;
}

export interface SignedOutPostsProps {
  posts: readonly SignedOutExamplePost[];
}

export interface SignedOutPostTileProps {
  post: SignedOutExamplePost;
  /** Its place in a ranking; a ranked tile shows its numbers. */
  rank?: number;
}
