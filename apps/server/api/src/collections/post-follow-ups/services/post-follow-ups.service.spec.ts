import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { PostFollowUpsController } from '@api/collections/post-follow-ups/controllers/post-follow-ups.controller';
import { computePostFollowUpFingerprint } from '@api/collections/post-follow-ups/services/post-follow-up.util';
import { PostFollowUpsService } from '@api/collections/post-follow-ups/services/post-follow-ups.service';
import { CredentialPlatform, TargetExecutionState } from '@genfeedai/contracts';
import {
  PostFollowUpAction,
  PostFollowUpMissedTimePolicy,
  PostFollowUpStatus,
  PostFollowUpSupport,
} from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import type { Request } from 'express';

const PUBLISHED_AT = new Date('2026-12-12T10:00:00.000Z');

function row(overrides: Record<string, unknown> = {}) {
  return {
    action: PostFollowUpAction.QUOTE,
    approvalFingerprint: null as string | null,
    approvedAt: null,
    approvedByUserId: null,
    attempts: 0,
    brandId: 'brand-1',
    commentary: 'More on this',
    createdAt: new Date('2026-12-12T08:00:00.000Z'),
    createdByUserId: 'user-1',
    delayMinutes: 60 as number | null,
    destinationBrandId: 'brand-1',
    destinationCredentialId: 'cred-1',
    dueAt: null,
    externalId: null,
    failureCode: null,
    failureMessage: null,
    heldReason: null,
    id: 'follow-up-1',
    idempotencyKey: null,
    isDeleted: false,
    lastAttemptAt: null,
    missedTimePolicy: PostFollowUpMissedTimePolicy.HOLD,
    missedTimeWindowMinutes: null,
    organizationId: 'org-1',
    publishedAt: null,
    receipt: {},
    scheduledAt: null as Date | null,
    sourcePostId: 'post-1',
    status: PostFollowUpStatus.AWAITING_APPROVAL,
    updatedAt: new Date('2026-12-12T08:00:00.000Z'),
    url: null,
    ...overrides,
  };
}

function source(overrides: Record<string, unknown> = {}) {
  return {
    brandId: 'brand-1',
    externalId: 'ext-1',
    id: 'post-1',
    ingredientLinks: [],
    isDeleted: false,
    platform: CredentialPlatform.TWITTER,
    publishedAt: PUBLISHED_AT,
    targetExecutionState: TargetExecutionState.PUBLISHED,
    ...overrides,
  };
}

function setup(
  options: {
    entitlement?: boolean | null;
    row?: ReturnType<typeof row> | null;
    source?: ReturnType<typeof source> | null;
  } = {},
) {
  const stored = options.row === undefined ? row() : options.row;
  const prisma = {
    credential: {
      findFirst: vi.fn().mockResolvedValue({
        brandId: 'brand-1',
        id: 'cred-1',
        platform: 'TWITTER',
      }),
      findMany: vi
        .fn()
        .mockResolvedValue([
          { brandId: 'brand-1', id: 'cred-1', platform: 'TWITTER' },
        ]),
    },
    post: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          options.source === undefined ? source() : options.source,
        ),
      findMany: vi.fn().mockResolvedValue([source()]),
    },
    postFollowUp: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) =>
        row({ ...data, id: 'follow-up-new' }),
      ),
      findFirst: vi.fn().mockResolvedValue(stored),
      findMany: vi.fn().mockResolvedValue(stored ? [stored] : []),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const service = new PostFollowUpsService(
    prisma as never,
    {
      resolveForOrganization: vi
        .fn()
        .mockResolvedValue(options.entitlement ?? null),
    } as never,
  );
  return { prisma, service };
}

