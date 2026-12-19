import { CredentialPlatform, TargetExecutionState } from '../../src';
import {
  buildPostFollowUpApprovalPayload,
  decidePostFollowUpTime,
  evaluatePostFollowUpSource,
  PostFollowUpAction,
  PostFollowUpMissedTimePolicy,
  PostFollowUpSupport,
  resolvePostFollowUpDueAt,
  resolvePostFollowUpSupport,
  validatePostFollowUpPlan,
} from '../../src/api-types/contracts/post-follow-up.contract';

const X = CredentialPlatform.TWITTER;
const LINKEDIN = CredentialPlatform.LINKEDIN;
const INSTAGRAM = CredentialPlatform.INSTAGRAM;

describe('post follow-up support', () => {
  it('sends an X repost through the API', () => {
    expect(
      resolvePostFollowUpSupport({
        action: PostFollowUpAction.REPOST,
        destinationPlatform: X,
        sourcePlatform: X,
      }),
    ).toMatchObject({
      delivery: 'api',
      support: PostFollowUpSupport.SUPPORTED,
    });
  });

  it('never shows an X quote as eligible because the source is the account’s own post', () => {
    const result = resolvePostFollowUpSupport({
      action: PostFollowUpAction.QUOTE,
      destinationPlatform: X,
      sourcePlatform: X,
      xQuoteEntitlement: null,
    });
    expect(result.support).toBe(PostFollowUpSupport.UNVERIFIED);
    expect(result.delivery).toBe('api_attempt');
  });

  it('posts an X quote by hand once X has refused one', () => {
    expect(
      resolvePostFollowUpSupport({
        action: PostFollowUpAction.QUOTE,
        destinationPlatform: X,
        sourcePlatform: X,
        xQuoteEntitlement: false,
      }),
    ).toMatchObject({
      delivery: 'manual',
      support: PostFollowUpSupport.UNSUPPORTED,
    });
  });

  it('trusts an X quote only after an API quote published', () => {
    expect(
      resolvePostFollowUpSupport({
        action: PostFollowUpAction.QUOTE,
        destinationPlatform: X,
        sourcePlatform: X,
        xQuoteEntitlement: true,
      }).support,
    ).toBe(PostFollowUpSupport.SUPPORTED);
  });

  it('reshares on LinkedIn and nowhere else', () => {
    expect(
      resolvePostFollowUpSupport({
        action: PostFollowUpAction.RESHARE,
        destinationPlatform: LINKEDIN,
        sourcePlatform: LINKEDIN,
      }).support,
    ).toBe(PostFollowUpSupport.SUPPORTED);
    expect(
      resolvePostFollowUpSupport({
        action: PostFollowUpAction.RESHARE,
        destinationPlatform: X,
        sourcePlatform: X,
      }).delivery,
    ).toBe('manual');
  });

  it('promotes only a single-media Instagram source to a Story', () => {
    const base = {
      action: PostFollowUpAction.STORY_PROMOTION,
      destinationPlatform: INSTAGRAM,
      sourcePlatform: INSTAGRAM,
    };
    expect(
      resolvePostFollowUpSupport({ ...base, sourceMediaCount: 1 }).support,
    ).toBe(PostFollowUpSupport.SUPPORTED);
    expect(
      resolvePostFollowUpSupport({ ...base, sourceMediaCount: 4 }).delivery,
    ).toBe('manual');
  });

  it('does not cross networks', () => {
    expect(
      resolvePostFollowUpSupport({
        action: PostFollowUpAction.QUOTE,
        destinationPlatform: LINKEDIN,
        sourcePlatform: X,
      }).delivery,
    ).toBe('manual');
  });
});

describe('post follow-up plan validation', () => {
  const timing = { delayMinutes: 60 };

  it('refuses commentary on a repost and a Story', () => {
    expect(
      validatePostFollowUpPlan({
        action: PostFollowUpAction.REPOST,
        commentary: 'nice',
        timing,
      }),
    ).toMatch(/no commentary/);
    expect(
      validatePostFollowUpPlan({
        action: PostFollowUpAction.STORY_PROMOTION,
        commentary: 'nice',
        timing,
      }),
    ).toMatch(/caption/);
  });

  it('requires commentary on a quote and a reshare', () => {
    expect(
      validatePostFollowUpPlan({
        action: PostFollowUpAction.QUOTE,
        commentary: '  ',
        timing,
      }),
    ).toMatch(/commentary/);
  });

  it('requires a time or a delay', () => {
    expect(
      validatePostFollowUpPlan({
        action: PostFollowUpAction.REPOST,
        timing: {},
      }),
    ).toMatch(/time or a delay/);
  });

  it('requires a window when late delivery is allowed', () => {
    expect(
      validatePostFollowUpPlan({
        action: PostFollowUpAction.REPOST,
        missedTimePolicy: PostFollowUpMissedTimePolicy.PUBLISH_LATE,
        timing,
      }),
    ).toMatch(/how late/);
  });

  it('accepts a sound plan', () => {
    expect(
      validatePostFollowUpPlan({
        action: PostFollowUpAction.QUOTE,
        commentary: 'More on this',
        timing,
      }),
    ).toBeUndefined();
  });
});

