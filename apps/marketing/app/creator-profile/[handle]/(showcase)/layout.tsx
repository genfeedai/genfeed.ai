import type { CreatorRouteProps } from '@props/content/creator.props';
import type { LayoutProps } from '@props/layout/layout.props';
import PublicShell from '@ui/shell/PublicShell';
import CreatorFooter from '@web-components/creator/CreatorFooter';
import { getPublicReferralCodeBySlug } from './creator-loader';

/**
 * Creator profiles, their posts and their articles carry no top bar, only a
 * one-line footer: readers arrive from social to see the creator, so the page
 * opens on the creator, and the footer keeps every page from being a crawl dead
 * end. Invite links sit outside this group and keep their bare frame. The
 * footer's "Made with Genfeed" carries the creator's referral code.
 */
export default async function CreatorShowcaseLayout({
  children,
  params,
}: LayoutProps & CreatorRouteProps) {
  const { handle } = await params;
  const referralCode = await getPublicReferralCodeBySlug(handle);

  return (
    <PublicShell mainClassName="pt-0">
      {children}
      <CreatorFooter referralCode={referralCode} />
    </PublicShell>
  );
}
