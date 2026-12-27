import { createPublishFailedActivity } from '@api/services/activity-recording/publish-failed-activity.util';
import { ActivityEntityModel, ActivityKey } from '@genfeedai/contracts';

describe('createPublishFailedActivity', () => {
  it('creates the existing terminal failure activity shape', () => {
    const post = {
      brandId: 'brand-1',
      id: 'post-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };

    expect(createPublishFailedActivity(post, 'Provider failed')).toMatchObject({
      brandId: 'brand-1',
      entityId: 'post-1',
      entityModel: ActivityEntityModel.POST,
      key: ActivityKey.POST_FAILED,
      organizationId: 'org-1',
      userId: 'user-1',
      value: 'Provider failed',
    });
  });

  it('writes the failure email: the post, the channel and why', () => {
    const post = {
      brandId: 'brand-1',
      credentialId: 'cred-1',
      description: '<p>Shipped the   weekly batch</p>',
      id: 'post-1',
      organizationId: 'org-1',
      platform: 'twitter',
      userId: 'user-1',
    };

    expect(createPublishFailedActivity(post, 'Provider failed').alert).toEqual({
      payload: {
        postId: 'post-1',
        brandId: 'brand-1',
        credentialId: 'cred-1',
        event: 'post_failed',
        kind: 'alert_email',
        label: 'Shipped the weekly batch',
        summary: 'It was not published to X: Provider failed',
        version: 1,
      },
    });
  });

  it('deduplicates automatic refusals by post and reason, including across retries', () => {
    const post = {
      id: 'p1',
      organizationId: 'org',
      userId: 'owner',
      scheduledDate: new Date('2027-01-03T10:00:00Z'),
    };
    const key = (reason: string) =>
      createPublishFailedActivity(post, reason, { isRefusal: true }).alert
        ?.deduplicationKey;
    expect(key('Needs review')).toBeTruthy();
    expect(key('Needs review')).toBe(key('Needs review'));
    expect(key('Needs review')).not.toBe(key('Too long'));
  });

  it('shortens a long post and a long reason in the failure email', () => {
    const post = {
      description: 'x'.repeat(200),
      id: 'post-1',
      organizationId: 'org-1',
      platform: 'twitter',
      userId: 'user-1',
    };

    const payload = createPublishFailedActivity(post, 'y'.repeat(500)).alert
      ?.payload as { label: string; summary: string };

    expect(payload.label).toBe(`${'x'.repeat(79)}…`);
    expect(payload.summary).toBe(
      `It was not published to X: ${'y'.repeat(300)}`,
    );
  });
});
