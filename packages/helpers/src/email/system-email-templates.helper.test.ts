import { describe, expect, it } from 'vitest';

import {
  buildAlertEmailBody,
  buildCollaborationEmailBody,
  buildContentRecapEmailBody,
  buildCreditAlertEmailBody,
  buildGenerationEmailBody,
  buildLifecycleVisualHtml,
  buildPublishingConnectionEmailBody,
  buildSkillsProReceiptEmailBody,
  buildSocialAccountAlertEmailBody,
  buildWorkflowStatusEmailBody,
} from './system-email-templates.helper';

const baseRecap = {
  creditsUsed: 1840,
  generated: 12,
  hasMissingConnection: false,
  items: [],
  period: 'week' as const,
  periodRange: '2026-10-26 to 2026-11-01 (UTC)',
  published: 5,
  ready: 7,
};

describe('content recap email', () => {
  it('shows created, published, ready and credits as counters', () => {
    const html = buildContentRecapEmailBody(baseRecap);

    expect(html).toContain('>12<');
    expect(html).toContain('>5<');
    expect(html).toContain('>7<');
    expect(html).toContain('>1,840<');
    expect(html).toContain('Ready to publish');
  });

  it.each([
    [67.206, '67.21'],
    [67.2, '67.2'],
    [1840, '1,840'],
    [0.004, '0'],
  ])(
    'shows %f credits used as %s, two decimals at most',
    (creditsUsed, shown) => {
      expect(
        buildContentRecapEmailBody({ ...baseRecap, creditsUsed }),
      ).toContain(`>${shown}<`);
    },
  );

  it('shows the ready count it is given, never a negative one', () => {
    expect(buildContentRecapEmailBody({ ...baseRecap, ready: 3 })).toMatch(
      />3<\/div><div[^>]*>Ready to publish</,
    );
    expect(buildContentRecapEmailBody({ ...baseRecap, ready: -1 })).toMatch(
      />0<\/div><div[^>]*>Ready to publish</,
    );
  });

  it('omits performance when nothing was measured', () => {
    expect(buildContentRecapEmailBody(baseRecap)).not.toContain(
      'Performance of published pieces',
    );
  });

  it('shows views and interactions, or Unavailable for a missing one', () => {
    const html = buildContentRecapEmailBody({
      ...baseRecap,
      interactions: null,
      views: 3920,
    });

    expect(html).toContain('>3,920<');
    expect(html).toContain('>Unavailable<');
  });

  it('warns when a brand has no publishing account', () => {
    expect(
      buildContentRecapEmailBody({ ...baseRecap, hasMissingConnection: true }),
    ).toContain('Some content has no publishing account yet');
  });

  it('previews what was created', () => {
    const html = buildContentRecapEmailBody({
      ...baseRecap,
      items: [
        {
          imageUrl: 'https://cdn.genfeed.ai/ingredients/images/abc',
          kind: 'image',
        },
      ],
      moreCount: 4,
    });

    expect(html).toContain('Created this week');
    expect(html).toContain('ingredients/images/abc');
    expect(html).toContain('+ 4 more in your library');
  });
});