describe('post follow-up timing', () => {
  const live = new Date('2026-12-12T10:00:00Z');

  it('counts a delay from when the source went live', () => {
    expect(resolvePostFollowUpDueAt({ delayMinutes: 90 }, live)).toEqual(
      new Date('2026-12-12T11:30:00Z'),
    );
  });

  it('has no due time while a delay waits for the source', () => {
    expect(resolvePostFollowUpDueAt({ delayMinutes: 90 }, null)).toBeNull();
  });

  it('prefers the reviewed time', () => {
    const at = new Date('2026-12-12T18:00:00Z');
    expect(
      resolvePostFollowUpDueAt({ delayMinutes: 5, scheduledAt: at }, live),
    ).toBe(at);
  });

  const dueAt = new Date('2026-12-12T12:00:00Z');
  const minutesAfter = (m: number) => new Date(dueAt.getTime() + m * 60_000);

  it('waits before the time and delivers on it', () => {
    const policy = PostFollowUpMissedTimePolicy.HOLD;
    expect(
      decidePostFollowUpTime({
        dueAt,
        missedTimePolicy: policy,
        now: minutesAfter(-1),
      }),
    ).toEqual({ kind: 'wait' });
    expect(
      decidePostFollowUpTime({
        dueAt,
        missedTimePolicy: policy,
        now: minutesAfter(2),
      }),
    ).toEqual({ isLate: false, kind: 'deliver' });
  });

  it('holds a late follow-up unless a late window was reviewed', () => {
    expect(
      decidePostFollowUpTime({
        dueAt,
        missedTimePolicy: PostFollowUpMissedTimePolicy.HOLD,
        now: minutesAfter(30),
      }).kind,
    ).toBe('hold');
  });

  it('delivers late inside the reviewed window and holds after it', () => {
    const base = {
      dueAt,
      missedTimePolicy: PostFollowUpMissedTimePolicy.PUBLISH_LATE,
      missedTimeWindowMinutes: 60,
    };
    expect(decidePostFollowUpTime({ ...base, now: minutesAfter(30) })).toEqual({
      isLate: true,
      kind: 'deliver',
    });
    expect(
      decidePostFollowUpTime({ ...base, now: minutesAfter(90) }).kind,
    ).toBe('hold');
  });

  it('skips when the plan says skip', () => {
    expect(
      decidePostFollowUpTime({
        dueAt,
        missedTimePolicy: PostFollowUpMissedTimePolicy.SKIP,
        now: minutesAfter(30),
      }).kind,
    ).toBe('skip');
  });
});

describe('post follow-up approval payload', () => {
  const base = {
    action: PostFollowUpAction.QUOTE,
    commentary: 'More on this',
    delayMinutes: 60,
    destinationCredentialId: 'cred-1',
    missedTimePolicy: PostFollowUpMissedTimePolicy.HOLD,
    missedTimeWindowMinutes: null,
    scheduledAt: null,
    sourcePostId: 'post-1',
  };

  it('changes when anything the person reviewed changes', () => {
    const original = buildPostFollowUpApprovalPayload(base);
    for (const change of [
      { sourcePostId: 'post-2' },
      { destinationCredentialId: 'cred-2' },
      { action: PostFollowUpAction.RESHARE },
      { commentary: 'Different words' },
      { delayMinutes: 120 },
      { scheduledAt: new Date('2026-12-12T18:00:00Z') },
      { missedTimePolicy: PostFollowUpMissedTimePolicy.SKIP },
    ]) {
      expect(buildPostFollowUpApprovalPayload({ ...base, ...change })).not.toBe(
        original,
      );
    }
  });

  it('ignores whitespace around the commentary', () => {
    expect(
      buildPostFollowUpApprovalPayload({
        ...base,
        commentary: ' More on this ',
      }),
    ).toBe(buildPostFollowUpApprovalPayload(base));
  });
});

describe('post follow-up source state', () => {
  const base = {
    externalId: null,
    isDeleted: false,
    publicationDate: null,
    publishedAt: null,
  };

  it('acts only on a published source that has a provider id', () => {
    const publishedAt = new Date('2026-12-12T10:00:00Z');
    expect(
      evaluatePostFollowUpSource({
        ...base,
        executionState: TargetExecutionState.PUBLISHED,
        externalId: '1850',
        publishedAt,
      }),
    ).toEqual({ kind: 'live', publishedAt });
  });

  it('waits while the provider still holds the source as a draft', () => {
    const delivered = {
      ...base,
      executionState: TargetExecutionState.PUBLISHED,
      externalId: '1850',
    };
    expect(evaluatePostFollowUpSource(delivered)).toEqual({ kind: 'pending' });
  });

  it('counts from the publication date when that is the only publish time', () => {
    const publicationDate = new Date('2026-12-12T10:00:00Z');
    expect(
      evaluatePostFollowUpSource({
        ...base,
        executionState: TargetExecutionState.PUBLISHED,
        externalId: '1850',
        publicationDate,
      }),
    ).toEqual({ kind: 'live', publishedAt: publicationDate });
  });

  it('holds a source that published without a provider id', () => {
    expect(
      evaluatePostFollowUpSource({
        ...base,
        executionState: TargetExecutionState.PUBLISHED,
      }).kind,
    ).toBe('dead');
  });

  it('holds a failed, cancelled or deleted source', () => {
    for (const executionState of [
      TargetExecutionState.FAILED,
      TargetExecutionState.CANCELLED,
      TargetExecutionState.SKIPPED,
    ]) {
      expect(evaluatePostFollowUpSource({ ...base, executionState }).kind).toBe(
        'dead',
      );
    }
    expect(
      evaluatePostFollowUpSource({
        ...base,
        executionState: TargetExecutionState.SCHEDULED,
        isDeleted: true,
      }).kind,
    ).toBe('dead');
  });

  it('waits while the source is still to publish', () => {
    for (const executionState of [
      TargetExecutionState.DRAFT,
      TargetExecutionState.SCHEDULED,
      TargetExecutionState.PAUSED,
      TargetExecutionState.PUBLISHING,
    ]) {
      expect(evaluatePostFollowUpSource({ ...base, executionState })).toEqual({
        kind: 'pending',
      });
    }
  });
});
