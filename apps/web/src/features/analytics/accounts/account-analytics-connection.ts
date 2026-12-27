import type { IAccountAnalyticsIdentity } from '@genfeedai/contracts/interfaces';
import type { BrandDetailSocialConnection } from '@genfeedai/props/pages/brand-detail.props';

/** The account an analytics row is about, in the shape `AccountCell` draws. */
export function toAccountConnection(
  identity: IAccountAnalyticsIdentity,
): BrandDetailSocialConnection {
  return {
    avatarUrl: identity.externalAvatar,
    credentialId: identity.credentialId,
    handle: identity.externalHandle,
    isConnected: identity.isConnected,
    label: identity.label,
    name: identity.externalName,
    platform: identity.platform,
  };
}
