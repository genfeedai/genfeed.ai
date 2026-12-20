import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLATFORM_FEATURE_SETTINGS,
  FEATURED_WORKFLOW_LIMIT,
  parseFeaturedWorkflowIds,
  parseModerationThresholdOverrides,
  parsePlatformFeatureSettings,
} from './platform-feature-settings.constant';

describe('parsePlatformFeatureSettings', () => {
  it('resolves an empty row to the retired env defaults', () => {
    expect(parsePlatformFeatureSettings({})).toEqual(
      DEFAULT_PLATFORM_FEATURE_SETTINGS,
    );
  });

  it('keeps valid stored values', () => {
    const settings = parsePlatformFeatureSettings({
      flags: { studio: false },
      isEmailVerificationRequired: true,
      isMediaPerceptionEnabled: false,
      isSignupInviteOnly: true,
      mediaPerceptionFrameCount: 12,
      mediaPerceptionVisionModel: ' google/gemini ',
      moderationMode: 'live',
      moderationProvider: 'openai',
      replyBotIntentMinConfidence: 0,
      systemEventsEnabledAt: new Date('2026-09-20T10:00:00.000Z'),
    });

    expect(settings).toMatchObject({
      flags: { agent: true, studio: false },
      isEmailVerificationRequired: true,
      isMediaPerceptionEnabled: false,
      isSignupInviteOnly: true,
      mediaPerceptionFrameCount: 12,
      mediaPerceptionVisionModel: 'google/gemini',
      moderationMode: 'live',
      moderationProvider: 'openai',
      replyBotIntentMinConfidence: 0,
      systemEventsEnabledAt: '2026-09-20T10:00:00.000Z',
    });
  });

  it('keeps signup open unless the operator closes it', () => {
    expect(parsePlatformFeatureSettings({}).isSignupInviteOnly).toBe(false);
    expect(
      parsePlatformFeatureSettings({ isSignupInviteOnly: 'true' })
        .isSignupInviteOnly,
    ).toBe(false);
    expect(
      parsePlatformFeatureSettings({ isSignupInviteOnly: true })
        .isSignupInviteOnly,
    ).toBe(true);
  });

  it('never resolves live on a shadow-capped decision point', () => {
    const settings = parsePlatformFeatureSettings({
      patternAnalyzerDecisionMode: 'live',
      taskRoutingDecisionMode: 'live',
      untrustedContentDecisionMode: 'live',
    });

    expect(settings.patternAnalyzerDecisionMode).toBe('shadow');
    expect(settings.taskRoutingDecisionMode).toBe('shadow');
    expect(settings.untrustedContentDecisionMode).toBe('off');
  });

  it('fails closed on out-of-range or unknown values', () => {
    const settings = parsePlatformFeatureSettings({
      isAgentContextCompressionEnabled: 'false',
      mediaGateVisionMode: 'LIVE',
      mediaPerceptionFrameCount: 2.5,
      mediaPerceptionLookbackHours: 721,
      mediaPerceptionVisionModel: '   ',
      moderationProvider: 'acme',
      systemEventsEnabledAt: 'not-a-date',
      untrustedContentMinConfidence: 1.2,
    });

    expect(settings).toMatchObject({
      isAgentContextCompressionEnabled: true,
      mediaGateVisionMode: 'off',
      mediaPerceptionFrameCount: 6,
      mediaPerceptionLookbackHours: 24,
      mediaPerceptionVisionModel: null,
      moderationProvider: 'none',
      systemEventsEnabledAt: null,
      untrustedContentMinConfidence: 0.95,
    });
  });
});