describe('other system email bodies', () => {
  it('counts the pieces waiting for a destination', () => {
    const html = buildPublishingConnectionEmailBody({
      brandLabel: 'Trailhead Notebook',
      items: [{ kind: 'image' }],
      waitingCount: 1,
    });

    expect(html).toContain('piece waiting for a destination');
    expect(html).toContain('Trailhead Notebook');
  });

  it('shows the finished piece, or the failure', () => {
    expect(
      buildGenerationEmailBody({
        imageUrl: 'https://cdn.genfeed.ai/ingredients/images/abc',
        isFailed: false,
        kind: 'image',
      }),
    ).toContain('ingredients/images/abc');
    expect(
      buildGenerationEmailBody({ isFailed: true, kind: 'image' }),
    ).toContain('This generation could not finish');
  });

  it('shows the credit balance, never below zero', () => {
    expect(
      buildCreditAlertEmailBody({ isExhausted: true, spendable: -50 }),
    ).toContain('>0<');
    expect(
      buildCreditAlertEmailBody({ isExhausted: false, spendable: 1420 }),
    ).toContain('>1,420<');
  });

  it('adds the setup path to onboarding emails only', () => {
    expect(buildLifecycleVisualHtml('welcome-day-0')).toContain(
      'Connect a channel',
    );
    expect(buildLifecycleVisualHtml('win-back')).toBe('');
    expect(buildLifecycleVisualHtml('checkout-recovery')).toBe('');
  });

  it('escapes the workflow label and error', () => {
    const html = buildWorkflowStatusEmailBody({
      details: ['Failed: <script>x</script>'],
      isFailed: true,
      kind: 'workflow',
      label: '<Daily>',
    });

    expect(html).toContain('&lt;Daily&gt;');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('puts the install command in a code block with the receipt id', () => {
    const html = buildSkillsProReceiptEmailBody({
      command: 'npx @genfeedai/skills-pro install rcpt_1',
      receiptId: 'rcpt_1',
    });

    expect(html).toContain('npx @genfeedai/skills-pro install rcpt_1');
    expect(html).toContain('Receipt id');
  });

  it('lists the receipt id in its own row even when the command does not carry it', () => {
    const html = buildSkillsProReceiptEmailBody({
      command: 'npx @genfeedai/skills-pro install',
      receiptId: 'rcpt_unique_42',
    });

    expect(html).toContain('>Receipt id</td>');
    expect(html).toContain('>rcpt_unique_42</td>');
  });
});

describe('collaboration email', () => {
  it('names the action, the subject and who did it', () => {
    const html = buildCollaborationEmailBody({
      headline: 'Review requested',
      label: 'Spring teaser',
      summary: 'Riley asked you to review “Spring teaser”.',
      tone: 'warning',
    });

    expect(html).toContain('Review requested');
    expect(html).toContain('Spring teaser');
    expect(html).toContain('Riley asked you to review');
  });

  it('escapes what a teammate typed', () => {
    const html = buildCollaborationEmailBody({
      headline: 'You were mentioned',
      label: '<script>alert(1)</script>',
      summary: 'A & B',
      tone: 'neutral',
    });

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('A &amp; B');
  });
});

describe('alert email', () => {
  it('names what happened, the post or channel and why', () => {
    const html = buildAlertEmailBody({
      area: 'Publishing',
      headline: 'Post failed',
      label: 'Shipped the weekly batch',
      summary: 'It was not published to X: the account is disconnected.',
      tone: 'danger',
    });

    expect(html).toContain('Post failed');
    expect(html).toContain('Publishing');
    expect(html).toContain('Shipped the weekly batch');
    expect(html).toContain('the account is disconnected');
  });

  it('escapes what the post and the provider said', () => {
    const html = buildAlertEmailBody({
      area: 'Channels',
      headline: 'Channel disconnected',
      label: '<script>alert(1)</script>',
      summary: 'Refused: A & B',
      tone: 'warning',
    });

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Refused: A &amp; B');
  });
});

describe('social account alert email', () => {
  const account = {
    avatarUrl: null,
    handle: '@genfeedai',
    name: 'GenfeedAI',
    platform: 'beehiiv',
    platformLabel: 'beehiiv',
  };

  it('draws the initial and names the network when neither picture exists', () => {
    const html = buildSocialAccountAlertEmailBody({
      account,
      summary: 'beehiiv ended the connection.',
    });

    expect(html).not.toContain('<img');
    expect(html).toContain('>G</td>');
    expect(html).toContain('beehiiv &middot; @genfeedai');
  });

  it('does not repeat a handle that is already the name', () => {
    const html = buildSocialAccountAlertEmailBody({
      account: { ...account, name: '@genfeedai' },
      summary: 'Disconnected.',
    });

    expect(html.match(/@genfeedai/g)).toHaveLength(1);
  });

  it('escapes the account and drops a picture that is not http(s)', () => {
    const html = buildSocialAccountAlertEmailBody({
      account: {
        ...account,
        avatarUrl: 'javascript:alert(1)',
        name: '<script>x</script>',
      },
      postText: '<b>post</b>',
      summary: 'A & B',
    });

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<b>');
    expect(html).toContain('A &amp; B');
  });
});
