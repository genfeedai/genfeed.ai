import { isSaaS } from '@genfeedai/config/deployment';
import GoogleTagManagerScript from './GoogleTagManagerScript';
import { buildGoogleTagManagerNoscriptMarkup } from './google-tag-manager';

interface GoogleTagManagerProps {
  containerId: string;
}

/**
 * Google's two-part install: the loader (client, Cloud hosts only) and the
 * `<noscript>` iframe for visitors without JavaScript, which Google asks to
 * sit right after the opening `<body>` tag.
 */
export default function GoogleTagManager({
  containerId,
}: GoogleTagManagerProps) {
  return (
    <>
      <GoogleTagManagerScript containerId={containerId} />
      {isSaaS() ? (
        <noscript
          // biome-ignore lint/security/noDangerouslySetInnerHtml: Google's own noscript markup, built from a validated container id
          dangerouslySetInnerHTML={{
            __html: buildGoogleTagManagerNoscriptMarkup(containerId),
          }}
        />
      ) : null}
    </>
  );
}
