import { Platform } from '@genfeedai/contracts';
import { SocialUrlHelper } from '@genfeedai/helpers';
import {
  readFacebookPostUrl,
  readInstagramPostUrl,
  readLinkedInPostUrl,
  readRedditPostUrl,
  readThreadsPostUrl,
  readXPostUrl,
} from '~platforms/post-permalink';

const TWITTER_STATUS_PATH_PATTERN = /^\/([^/]+)\/status\/(\d+)(?:\/|$)/;
const POSTS_PATH_ID_PATTERN = /\/posts\/([^/]+)/;
const POSTS_PATH_ID_NO_QUERY_PATTERN = /\/posts\/([^/?]+)/;
const MARKETPLACE_ITEM_ID_PATTERN = /\/marketplace\/item\/([^/]+)/;
const INSTAGRAM_POST_ID_PATTERN = /\/p\/([^/]+)/;
const INSTAGRAM_REEL_ID_PATTERN = /\/reels?\/([^/]+)/;
const LINKEDIN_ACTIVITY_ID_PATTERN = /activity:(\d+)/;
const LINKEDIN_POST_PATH = /^\/(?:feed\/update|posts|pulse)\/([^/]+)\/?$/;
const REDDIT_COMMENTS_ID_PATTERN = /\/comments\/([a-z0-9]+)\//;
const TIKTOK_VIDEO_AUTHOR_PATTERN = /@([^/]+)\/video/;
const TIKTOK_POST_ID_PATTERN = /\/(?:video|photo)\/(\d+)/;
const THREADS_POST_ID_PATTERN = /\/(?:post|t)\/([^/?#]+)/;

interface MediaReplyConfig {
  // File input that takes the media once it exists, or after the button is clicked
  fileInput: string;
  image: boolean;
  // Control that reveals the file input when the site creates it on demand
  mediaButton?: string;
  // How long to wait for the input after clicking the media button
  openDelayMs: number;
  video: boolean;
}

// Platform configuration for multi-platform support
export interface PlatformConfig {
  name: string;
  platform: Platform; // Added enum reference
  hostnames: string[];
  // Optional URL patterns for pathname-based detection (useful for SPAs)
  urlPatterns?: RegExp[];
  selectors: {
    // Selector for the post/tweet/comment container
    postContainer: string;
    // Selector for the action buttons container (like, share, etc.)
    actionsContainer: string;
    // Selector for the reply/comment textarea
    replyTextarea: string;
    // Selector of the control that opens a collapsed reply box, when there is one
    replyActivator?: string;
    // Selector for the post/submit button
    submitButton?: string;
    // Row of icon buttons (media, GIF, emoji...) in a composer; the group joins it when present
    toolbar?: string;
    // Selector to identify individual posts
    postIdentifier: string;
    // Selectors tried in order for the text and author of a post
    postText?: string[];
    postAuthor?: string[];
  };
  // Author of the post inside `root`, for sites whose author name has no stable selector
  readPostAuthor?: (root: ParentNode) => string;
  /**
   * The link to one post, read from its container. Set only where that
   * container is a post in a feed (on TikTok and YouTube it is a comment).
   */
  readPostUrl?: (post: Element) => string | null;
  // Visible text of the submit button, for sites that give it no stable selector
  submitButtonLabels?: string[];
  /**
   * Only mount beside a submit button that sits in a composer (an ancestor
   * that also holds the reply box), and never above that composer. Keeps stray
   * or hidden submit buttons from getting a group.
   */
  scopeToComposer?: boolean;
  // How an image or video can be attached to this site's reply box; text-only when absent
  mediaReply?: MediaReplyConfig;
  // Function to extract post ID from URL or element
  extractPostId: (element?: Element) => string | null;
  // Function to construct post URL from post ID
  constructPostUrl: (postId: string) => string;
}

// The comment box's photo button, and the share box's Media button on its own screen.
const LINKEDIN_PHOTO_BUTTON =
  'button[aria-label="Share photo"], [data-sdui-screen$=".sharing.ShareCompose"] button[aria-label="Media"]';
const LINKEDIN_POST_MENU_LABEL = 'Open control menu for post by ';

function parseTwitterPostUrl(value: string) {
  try {
    const url = new URL(value, 'https://x.com');
    if (
      !['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'].includes(
        url.hostname,
      )
    )
      return null;
    const match = url.pathname.match(TWITTER_STATUS_PATH_PATTERN);
    return match
      ? { tweetId: match[2], username: match[1] === 'i' ? undefined : match[1] }
      : null;
  } catch {
    return null;
  }
}

export const platforms: Record<string, PlatformConfig> = {
  facebook: {
    constructPostUrl: (postId: string) =>
      `https://facebook.com/posts/${postId}`,
    extractPostId: (element) => {
      // Facebook post IDs are complex, try to get from URL
      const match = window.location.pathname.match(POSTS_PATH_ID_PATTERN);
      if (match) {
        return match[1];
      }

      // Try story_fbid from URL
      const urlParams = new URLSearchParams(window.location.search);
      const storyId = urlParams.get('story_fbid');
      if (storyId) {
        return storyId;
      }

      // Try to get from element data attributes
      if (element) {
        const article = element.closest('div[role="article"]');
        if (article) {
          const href = article.querySelector('a[href*="/posts/"]');
          if (href) {
            const hrefMatch = href
              .getAttribute('href')
              ?.match(POSTS_PATH_ID_NO_QUERY_PATTERN);
            if (hrefMatch) {
              return hrefMatch[1];
            }
          }
        }
      }

      return null;
    },
    hostnames: ['facebook.com', 'www.facebook.com'],
    name: 'Facebook',
    platform: Platform.FACEBOOK,
    readPostUrl: readFacebookPostUrl,
    selectors: {
      actionsContainer: 'div[aria-label*="actions"]',
      postContainer: 'div[role="article"]',
      postIdentifier: 'div[role="article"]',
      replyTextarea:
        'div[contenteditable="true"][role="textbox"], div[aria-label*="comment"]',
      submitButton: 'div[aria-label*="Post"] div[role="button"]',
      postAuthor: [
        'h2[dir="auto"] a',
        'span.fwb a',
        '[data-testid="story-subtitle"] a',
      ],
      postText: [
        '[data-ad-preview="message"]',
        'div[data-testid="post_message"]',
        '.userContent-body',
        'div[dir="auto"][style*="text-align"]',
      ],
    },
    mediaReply: {
      fileInput:
        'input[type="file"][accept*="image"], input[type="file"][multiple][accept]',
      image: true,
      mediaButton:
        '[aria-label*="photo"], [aria-label*="Photo"], [data-testid="photo-video-button"], div[role="button"][aria-label*="Attach"]',
      openDelayMs: 500,
      video: false,
    },
    // URL patterns for different Facebook sections (feed, marketplace, etc.)
    urlPatterns: [
      /^\/$/, // Home feed
      /^\/marketplace/, // Marketplace
      /^\/watch/, // Watch
      /^\/groups/, // Groups
      /^\/pages/, // Pages
      /^\/events/, // Events
    ],
  },

  facebookMarketplace: {
    constructPostUrl: (postId: string) =>
      `https://facebook.com/marketplace/item/${postId}`,
    extractPostId: () => {
      const match = window.location.pathname.match(MARKETPLACE_ITEM_ID_PATTERN);
      return match ? match[1] : null;
    },
    hostnames: ['facebook.com', 'www.facebook.com'],
    name: 'Facebook Marketplace',
    platform: Platform.FACEBOOK,
    selectors: {
      actionsContainer:
        'div[aria-label*="Message"], div[aria-label*="Actions"], div[aria-label*="Seller actions"]',
      postContainer: 'div[role="main"] div[aria-label*="Marketplace"], article',
      postIdentifier:
        'div[role="main"] article, div[aria-label*="Marketplace"]',
      replyTextarea:
        'div[contenteditable="true"][role="textbox"], textarea[aria-label*="Message"], div[aria-label*="Message"]',
      submitButton:
        'div[aria-label*="Send"] div[role="button"], div[aria-label*="Message"] div[role="button"]',
    },
    urlPatterns: [/\/marketplace\//],
  },

  instagram: {
    constructPostUrl: (postId: string) =>
      window.location.pathname.match(INSTAGRAM_REEL_ID_PATTERN)?.[1] === postId
        ? `https://www.instagram.com/reel/${postId}/`
        : SocialUrlHelper.buildInstagramUrl(postId),
    extractPostId: (_element) => {
      // Instagram post IDs are in the URL
      const match = window.location.pathname.match(INSTAGRAM_POST_ID_PATTERN);
      if (match) {
        return match[1];
      }

      // Try reel
      const reelMatch = window.location.pathname.match(
        INSTAGRAM_REEL_ID_PATTERN,
      );
      if (reelMatch) {
        return reelMatch[1];
      }

      return null;
    },
    hostnames: ['instagram.com', 'www.instagram.com'],
    name: 'Instagram',
    platform: Platform.INSTAGRAM,
    readPostUrl: readInstagramPostUrl,
    selectors: {
      actionsContainer: 'section[class*="x78zum5"]',
      postContainer: 'article[role="presentation"]',
      postIdentifier: 'article',
      replyTextarea: 'textarea[placeholder*="comment"]',
      submitButton: 'button[type="submit"]',
      postAuthor: ['._aacl'],
      postText: ['article h1', '._a9zs', 'h1'],
    },
  },

  linkedin: {
    constructPostUrl: (postId: string) =>
      window.location.pathname.match(LINKEDIN_POST_PATH)?.[1] === postId
        ? `https://www.linkedin.com${window.location.pathname}`
        : SocialUrlHelper.buildLinkedInUrl(postId),
    extractPostId: (element) => {
      // LinkedIn post IDs are in the data-urn attribute
      if (element) {
        const post = element.closest('[data-urn*="activity"]');
        if (post) {
          const urn = post.getAttribute('data-urn');
          if (urn) {
            const match = urn.match(LINKEDIN_ACTIVITY_ID_PATTERN);
            if (match) {
              return match[1];
            }
          }
        }
      }

      // Try URL
      const match = window.location.pathname.match(LINKEDIN_POST_PATH);
      if (match) {
        return match[1];
      }

      return null;
    },
    hostnames: ['linkedin.com', 'www.linkedin.com'],
    name: 'LinkedIn',
    platform: Platform.LINKEDIN,
    readPostUrl: readLinkedInPostUrl,
    // LinkedIn's feed has no stable class names or post ids in its markup.
    // Its comment box always shows an icon row (emoji, GIF, photo) while its
    // Comment button only appears once something is typed, so the group joins
    // the icon row, found by its photo button (the share box: its Media button).
    readPostAuthor: (root) =>
      root
        .querySelector(`button[aria-label^="${LINKEDIN_POST_MENU_LABEL}"]`)
        ?.getAttribute('aria-label')
        ?.slice(LINKEDIN_POST_MENU_LABEL.length)
        .trim() ?? '',
    scopeToComposer: true,
    selectors: {
      actionsContainer:
        'div.social-actions-button, div[class*="feed-shared-social-action-bar"]',
      postContainer:
        'div[data-urn*="activity"], article[data-urn*="activity"], [role="listitem"][componentkey^="update-card"]',
      postIdentifier: 'div[data-urn*="activity"]',
      replyTextarea: 'div[contenteditable="true"][role="textbox"]',
      submitButton: LINKEDIN_PHOTO_BUTTON,
      toolbar:
        'div:has(> button[aria-label="Share photo"]), div:has(> button[aria-label="Media"])',
      postAuthor: [
        '.feed-shared-actor__name',
        '.update-components-actor__name',
      ],
      postText: [
        '[data-testid="expandable-text-box"]',
        '.feed-shared-update-v2__description',
        '.feed-shared-text',
        '.update-components-text',
        '[data-ad-preview="message"]',
      ],
    },
    mediaReply: {
      fileInput:
        'input[type="file"][accept*="image"], .comments-comment-box input[type="file"]',
      image: true,
      mediaButton:
        'button[aria-label*="image"], button[aria-label*="photo"], .comments-comment-box__media-button, [data-control-name="comment_image"]',
      openDelayMs: 500,
      video: false,
    },
  },

  reddit: {
    constructPostUrl: (postId: string) =>
      `https://reddit.com/comments/${postId}`,
    extractPostId: (element) => {
      // Reddit post IDs are in the URL
      const match = window.location.pathname.match(REDDIT_COMMENTS_ID_PATTERN);
      if (match) {
        return match[1];
      }

      // Try to get from element
      if (element) {
        const post =
          element.closest('shreddit-post') ||
          element.closest('[data-testid="post-container"]');
        if (post) {
          const postId =
            post.getAttribute('id') || post.getAttribute('data-post-id');
          if (postId) {
            return postId;
          }
        }
      }

      return null;
    },
    hostnames: ['reddit.com', 'www.reddit.com', 'old.reddit.com'],
    name: 'Reddit',
    platform: Platform.REDDIT,
    readPostUrl: readRedditPostUrl,
    selectors: {
      actionsContainer:
        'div[slot="comment-actions"], div[data-testid="post-container"] button',
      postContainer: 'shreddit-post, div[data-testid="post-container"]',
      postIdentifier: 'shreddit-post, div.thing',
      replyActivator: 'comment-composer-host faceplate-textarea-input',
      replyTextarea: 'div[contenteditable="true"], textarea[name="comment"]',
      submitButton: 'button[type="submit"]',
      postAuthor: [
        'shreddit-post [slot="authorName"]',
        'a[data-testid="post_author_link"]',
        '.author a',
        '.author',
        'a[href*="/user/"]',
      ],
      postText: [
        '[data-testid="post-content"]',
        'shreddit-post [slot="text-body"]',
        'div[data-click-id="text"]',
        '.md-container .md',
        '.expando .usertext-body',
      ],
    },
    mediaReply: {
      fileInput:
        'input[type="file"][accept*="image"], input[type="file"][accept*="video"]',
      image: true,
      mediaButton:
        'button[aria-label*="image"], button[aria-label*="Image"], [data-testid="image-upload-button"], button[aria-label*="Add an image"]',
      openDelayMs: 500,
      video: false,
    },
  },

  tiktok: {
    constructPostUrl: (postId: string) => {
      if (
        window.location.pathname.endsWith(`/photo/${postId}`) ||
        window.location.pathname.endsWith(`/photo/${postId}/`)
      )
        return `https://www.tiktok.com${window.location.pathname}`;
      // Extract username from current URL if available
      const usernameMatch = window.location.pathname.match(
        TIKTOK_VIDEO_AUTHOR_PATTERN,
      );
      if (usernameMatch) {
        return SocialUrlHelper.buildTikTokUrl(postId, usernameMatch[1]);
      }
      return SocialUrlHelper.buildTikTokUrl(postId);
    },
    extractPostId: () =>
      window.location.pathname.match(TIKTOK_POST_ID_PATTERN)?.[1] ?? null,
    hostnames: ['tiktok.com', 'www.tiktok.com'],
    name: 'TikTok',
    platform: Platform.TIKTOK,
    selectors: {
      actionsContainer: 'div[data-e2e="comment-actions"]',
      postAuthor: [
        '[data-e2e="browse-username"]',
        '[data-e2e="video-author-uniqueid"]',
      ],
      postText: ['[data-e2e="browse-video-desc"]', '[data-e2e="video-desc"]'],
      postContainer: 'div[data-e2e="comment-item"]',
      postIdentifier: 'div[data-e2e="comment-item"]',
      replyTextarea: 'div[contenteditable="true"]',
      submitButton: 'div[data-e2e="comment-post"]',
    },
  },
  threads: {
    constructPostUrl: (postId: string) => `https://www.threads.com/t/${postId}`,
    extractPostId: () =>
      window.location.pathname.match(THREADS_POST_ID_PATTERN)?.[1] ?? null,
    hostnames: [
      'threads.com',
      'www.threads.com',
      'threads.net',
      'www.threads.net',
    ],
    mediaReply: {
      fileInput: 'input[type="file"][accept*="image"], input[type="file"]',
      image: true,
      openDelayMs: 500,
      video: true,
    },
    name: 'Threads',
    platform: Platform.THREADS,
    readPostUrl: readThreadsPostUrl,
    selectors: {
      actionsContainer: '[role="group"]',
      postAuthor: ['a[href^="/@"]'],
      postText: ['span[dir="auto"]:not(a *, button *)'],
      postContainer: 'div[data-pressable-container="true"]',
      postIdentifier: 'div[data-pressable-container="true"]',
      replyTextarea: 'div[contenteditable="true"][role="textbox"]',
    },
    submitButtonLabels: ['post', 'reply'],
  },
  twitter: {
    constructPostUrl: (postId: string) => {
      // Extract username from current URL if available
      const currentUrl = parseTwitterPostUrl(window.location.href);
      if (currentUrl?.username) {
        return SocialUrlHelper.buildTwitterUrl(postId, currentUrl.username);
      }
      // Fallback: build without username (less ideal but works)
      return `https://x.com/i/status/${postId}`;
    },
    extractPostId: (element) => {
      // Try to parse from URL using shared helper
      const urlData = parseTwitterPostUrl(window.location.href);
      if (urlData?.tweetId) {
        return urlData.tweetId;
      }

      // Fallback: extract from element
      if (element) {
        const article = element.closest('article');
        if (!article) {
          return null;
        }
        const statusLink = article.querySelector('a[href*="/status/"]');
        if (statusLink) {
          const href = statusLink.getAttribute('href');
          if (href) {
            const parsed = parseTwitterPostUrl(href);
            if (parsed?.tweetId) {
              return parsed.tweetId;
            }
          }
        }
      }

      return null;
    },
    hostnames: ['twitter.com', 'x.com'],
    name: 'Twitter/X',
    platform: Platform.TWITTER,
    readPostUrl: readXPostUrl,
    scopeToComposer: true,
    selectors: {
      actionsContainer: '[role="group"]',
      postContainer: 'article[data-testid="tweet"]',
      postIdentifier: 'article',
      replyTextarea: '[data-testid="tweetTextarea_0"]',
      toolbar: '[data-testid="toolBar"]',
      // Inline reply and home composer, and the compose modal's Post button.
      submitButton:
        '[data-testid="tweetButtonInline"], [data-testid="tweetButton"]',
      postAuthor: ['[data-testid="User-Name"] a', '[data-testid="User-Name"]'],
      postText: ['[data-testid="tweetText"]'],
    },
    mediaReply: {
      fileInput:
        '[data-testid="fileInput"], input[type="file"][accept*="image"][accept*="video"], input[type="file"][accept*="image"], input[type="file"][multiple][accept]',
      image: true,
      mediaButton: '[aria-label*="Add photos"], [aria-label*="Add media"]',
      openDelayMs: 300,
      video: true,
    },
  },

  youtube: {
    constructPostUrl: (postId: string) =>
      SocialUrlHelper.buildYoutubeUrl(postId),
    extractPostId: (element) => {
      // For YouTube comments, use the comment ID from the DOM
      if (element) {
        const commentThread = element.closest('ytd-comment-thread-renderer');
        if (commentThread) {
          const commentId = commentThread.getAttribute('id');
          if (commentId) {
            return commentId;
          }
        }
      }
      // For videos, use video ID from URL
      const urlParams = new URLSearchParams(window.location.search);
      return urlParams.get('v');
    },
    hostnames: ['youtube.com', 'www.youtube.com'],
    name: 'YouTube',
    platform: Platform.YOUTUBE,
    selectors: {
      actionsContainer: '#toolbar',
      postContainer: 'ytd-comment-thread-renderer',
      postIdentifier: 'ytd-comment-thread-renderer, ytd-comment-renderer',
      replyActivator: '#simplebox-placeholder',
      replyTextarea: '#contenteditable-root',
      submitButton: '#submit-button button',
    },
  },
};

const hostnamePatternCache = new Map<string, RegExp>();

function getHostnamePattern(hostname: string): RegExp {
  const cached = hostnamePatternCache.get(hostname);
  if (cached) {
    return cached;
  }

  const pattern = new RegExp(hostname.replaceAll('.', '\\.'));
  hostnamePatternCache.set(hostname, pattern);
  return pattern;
}

// Get current platform based on hostname and URL patterns
export function getCurrentPlatform(): PlatformConfig | null {
  const hostname = window.location.hostname;
  const url = window.location.href;
  const pathname = window.location.pathname;

  for (const [_key, platform] of Object.entries(platforms)) {
    // Check hostname match
    const hostnameMatches = platform.hostnames.some((h) =>
      getHostnamePattern(h).test(hostname),
    );

    // Check URL pattern match (if patterns are defined)
    const urlMatches = platform.urlPatterns
      ? platform.urlPatterns.some(
          (pattern) => pattern.test(url) || pattern.test(pathname),
        )
      : true; // If no patterns defined, match any URL on the hostname

    // Platform matches if hostname matches AND (no urlPatterns OR urlPatterns match)
    if (hostnameMatches && urlMatches) {
      return platform;
    }
  }
  return null;
}

// The platform a page URL belongs to, or null for a site Genfeed does not read
export function getPlatformForUrl(url: string): Platform | null {
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return null;
  }
  const match = Object.values(platforms).find((platform) =>
    platform.hostnames.some(
      (host) => hostname === host || hostname.endsWith(`.${host}`),
    ),
  );
  return match?.platform ?? null;
}

// Get platform name for API calls
export function getPlatformName(): string {
  const platform = getCurrentPlatform();
  if (!platform) {
    return 'unknown';
  }

  // Return the enum value directly (already lowercase and API-friendly)
  return platform.platform;
}

// Export Platform enum for use in other files
export { Platform };
