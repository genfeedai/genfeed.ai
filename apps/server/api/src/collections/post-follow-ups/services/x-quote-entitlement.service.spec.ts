import {
  buildGuardedDelegate,
  type GuardedRow,
} from '@api/collections/models/testing/cloud-guarded-delegate';
import { PostFollowUpsService } from '@api/collections/post-follow-ups/services/post-follow-ups.service';
import { XQuoteEntitlementService } from '@api/collections/post-follow-ups/services/x-quote-entitlement.service';
import { CredentialPlatform, TargetExecutionState } from '@genfeedai/contracts';
import {
  PostFollowUpAction,
  PostFollowUpMissedTimePolicy,
  PostFollowUpStatus,
  PostFollowUpSupport,
} from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import { X_QUOTE_REFUSED_CODE } from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import { runWithTenantContext } from '@libs/prisma/tenant-context';

function followUp(overrides: Partial<GuardedRow> = {}): GuardedRow {
  return {
    action: PostFollowUpAction.QUOTE,
    approvalFingerprint: null,
    approvedAt: null,
    attempts: 0,
    brandId: 'brand-1',
    commentary: 'More on this',
    createdAt: new Date('2026-12-12T08:00:00.000Z'),
    delayMinutes: 60,
    destinationBrandId: 'brand-1',
    destinationCredentialId: 'cred-1',
    dueAt: null,
    externalId: null,
    failureCode: null,
    failureMessage: null,
    heldReason: null,
    id: 'follow-up-1',
    isDeleted: false,
    lastAttemptAt: null,
    missedTimePolicy: PostFollowUpMissedTimePolicy.HOLD,
    missedTimeWindowMinutes: null,
    organizationId: 'org-1',
    publishedAt: null,
    receipt: {},
    scheduledAt: null,
    sourcePostId: 'post-1',
    status: PostFollowUpStatus.AWAITING_APPROVAL,
    updatedAt: new Date('2026-12-12T08:00:00.000Z'),
    url: null,
    ...overrides,
  };
}

function refused(organizationId: string): GuardedRow {
  return followUp({
    failureCode: X_QUOTE_REFUSED_CODE,
    id: `refused-${organizationId}`,
    lastAttemptAt: new Date(),
    organizationId,
    status: PostFollowUpStatus.MANUAL_TASK,
  });
}

/** Both services over delegates that run the real CLOUD tenant guard. */
function setup(evidence: GuardedRow[] = []) {
  const prisma = {
    credential: buildGuardedDelegate('Credential', [
      {
        brandId: 'brand-1',
        id: 'cred-1',
        isDeleted: false,
        organizationId: 'org-1',
        platform: 'TWITTER',
      },
    ]),
    post: buildGuardedDelegate('Post', [
      {
        brandId: 'brand-1',
        externalId: 'ext-1',
        id: 'post-1',
        ingredientLinks: [],
        isDeleted: false,
        organizationId: 'org-1',
        platform: CredentialPlatform.TWITTER,
        publishedAt: new Date('2026-12-12T10:00:00.000Z'),
        quoteTweetId: null,
        targetExecutionState: TargetExecutionState.PUBLISHED,
      },
    ]),
    postFollowUp: buildGuardedDelegate('PostFollowUp', [
      followUp(),
      ...evidence,
    ]),
  };
  const entitlement = new XQuoteEntitlementService(prisma as never);
  return {
    entitlement,
    followUps: new PostFollowUpsService(prisma as never, entitlement),
  };
}

function inRequest<T>(run: () => Promise<T>): Promise<T> {
  return runWithTenantContext({ organizationId: 'org-1' }, run);
}

describe('XQuoteEntitlementService', () => {
  it('recognizes a recent provider refusal stored on a source post', async () => {
    const targetError = { code: X_QUOTE_REFUSED_CODE };
    const service = new XQuoteEntitlementService({
      post: {
        findFirst: async ({
          where,
        }: {
          where: { targetError?: { path: string[]; equals: unknown } };
        }) => {
          const filter = where.targetError;
          return filter?.path[0] === 'code' &&
            filter.equals === targetError.code
            ? { lastAttemptAt: new Date() }
            : null;
        },
      },
      postFollowUp: { findFirst: async () => null },
    } as never);
    await expect(service.resolve()).resolves.toBe(false);
  });

  it('reads and lists a follow-up inside a cloud request', async () => {
    const { followUps } = setup();

    await expect(
      inRequest(() => followUps.get('org-1', 'follow-up-1')),
    ).resolves.toMatchObject({
      id: 'follow-up-1',
      support: PostFollowUpSupport.UNVERIFIED,
    });
    await expect(
      inRequest(() =>
        followUps.list('org-1', {
          brandId: 'brand-1',
          sourcePostId: 'post-1',
        }),
      ),
    ).resolves.toMatchObject([{ id: 'follow-up-1' }]);
  });

  it("shows a request its own organization's refusal, never another's", async () => {
    const own = setup([refused('org-1')]);
    const other = setup([refused('org-2')]);

    await expect(
      inRequest(() => own.followUps.get('org-1', 'follow-up-1')),
    ).resolves.toMatchObject({ delivery: 'manual' });
    await expect(
      inRequest(() => other.followUps.get('org-1', 'follow-up-1')),
    ).resolves.toMatchObject({ delivery: 'api_attempt' });
  });

  it('gives the delivery sweep the evidence of every organization', async () => {
    const { entitlement } = setup([refused('org-2')]);

    await expect(entitlement.resolve()).resolves.toBe(false);
  });
});