describe('PostFollowUpsService', () => {
  describe('create', () => {
    const quote = {
      action: PostFollowUpAction.QUOTE,
      commentary: 'A second perspective',
      delayMinutes: 5,
      destinationCredentialId: 'cred-2',
      sourcePostId: 'post-1',
    };
    const destination = {
      isConnected: true,
      brandId: 'brand-2',
      id: 'cred-2',
      platform: 'TWITTER',
    };

    it('pins both brands before the scheduled X source has a provider id', async () => {
      const { prisma, service } = setup({
        row: null,
        source: source({
          externalId: null,
          publishedAt: null,
          targetExecutionState: TargetExecutionState.SCHEDULED,
        }),
      });
      prisma.credential.findFirst.mockResolvedValue(destination);
      const view = await service.create('org-1', 'user-1', quote);
      expect(prisma.postFollowUp.create.mock.calls[0][0].data).toMatchObject({
        brandId: 'brand-1',
        destinationBrandId: 'brand-2',
        dueAt: null,
        status: PostFollowUpStatus.AWAITING_APPROVAL,
      });
      expect(view.destinationBrandId).toBe('brand-2');
    });

    it('rejects a key limited to either side of the quote', async () => {
      const { prisma, service } = setup({ row: null });
      prisma.credential.findFirst.mockResolvedValue(destination);
      for (const allowed of [['brand-1'], ['brand-2']]) {
        await expect(
          service.create('org-1', 'user-1', quote, allowed),
        ).rejects.toThrow();
      }
      expect(prisma.postFollowUp.create).not.toHaveBeenCalled();
    });

    it('keeps reposts and non-X accounts on the source brand', async () => {
      const { prisma, service } = setup({ row: null });
      prisma.credential.findFirst.mockResolvedValue(destination);
      await expect(
        service.create('org-1', 'user-1', {
          ...quote,
          action: PostFollowUpAction.REPOST,
          commentary: '',
        }),
      ).rejects.toThrow();
      prisma.credential.findFirst.mockResolvedValue({
        ...destination,
        platform: 'LINKEDIN',
      });
      await expect(service.create('org-1', 'user-1', quote)).rejects.toThrow();
    });

    it('plans a follow-up that waits for review and sends nothing', async () => {
      const { prisma, service } = setup({ row: null });

      const view = await service.create('org-1', 'user-1', {
        action: PostFollowUpAction.QUOTE,
        commentary: '  More on this  ',
        delayMinutes: 60,
        destinationCredentialId: 'cred-1',
        sourcePostId: 'post-1',
      });

      expect(prisma.postFollowUp.create.mock.calls[0][0].data).toMatchObject({
        brandId: 'brand-1',
        commentary: 'More on this',
        createdByUserId: 'user-1',
        delayMinutes: 60,
        status: PostFollowUpStatus.AWAITING_APPROVAL,
      });
      expect(view.status).toBe(PostFollowUpStatus.AWAITING_APPROVAL);
      expect(view.approvalCurrent).toBe(false);
    });

    it('shows an X quote as unverified until a quote has published', async () => {
      const { service } = setup({ entitlement: null, row: null });

      const view = await service.create('org-1', 'user-1', {
        action: PostFollowUpAction.QUOTE,
        commentary: 'More on this',
        delayMinutes: 60,
        destinationCredentialId: 'cred-1',
        sourcePostId: 'post-1',
      });

      expect(view.support).toBe(PostFollowUpSupport.UNVERIFIED);
      expect(view.delivery).toBe('api_attempt');
    });

    it('refuses a plan that is not sound', async () => {
      const { prisma, service } = setup({ row: null });

      await expect(
        service.create('org-1', 'user-1', {
          action: PostFollowUpAction.REPOST,
          commentary: 'nice',
          delayMinutes: 60,
          destinationCredentialId: 'cred-1',
          sourcePostId: 'post-1',
        }),
      ).rejects.toThrow(/no commentary/);
      expect(prisma.postFollowUp.create).not.toHaveBeenCalled();
    });

    it('refuses a source that failed or was cancelled', async () => {
      const { prisma, service } = setup({
        row: null,
        source: source({
          externalId: null,
          targetExecutionState: TargetExecutionState.FAILED,
        }),
      });

      await expect(
        service.create('org-1', 'user-1', {
          action: PostFollowUpAction.REPOST,
          delayMinutes: 5,
          destinationCredentialId: 'cred-1',
          sourcePostId: 'post-1',
        }),
      ).rejects.toThrow(/failed/);
      expect(prisma.postFollowUp.create).not.toHaveBeenCalled();
    });

    it('refuses a source post of another organization', async () => {
      const { prisma, service } = setup({ row: null, source: null });

      await expect(
        service.create('org-1', 'user-1', {
          action: PostFollowUpAction.REPOST,
          delayMinutes: 5,
          destinationCredentialId: 'cred-1',
          sourcePostId: 'post-of-org-2',
        }),
      ).rejects.toThrow(/not found/i);
      expect(prisma.postFollowUp.create).not.toHaveBeenCalled();
    });

    it('refuses a destination account that is not on the brand', async () => {
      const { prisma, service } = setup({ row: null });
      prisma.credential.findFirst.mockResolvedValue(null);

      await expect(
        service.create('org-1', 'user-1', {
          action: PostFollowUpAction.REPOST,
          delayMinutes: 5,
          destinationCredentialId: 'cred-other',
          sourcePostId: 'post-1',
        }),
      ).rejects.toThrow(/not connected to this brand/);
    });

    it('returns the follow-up a retry with the same key already made', async () => {
      const { prisma, service } = setup();

      const view = await service.create('org-1', 'user-1', {
        action: PostFollowUpAction.QUOTE,
        commentary: 'More on this',
        delayMinutes: 60,
        destinationCredentialId: 'cred-1',
        idempotencyKey: 'plan-1',
        sourcePostId: 'post-1',
      });

      expect(view.id).toBe('follow-up-1');
      expect(prisma.postFollowUp.create).not.toHaveBeenCalled();
    });
  });

  describe('approve', () => {
    it('requires access to both brands and leaves an approved delay pending publication', async () => {
      const stored = row({ destinationBrandId: 'brand-2', delayMinutes: 5 });
      const { prisma, service } = setup({
        row: stored,
        source: source({
          externalId: null,
          publishedAt: null,
          targetExecutionState: TargetExecutionState.SCHEDULED,
        }),
      });
      const reviewed = computePostFollowUpFingerprint(stored);
      await expect(
        service.approve('org-1', 'user-2', stored.id, reviewed, ['brand-1']),
      ).rejects.toThrow(/both follow-up brands/);
      expect(prisma.postFollowUp.updateMany).not.toHaveBeenCalled();
      await service.approve('org-1', 'user-2', stored.id, reviewed, [
        'brand-1',
        'brand-2',
      ]);
      expect(
        prisma.postFollowUp.updateMany.mock.calls[0][0].data,
      ).toMatchObject({
        approvalFingerprint: reviewed,
        dueAt: null,
        status: PostFollowUpStatus.SCHEDULED,
      });
    });

    it('approves exactly what was reviewed and counts the delay from the source going live', async () => {
      const stored = row();
      const { prisma, service } = setup({ row: stored });
      const reviewed = computePostFollowUpFingerprint(stored);

      await service.approve('org-1', 'user-2', 'follow-up-1', reviewed);

      expect(
        prisma.postFollowUp.updateMany.mock.calls[0][0].data,
      ).toMatchObject({
        approvalFingerprint: reviewed,
        approvedByUserId: 'user-2',
        dueAt: new Date('2026-12-12T11:00:00.000Z'),
        status: PostFollowUpStatus.SCHEDULED,
      });
    });

    it.each([
      {
        dueAt: new Date('2026-12-12T11:00:00.000Z'),
        name: 'counts the delay from the publication date when only that is recorded',
        publicationDate: PUBLISHED_AT,
      },
      {
        dueAt: null,
        name: 'leaves the delay open while the provider holds the source as a draft',
        publicationDate: null,
      },
    ])('$name', async ({ dueAt, publicationDate }) => {
      const stored = row();
      const { prisma, service } = setup({ row: stored });
      const sourceRow: Record<string, unknown> = source({
        publicationDate,
        publishedAt: null,
      });
      // Answer with the selected columns only, as the database does.
      prisma.post.findFirst.mockImplementation(
        async ({ select }: { select: Record<string, unknown> }) =>
          Object.fromEntries(
            Object.keys(select).map((column) => [column, sourceRow[column]]),
          ),
      );

      await service.approve(
        'org-1',
        'user-2',
        'follow-up-1',
        computePostFollowUpFingerprint(stored),
      );

      expect(
        prisma.postFollowUp.updateMany.mock.calls[0][0].data,
      ).toMatchObject({ dueAt, status: PostFollowUpStatus.SCHEDULED });
    });

    it('rejects approval if the saved words change while checking the source', async () => {
      const original = row();
      const saved = row({ commentary: 'Edited while approving' });
      const { prisma, service } = setup({ row: original });
      prisma.postFollowUp.updateMany.mockImplementationOnce(
        async ({ where, data }) => {
          if (
            where.commentary !== undefined &&
            where.commentary !== saved.commentary
          )
            return { count: 0 };
          Object.assign(saved, data);
          return { count: 1 };
        },
      );
      await expect(
        service.approve(
          'org-1',
          'user-2',
          original.id,
          computePostFollowUpFingerprint(original),
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(saved.status).toBe(PostFollowUpStatus.AWAITING_APPROVAL);
    });

    it('refuses when it changed since the person reviewed it', async () => {
      const { prisma, service } = setup();

      await expect(
        service.approve(
          'org-1',
          'user-2',
          'follow-up-1',
          'a-stale-fingerprint',
        ),
      ).rejects.toThrow(/changed since you reviewed/);
      expect(prisma.postFollowUp.updateMany).not.toHaveBeenCalled();
    });

    it('refuses a follow-up whose source is no longer going to publish', async () => {
      const stored = row();
      const { prisma, service } = setup({
        row: stored,
        source: source({
          externalId: null,
          targetExecutionState: TargetExecutionState.CANCELLED,
        }),
      });

      await expect(
        service.approve(
          'org-1',
          'user-2',
          'follow-up-1',
          computePostFollowUpFingerprint(stored),
        ),
      ).rejects.toThrow(/cancelled/);
      expect(prisma.postFollowUp.updateMany).not.toHaveBeenCalled();
    });

    it('does not approve a manual task, which is posted by hand', async () => {
      const stored = row({ status: PostFollowUpStatus.MANUAL_TASK });
      const { service } = setup({ row: stored });

      await expect(
        service.approve(
          'org-1',
          'user-2',
          'follow-up-1',
          computePostFollowUpFingerprint(stored),
        ),
      ).rejects.toThrow(/manual task/);
    });
  });

  describe('update', () => {
    it('clears the approval when the commentary changes', async () => {
      const original = row();
      const approved = row({
        approvalFingerprint: computePostFollowUpFingerprint(original),
        status: PostFollowUpStatus.SCHEDULED,
      });
      const { prisma, service } = setup({ row: approved });

      await service.update('org-1', 'follow-up-1', {
        commentary: 'Different words',
      });

      expect(
        prisma.postFollowUp.updateMany.mock.calls[0][0].data,
      ).toMatchObject({
        approvalFingerprint: null,
        approvedAt: null,
        commentary: 'Different words',
        status: PostFollowUpStatus.AWAITING_APPROVAL,
      });
    });

    it('keeps the approval when nothing the person reviewed changed', async () => {
      const original = row();
      const approved = row({
        approvalFingerprint: computePostFollowUpFingerprint(original),
        dueAt: new Date('2026-12-12T11:00:00.000Z'),
        status: PostFollowUpStatus.SCHEDULED,
      });
      const { prisma, service } = setup({ row: approved });

      await service.update('org-1', 'follow-up-1', {
        commentary: '  More on this ',
      });

      const data = prisma.postFollowUp.updateMany.mock.calls[0][0].data;
      expect(data).not.toHaveProperty('approvalFingerprint');
      expect(data).not.toHaveProperty('status');
      expect(data.dueAt).toEqual(new Date('2026-12-12T11:00:00.000Z'));
    });

    it('sends a held follow-up back to review when it is rescheduled', async () => {
      const original = row();
      const held = row({
        approvalFingerprint: computePostFollowUpFingerprint(original),
        heldReason: 'The time passed.',
        status: PostFollowUpStatus.HELD,
      });
      const { prisma, service } = setup({ row: held });

      await service.update('org-1', 'follow-up-1', { delayMinutes: 180 });

      expect(
        prisma.postFollowUp.updateMany.mock.calls[0][0].data,
      ).toMatchObject({
        delayMinutes: 180,
        heldReason: null,
        status: PostFollowUpStatus.AWAITING_APPROVAL,
      });
    });

    it('cannot change a follow-up that already published', async () => {
      const { prisma, service } = setup({
        row: row({ status: PostFollowUpStatus.PUBLISHED }),
      });

      await expect(
        service.update('org-1', 'follow-up-1', { commentary: 'Late edit' }),
      ).rejects.toThrow(/can no longer be changed/);
      expect(prisma.postFollowUp.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('cancel and manual tasks', () => {
    it('cancels a follow-up that has not published', async () => {
      const { prisma, service } = setup();

      await service.cancel('org-1', 'follow-up-1');

      expect(
        prisma.postFollowUp.updateMany.mock.calls[0][0].data,
      ).toMatchObject({
        status: PostFollowUpStatus.CANCELLED,
      });
    });

    it('records a manual task as posted by hand', async () => {
      const { prisma, service } = setup({
        row: row({ status: PostFollowUpStatus.MANUAL_TASK }),
      });

      await service.resolveManual('org-1', 'follow-up-1', 'posted');

      expect(
        prisma.postFollowUp.updateMany.mock.calls[0][0].data,
      ).toMatchObject({
        receipt: expect.objectContaining({ manualOutcome: 'posted' }),
        status: PostFollowUpStatus.PUBLISHED,
      });
    });

    it('only closes a manual task that way', async () => {
      const { service } = setup();

      await expect(
        service.resolveManual('org-1', 'follow-up-1', 'posted'),
      ).rejects.toThrow(/Only a manual task/);
    });
  });

  it('says a follow-up was not found rather than leaking another organization’s', async () => {
    const { service } = setup({ row: null });

    await expect(service.get('org-1', 'missing')).rejects.toThrow(/not found/);
  });
});

describe('PostFollowUpsService for outside callers', () => {
  const youtube = CredentialPlatform.YOUTUBE;

  describe.each(OUTSIDE_CALLERS)('%s', (_name, caller) => {
    it('lists every follow-up but those from or to YouTube', async () => {
      const { prisma, service } = setup();
      prisma.postFollowUp.findMany.mockResolvedValue([
        row({ id: 'x-to-x' }),
        row({ id: 'youtube-to-x', sourcePostId: 'video' }),
        row({ destinationCredentialId: 'channel', id: 'x-to-youtube' }),
      ]);
      prisma.post.findMany.mockResolvedValue([
        source(),
        source({ id: 'video', platform: youtube }),
      ]);
      prisma.credential.findMany.mockResolvedValue([
        { brandId: 'brand-1', id: 'cred-1', platform: 'TWITTER' },
        { brandId: 'brand-1', id: 'channel', platform: 'YOUTUBE' },
      ]);

      const rows = await runWithActionOrigin(caller, () =>
        service.list('org-1', { brandId: 'brand-1' }),
      );

      expect(rows.map(({ id }) => id)).toEqual(['x-to-x']);
    });

    it('refuses to plan one from a YouTube post or to a YouTube channel', async () => {
      const plan = {
        action: PostFollowUpAction.QUOTE,
        commentary: 'A second perspective',
        delayMinutes: 5,
        destinationCredentialId: 'cred-1',
        sourcePostId: 'post-1',
      };
      const fromVideo = setup({
        row: null,
        source: source({ platform: youtube }),
      });
      const toChannel = setup({ row: null });
      toChannel.prisma.credential.findFirst.mockResolvedValue({
        brandId: 'brand-1',
        id: 'cred-1',
        platform: 'YOUTUBE',
      });

      for (const { prisma, service } of [fromVideo, toChannel]) {
        await expect(
          runWithActionOrigin(caller, () =>
            service.create('org-1', 'user-1', plan),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(prisma.postFollowUp.create).not.toHaveBeenCalled();
      }
    });
  });
});

describe('PostFollowUpsController', () => {
  const request = { originalUrl: '/post-follow-ups/follow-up-1' } as Request;
  const caller = {
    id: 'user-1',
    userId: 'user-1',
    organizationId: 'org-1',
    brandId: 'brand-1',
    isApiKey: true,
  };

  it('protects the destination on direct reads and exposes both brands to authorized reviewers', async () => {
    const { service } = setup({ row: row({ destinationBrandId: 'brand-2' }) });
    const controller = new PostFollowUpsController(service);
    await expect(
      controller.get(
        request,
        { ...caller, allowedBrandIds: ['brand-1'] },
        'follow-up-1',
      ),
    ).rejects.toThrow(/both follow-up brands/);
    const response = await controller.get(
      request,
      { ...caller, allowedBrandIds: ['brand-1', 'brand-2'] },
      'follow-up-1',
    );
    expect(response.data).toMatchObject({
      attributes: {
        destinationBrandId: 'brand-2',
        destinationCredentialId: 'cred-1',
      },
    });
  });
});
