import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  buildSystemEmailHtml,
  buildSystemEmailParagraph,
  escapeSystemEmailHtml,
  sanitizeSystemEmailUrl,
  systemEmailTitleFontSize,
} from './system-email.helper';

describe('system email helpers', () => {
  it('shrinks a long title so it stays on one line instead of dropping its last word', () => {
    // 49 characters wrapped at 24px in the ready-to-publish email.
    const title = 'Your Genfeed (Review) content is ready to publish';

    expect(systemEmailTitleFontSize(title)).toBe(19);
    expect(buildSystemEmailHtml({ bodyHtml: '', title })).toContain(
      'font-size:19px;font-weight:600',
    );
  });

  it('keeps a short title at 24px and never goes below 18px', () => {
    expect(systemEmailTitleFontSize('Secure Genfeed link')).toBe(24);
    expect(systemEmailTitleFontSize('x'.repeat(200))).toBe(18);
  });

  it('escapes html-sensitive characters', () => {
    expect(escapeSystemEmailHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });

  it('renders a branded system email shell', () => {
    const html = buildSystemEmailHtml({
      action: {
        label: 'Open',
        url: 'https://app.genfeed.ai/settings',
      },
      bodyHtml: buildSystemEmailParagraph('Use this secure link once.'),
      footerNote: 'Ignore this email if you did not request it.',
      title: 'Secure Genfeed link',
    });

    // Byte-for-byte secure-link email before the event layout split.
    expect(createHash('sha256').update(html).digest('hex')).toBe(
      'c1c46a1647011b1d98fc41ef1d56c607715461b40de797c9c7d868f08990b131',
    );
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('Genfeed.ai');
    expect(html).toContain('Secure Genfeed link');
    expect(html).toContain('https://app.genfeed.ai/settings');
    expect(html).toContain('Ignore this email if you did not request it.');
  });

  it('keeps the card corners rounded: the table around it must not collapse borders', () => {
    const html = buildSystemEmailHtml({
      bodyHtml: buildSystemEmailParagraph('Body.'),
      title: 'Rounded card',
    });
    const outerTable = html.match(
      /<table[^>]*style="([^"]*max-width:560px[^"]*)"/,
    );

    expect(outerTable?.[1]).toContain('border-collapse:separate');
    expect(html).toContain('border-radius:8px');
  });

  it('heads the card with the raster brand mark, never an SVG', () => {
    const html = buildSystemEmailHtml({
      bodyHtml: buildSystemEmailParagraph('Body'),
      title: 'Title',
    });

    expect(html).toContain(
      'src="https://cdn.genfeed.ai/assets/branding/logo.jpg"',
    );
    expect(html).not.toContain('.svg');
  });

  it('renders the unsubscribe link in the footer, after the action', () => {
    const html = buildSystemEmailHtml({
      action: {
        label: 'Start onboarding',
        url: 'https://app.genfeed.ai/onboarding',
      },
      bodyHtml: buildSystemEmailParagraph('Welcome.'),
      title: 'Welcome',
      unsubscribeUrl:
        'https://api.genfeed.ai/lifecycle-emails/unsubscribe?token=t',
    });

    const actionIndex = html.indexOf('Start onboarding');
    const unsubscribeIndex = html.indexOf(
      'href="https://api.genfeed.ai/lifecycle-emails/unsubscribe?token=t"',
    );
    expect(unsubscribeIndex).toBeGreaterThan(actionIndex);
    expect(html.slice(unsubscribeIndex)).toContain('>Unsubscribe</a>');
  });

  it('renders the fallback link in the footer as a quiet link, never in the body', () => {
    const url = 'https://app.genfeed.ai/auth/verify?token=abc&next=%2F';
    const html = buildSystemEmailHtml({
      action: { label: 'Sign in', url },
      bodyHtml: buildSystemEmailParagraph('Sign in below.'),
      fallbackUrl: url,
      title: 'Sign in',
    });

    const footer = html.slice(html.indexOf('Sent by'));
    expect(footer).toContain(
      'href="https://app.genfeed.ai/auth/verify?token=abc&amp;next=%2F"',
    );
    expect(footer).toContain('>Button not working?</a>');
    expect(html).not.toContain('copy and paste');
    expect(html).not.toContain('word-break:break-all');
  });

  it('drops a fallback link with an untrusted scheme', () => {
    const html = buildSystemEmailHtml({
      bodyHtml: buildSystemEmailParagraph('Sign in below.'),
      fallbackUrl: 'javascript:alert(1)',
      title: 'Sign in',
    });

    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('Button not working?');
  });

  it('drops an unsubscribe link with an untrusted scheme', () => {
    const html = buildSystemEmailHtml({
      bodyHtml: buildSystemEmailParagraph('Welcome.'),
      title: 'Welcome',
      unsubscribeUrl: 'javascript:alert(1)',
    });

    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('Unsubscribe');
  });
});

describe('sanitizeSystemEmailUrl', () => {
  it('keeps http, https and mailto targets verbatim', () => {
    expect(sanitizeSystemEmailUrl('https://app.genfeed.ai/settings')).toBe(
      'https://app.genfeed.ai/settings',
    );
    expect(sanitizeSystemEmailUrl('http://localhost:3010/verify')).toBe(
      'http://localhost:3010/verify',
    );
    expect(sanitizeSystemEmailUrl('mailto:support@genfeed.ai')).toBe(
      'mailto:support@genfeed.ai',
    );
  });

  it('trims surrounding whitespace before parsing', () => {
    expect(sanitizeSystemEmailUrl('  https://app.genfeed.ai  ')).toBe(
      'https://app.genfeed.ai',
    );
  });

  it('rejects script-bearing schemes', () => {
    expect(sanitizeSystemEmailUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeSystemEmailUrl('JavaScript:alert(1)')).toBeNull();
    expect(
      sanitizeSystemEmailUrl('data:text/html;base64,PHNjcmlwdD4='),
    ).toBeNull();
    expect(sanitizeSystemEmailUrl('vbscript:msgbox(1)')).toBeNull();
    expect(sanitizeSystemEmailUrl('file:///etc/passwd')).toBeNull();
  });

  it('rejects relative and empty targets', () => {
    expect(sanitizeSystemEmailUrl('/settings')).toBeNull();
    expect(sanitizeSystemEmailUrl('app.genfeed.ai')).toBeNull();
    expect(sanitizeSystemEmailUrl('   ')).toBeNull();
    expect(sanitizeSystemEmailUrl('')).toBeNull();
  });
});

describe('buildSystemEmailHtml link safety', () => {
  it('drops the action button when the target scheme is untrusted', () => {
    const html = buildSystemEmailHtml({
      action: {
        label: 'Review post',
        url: 'javascript:alert(document.cookie)',
      },
      bodyHtml: buildSystemEmailParagraph('A post is waiting for review.'),
      title: 'Review required',
    });

    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('Review post');
    expect(html).toContain('A post is waiting for review.');
  });

  it('renders the action button for a trusted target', () => {
    const html = buildSystemEmailHtml({
      action: { label: 'Review post', url: 'https://app.genfeed.ai/review/1' },
      bodyHtml: buildSystemEmailParagraph('A post is waiting for review.'),
      title: 'Review required',
    });

    expect(html).toContain('href="https://app.genfeed.ai/review/1"');
    expect(html).toContain('Review post');
  });

  it('renders a secondary button beside the action', () => {
    const html = buildSystemEmailHtml({
      action: { label: 'Choose a plan', url: 'https://app.genfeed.ai/plans' },
      bodyHtml: buildSystemEmailParagraph('Body.'),
      secondaryAction: {
        label: 'Buy credits',
        url: 'https://app.genfeed.ai/credits',
      },
      title: 'Notice',
    });

    expect(html).toContain('href="https://app.genfeed.ai/credits"');
    expect(html.indexOf('Choose a plan')).toBeLessThan(
      html.indexOf('Buy credits'),
    );
  });

  it('drops an untrusted secondary target but keeps the action', () => {
    const html = buildSystemEmailHtml({
      action: { label: 'Choose a plan', url: 'https://app.genfeed.ai/plans' },
      bodyHtml: buildSystemEmailParagraph('Body.'),
      secondaryAction: { label: 'Buy credits', url: 'javascript:alert(1)' },
      title: 'Notice',
    });

    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('Buy credits');
    expect(html).toContain('Choose a plan');
  });

  it('renders no buttons when only a secondary action is given', () => {
    const html = buildSystemEmailHtml({
      bodyHtml: buildSystemEmailParagraph('Body.'),
      secondaryAction: {
        label: 'Buy credits',
        url: 'https://app.genfeed.ai/credits',
      },
      title: 'Notice',
    });

    expect(html).not.toContain('Buy credits');
  });

  it('falls back to the default app url when appUrl is untrusted', () => {
    const html = buildSystemEmailHtml({
      appUrl: 'javascript:alert(1)',
      bodyHtml: buildSystemEmailParagraph('Body.'),
      title: 'Notice',
    });

    expect(html).not.toContain('javascript:');
    expect(html).toContain('href="https://app.genfeed.ai"');
  });

  it('still renders an unlinked brand mark when appUrl is explicitly empty', () => {
    const html = buildSystemEmailHtml({
      appUrl: '',
      bodyHtml: buildSystemEmailParagraph('Body.'),
      title: 'Notice',
    });

    expect(html).not.toContain('Open Genfeed</a>');
    expect(html).toContain('Genfeed.ai</span>');
  });
});
