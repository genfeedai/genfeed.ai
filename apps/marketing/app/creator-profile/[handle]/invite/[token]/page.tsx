import { getInvitePreview } from '@data/invite-preview';
import type { InviteRouteProps } from '@props/content/invite.props';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import InviteView from './invite-view';

/** Read on every request: never a stored copy of someone's drafts. */
export const dynamic = 'force-dynamic';

const TITLE = 'Private page | Genfeed';
const DESCRIPTION = 'A private page from Genfeed.';

/**
 * The link is the credential: out of search, never passed on as a referrer,
 * and nothing about the brand in the head, which a link preview shows to
 * whoever the link is pasted next to.
 */
export const metadata: Metadata = {
  description: DESCRIPTION,
  openGraph: { description: DESCRIPTION, title: TITLE, type: 'website' },
  referrer: 'no-referrer',
  robots: { follow: false, index: false, noarchive: true },
  title: TITLE,
  twitter: { card: 'summary', description: DESCRIPTION, title: TITLE },
};

export default async function InvitePage({ params }: InviteRouteProps) {
  const { handle, token } = await params;
  const preview = await getInvitePreview(handle, token);

  if (!preview) {
    notFound();
  }

  return <InviteView preview={preview} token={token} />;
}