describe('brand vision model selections (#6727)', () => {
  it('defaults to the registered catalog rows while the analysis stays off', () => {
    expect(DEFAULT_PLATFORM_FEATURE_SETTINGS).toMatchObject({
      brandVisionDetectModelKey: 'adirik/owlvit-base-patch32',
      brandVisionOcrModelKey: 'lucataco/florence-2-large',
      isBrandVisualAnalysisEnabled: false,
    });
    expect(parsePlatformFeatureSettings({})).toMatchObject({
      brandVisionDetectModelKey: 'adirik/owlvit-base-patch32',
      brandVisionOcrModelKey: 'lucataco/florence-2-large',
    });
  });

  it('keeps a stored key, trimmed', () => {
    expect(
      parsePlatformFeatureSettings({
        brandVisionDetectModelKey: ' acme/owl ',
        brandVisionOcrModelKey: 'acme/florence',
      }),
    ).toMatchObject({
      brandVisionDetectModelKey: 'acme/owl',
      brandVisionOcrModelKey: 'acme/florence',
    });
  });

  it('treats an explicit null, blank or non-text value as no model, never the default', () => {
    expect(
      parsePlatformFeatureSettings({
        brandVisionDetectModelKey: 7,
        brandVisionOcrModelKey: null,
      }),
    ).toMatchObject({
      brandVisionDetectModelKey: null,
      brandVisionOcrModelKey: null,
    });
    expect(
      parsePlatformFeatureSettings({ brandVisionOcrModelKey: '   ' })
        .brandVisionOcrModelKey,
    ).toBeNull();
  });
});

describe('parseFeaturedWorkflowIds', () => {
  it('defaults to no pins, so Featured stays hidden until an admin pins one', () => {
    expect(DEFAULT_PLATFORM_FEATURE_SETTINGS.featuredWorkflowIds).toEqual([]);
    expect(parsePlatformFeatureSettings({}).featuredWorkflowIds).toEqual([]);
  });

  it('keeps pin order and trims each id', () => {
    expect(
      parsePlatformFeatureSettings({
        featuredWorkflowIds: [' wf-b ', 'wf-a', 'wf-c'],
      }).featuredWorkflowIds,
    ).toEqual(['wf-b', 'wf-a', 'wf-c']);
  });

  it('fails closed on a malformed column: non-arrays, blanks, non-strings and duplicates are dropped', () => {
    expect(parseFeaturedWorkflowIds('wf-a')).toEqual([]);
    expect(parseFeaturedWorkflowIds(null)).toEqual([]);
    expect(
      parseFeaturedWorkflowIds(['wf-a', '', '   ', 7, null, 'wf-a', 'wf-b']),
    ).toEqual(['wf-a', 'wf-b']);
  });

  it(`caps the row at ${FEATURED_WORKFLOW_LIMIT} pins`, () => {
    const ids = Array.from(
      { length: FEATURED_WORKFLOW_LIMIT + 3 },
      (_, index) => `wf-${index}`,
    );

    expect(parseFeaturedWorkflowIds(ids)).toEqual(
      ids.slice(0, FEATURED_WORKFLOW_LIMIT),
    );
  });
});

describe('parseModerationThresholdOverrides', () => {
  it('keeps known categories in range and drops everything else', () => {
    expect(
      parseModerationThresholdOverrides({
        nudity: 0.3,
        sexual: 0.5,
        spam: 2,
        violence: 0,
      }),
    ).toEqual({ sexual: 0.5, violence: 0 });
  });

  it('treats non-objects as no overrides', () => {
    expect(parseModerationThresholdOverrides('sexual=0.5')).toEqual({});
    expect(parseModerationThresholdOverrides([0.5])).toEqual({});
    expect(parseModerationThresholdOverrides(null)).toEqual({});
  });
});

describe('the X account that receives mentions', () => {
  it('is unset until an operator picks one', () => {
    expect(DEFAULT_PLATFORM_FEATURE_SETTINGS.xMentionCredentialId).toBeNull();
    expect(parsePlatformFeatureSettings({}).xMentionCredentialId).toBeNull();
    expect(
      parsePlatformFeatureSettings({ xMentionCredentialId: 7 })
        .xMentionCredentialId,
    ).toBeNull();
  });

  it('keeps the stored account', () => {
    expect(
      parsePlatformFeatureSettings({ xMentionCredentialId: 'credential-x' })
        .xMentionCredentialId,
    ).toBe('credential-x');
  });
});
