import { cleanYouTubeUrl, isYouTubeUrl } from './youtube-url.helper';

export interface UTMParameters {
  source: string;
  medium: string;
  campaign: string;
  content: string;
}

const LINK_TYPE_PATTERNS: Array<{ pattern: string; type: string }> = [
  { pattern: 'youtube.com', type: 'social_youtube' },
  { pattern: 'youtu.be', type: 'social_youtube' },
  { pattern: 'tiktok.com', type: 'social_tiktok' },
  { pattern: 'instagram.com', type: 'social_instagram' },
  { pattern: 'twitter.com', type: 'social_twitter' },
  { pattern: 'x.com', type: 'social_twitter' },
  { pattern: 'linkedin.com', type: 'social_linkedin' },
  { pattern: 'facebook.com', type: 'social_facebook' },
  { pattern: 'calendly.com', type: 'integration_calendly' },
  { pattern: 'stripe.com', type: 'integration_stripe' },
  { pattern: 'paypal.com', type: 'integration_paypal' },
];

function linkTypeForHostname(hostname: string): string {
  const host = hostname.toLowerCase();
  const match = LINK_TYPE_PATTERNS.find(({ pattern }) =>
    host.includes(pattern),
  );
  return match?.type ?? 'custom_link';
}

export function getLinkType(url: string): string {
  try {
    return linkTypeForHostname(new URL(url).hostname);
  } catch {
    return 'custom_link';
  }
}

export function addUTMParameters(
  url: string,
  username: string,
  linkType?: string,
): string {
  if (!url || url.trim() === '') {
    return url;
  }

  if (isYouTubeUrl(url)) {
    return cleanYouTubeUrl(url);
  }

  try {
    const urlObj = new URL(url);

    if (urlObj.searchParams.has('utm_source')) {
      return url;
    }

    const contentType = linkType || linkTypeForHostname(urlObj.hostname);

    urlObj.searchParams.append('utm_source', 'genfeedai_profile');
    urlObj.searchParams.append('utm_medium', 'profile_link');
    urlObj.searchParams.append('utm_campaign', username);
    urlObj.searchParams.append('utm_content', contentType);

    return urlObj.toString();
  } catch {
    return url;
  }
}
