import type { BrandAccessActor } from '@api/authorization/brand-access/brand-access.service';
import type { CredentialPlatform } from '@genfeedai/contracts';

/** API-only trusted argument, kept separate from metrics and provider/queue payloads. */
export type AnalyticsCollectionAuthorization = Readonly<{
  initiatingActor: BrandAccessActor & { isApiKey: boolean; scopes: string[] };
  /** Re-reads the actor's live authority; with a brand, also asserts access to that brand. */
  admit: (brandId?: string) => Promise<void>;
}>;

export type AnalyticsCollectionPost = {
  brandId: string;
  credentialId?: string;
  externalId: string;
  id: string;
  /** An Instagram thread child or a captured X reply: a comment on its network. */
  isComment?: boolean;
  isVideo?: boolean;
  organizationId: string;
  platform: CredentialPlatform;
};

export type SocialAnalyticsCollectionInput = {
  attemptKey?: string;
  posts: AnalyticsCollectionPost[];
};

export type TwitterAnalyticsCollectionInput = {
  attemptKey?: string;
  credentialId: string;
  posts: Array<Omit<AnalyticsCollectionPost, 'credentialId' | 'platform'>>;
};

export type YouTubeAnalyticsCollectionInput = {
  attemptKey?: string;
  brandId: string;
  credentialId?: string;
  organizationId: string;
  posts: Array<Omit<AnalyticsCollectionPost, 'credentialId' | 'platform'>>;
};
