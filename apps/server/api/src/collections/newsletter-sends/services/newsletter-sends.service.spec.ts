import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { NewsletterSendsService } from '@api/collections/newsletter-sends/services/newsletter-sends.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ForbiddenException } from '@nestjs/common';

interface SendRow {
  id: string;
  lastError: string | null;
  lockedAt: Date | null;
  status: string;
  userId: string;
  [key: string]: unknown;
}

interface RecipientRow {
  id: string;
  status: string;
  [key: string]: unknown;
}

/** A send that already reached one of its two recipients. */
function createHarness(options: { publishers: string[] }) {
  const send: SendRow = {
    brandId: 'brand-1',
    html: '<p>Issue</p>',
    id: 'send-1',
    lastError: null,
    links: [],
    lockedAt: null,
    newsletter: { accessLevel: 'public' },
    organizationId: 'org-1',
    startedAt: new Date('2026-12-20T00:00:00.000Z'),
    status: 'sending',
    subject: 'Issue',
    text: 'Issue',
    userId: 'scheduler',
  };
  const recipient = (id: string, status: string): RecipientRow => ({
    attemptCount: 0,
    id,
    lastError: null,
    status,
    subscriber: {
      email: `${id}@example.com`,
      id: `subscriber-${id}`,
      isDeleted: false,
      status: 'active',
    },
  });
  const recipients = [
    recipient('reached', 'sent'),
    recipient('waiting', 'pending'),
  ];
  const delivered: string[] = [];

  const prisma = asPrismaService({
    $transaction: async (writes: Promise<unknown>[]) => Promise.all(writes),
    emailSuppression: { findMany: async () => [] },
    newsletterSend: {
      findFirst: async () => ({ ...send }),
      updateMany: async ({
        data,
        where,
      }: {
        data: Partial<SendRow>;
        where: { status?: string | { in: string[] } };
      }) => {
        const wanted = where.status;
        const matches =
          !wanted ||
          (typeof wanted === 'string'
            ? send.status === wanted
            : wanted.in.includes(send.status));
        if (!matches) return { count: 0 };
        Object.assign(send, data);
        return { count: 1 };
      },
    },
    newsletterSendRecipient: {
      count: async () =>
        recipients.filter((row) => row.status === 'pending').length,
      findMany: async () =>
        recipients.filter((row) => row.status === 'pending'),
      groupBy: async () => [],
      updateMany: async ({
        data,
        where,
      }: {
        data: Partial<RecipientRow>;
        where: { id: string | { in: string[] } };
      }) => {
        const ids =
          typeof where.id === 'string' ? [where.id] : (where.id?.in ?? []);
        const rows = recipients.filter((row) => ids.includes(row.id));
        for (const row of rows) Object.assign(row, data);
        return { count: rows.length };
      },
    },
  });

  const assertPublisher = async (userId: string) => {
    if (!options.publishers.includes(userId)) {
      throw new ForbiddenException('Brand access denied');
    }
  };
  const service = new NewsletterSendsService(
    prisma,
    {
      assert: async () => undefined,
      assertDistribution: async (actor: { userId: string }) =>
        assertPublisher(actor.userId),
    } as never,
    {} as never,
    {
      clickUrl: () => '#',
      deliverBatch: async (_key: string, messages: { to: string }[]) => {
        delivered.push(...messages.map((message) => message.to));
        return messages.map((_, index) => ({ emailId: `email-${index}` }));
      },
      getBrandLook: async () => ({}),
      unsubscribeUrl: () => 'https://example.com/unsubscribe',
    } as never,
    {} as never,
    { hasFullAccess: async () => true } as never,
    { reconcile: async () => undefined } as never,
    { warn: vi.fn() } as never,
    {} as never,
  );

  return { delivered, send, service };
}

describe('NewsletterSendsService delivery', () => {
  it('pauses a send whose scheduler can no longer publish to the brand', async () => {
    const { delivered, send, service } = createHarness({ publishers: [] });

    await service.processSend('send-1');

    expect(delivered).toEqual([]);
    expect(send).toMatchObject({ lockedAt: null, status: 'paused' });
    expect(send.lastError).toContain('can no longer publish');
  });

  it('sends only to recipients not yet reached once someone else resumes it', async () => {
    const { delivered, send, service } = createHarness({
      publishers: ['owner'],
    });
    await service.processSend('send-1');

    await service.control(
      { organizationId: 'org-1', userId: 'owner' } as AuthenticatedUser,
      'send-1',
      'resume',
    );
    await service.processSend('send-1');

    expect(delivered).toEqual(['waiting@example.com']);
    expect(send).toMatchObject({ status: 'completed', userId: 'owner' });
  });
});
