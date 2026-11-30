import { isSaaS } from '@genfeedai/config/deployment';
import GoogleTagManagerScript from './GoogleTagManagerScript';
import { buildGoogleTagManagerNoscriptUrl } from './google-tag-manager';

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
        <noscript>
          <iframe
            height="0"
            src={buildGoogleTagManagerNoscriptUrl(containerId)}
            style={{ display: 'none', visibility: 'hidden' }}
            title="Google Tag Manager"
            width="0"
          />
        </noscript>
      ) : null}
    </>
  );
}
