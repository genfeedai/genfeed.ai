import { NewslettersService } from '@api/collections/newsletters/services/newsletters.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AgentNewsletterToolHandler } from '@api/services/agent-orchestrator/tools/agent-newsletter-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const UPDATED_AT = '2026-12-01T09:00:00.000Z';
const SENT_AT = '2026-12-02T09:00:00.000Z';

const ctx = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as ToolExecutionContext;

const user = {
  brandId: 'brand-1',
  id: 'user-1',
  organizationId: 'org-1',
  userId: 'user-1',
};

const sendParams = {
  brandId: 'brand-1',
  expectedUpdatedAt: UPDATED_AT,
  newsletterId: 'issue-1',
  title: 'Launch week',
};

function issueRow(overrides: Record<string, unknown> = {}) {
  return {
    angle: null,
    approvedAt: null,
    brandId: 'brand-1',
    content: '# Hello',
    id: 'issue-1',
    label: 'Launch week',
    organizationId: 'org-1',
    publishedAt: null,
    status: 'draft',
    summary: null,
    topic: 'Launch',
    updatedAt: new Date(UPDATED_AT),
    ...overrides,
  };
}

function build() {
  const moduleAccess = { assertAccess: vi.fn().mockResolvedValue(undefined) };
  const newsletters = {
    approveScoped: vi.fn().mockResolvedValue(issueRow({ status: 'approved' })),
    createScoped: vi.fn().mockResolvedValue(issueRow()),
    findAllScoped: vi.fn().mockResolvedValue({
      docs: [issueRow()],
      hasNextPage: false,
      page: 1,
      totalDocs: 1,
    }),
    findOneScoped: vi.fn().mockResolvedValue(issueRow()),
    updateScoped: vi.fn().mockResolvedValue(issueRow({ label: 'New label' })),
  };
  const sends = {
    create: vi
      .fn()
      .mockImplementation(
        (_user, _id, { scheduledFor }: { scheduledFor?: string }) =>
          Promise.resolve({
            id: 'send-1',
            scheduledFor: new Date(scheduledFor ?? SENT_AT),
            status: 'scheduled',
            subject: 'Launch week',
          }),
      ),
    list: vi.fn().mockResolvedValue({ docs: [], total: 0 }),
  };
  const subscribers = {
    stats: vi.fn().mockResolvedValue({ active: 12, total: 15 }),
  };
  const analytics = {
    get: vi.fn().mockResolvedValue({
      from: '2026-11-01T00:00:00.000Z',
      growth: [{ date: '2026-12-01', joined: 2, left: 1 }],
      sends: [{ id: 'send-1' }, { id: 'send-2' }],
      to: '2026-12-01T00:00:00.000Z',
      topLinks: [
        { sendId: 'send-1', url: 'https://example.com/a' },
        { sendId: 'send-2', url: 'https://example.com/b' },
      ],
      totals: { opened: 3 },
    }),
  };
  const handler = new AgentNewsletterToolHandler(
    moduleAccess as never,
    newsletters as never,
    sends as never,
    subscribers as never,
    analytics as never,
  );
  return { analytics, handler, moduleAccess, newsletters, sends, subscribers };
}

describe('AgentNewsletterToolHandler', () => {
  let h: ReturnType<typeof build>;

  beforeEach(() => {
    h = build();
  });

  describe('access', () => {
    it('needs a brand', async () => {
      const result = await h.handler.execute(
        'get_newsletters',
        {},
        { ...ctx, brandId: undefined },
      );

      expect(result).toMatchObject({
        error: 'Choose the brand this newsletter belongs to.',
        success: false,
      });
      expect(h.newsletters.findAllScoped).not.toHaveBeenCalled();
    });

    it.each([
      ['get_newsletters', 'read'],
      ['create_newsletter_draft', 'write'],
      ['send_newsletter', 'write'],
    ])('%s needs %s access to Publishing', async (toolName, access) => {
      h.moduleAccess.assertAccess.mockRejectedValue(
        new ForbiddenException('Publishing is off.'),
      );

      const result = await h.handler.execute(toolName, sendParams, ctx);

      expect(h.moduleAccess.assertAccess).toHaveBeenCalledWith(
        'org-1',
        'publishing',
        access,
      );
      expect(result).toEqual({
        creditsUsed: 0,
        error: 'Publishing is off.',
        success: false,
      });
      expect(h.sends.create).not.toHaveBeenCalled();
    });

    it('lets an unexpected failure through', async () => {
      h.newsletters.findAllScoped.mockRejectedValue(new Error('db down'));

      await expect(
        h.handler.execute('get_newsletters', {}, ctx),
      ).rejects.toThrow('db down');
    });

    it.each([
      ['get_newsletters', {}],
      ['get_newsletter_results', {}],
      ['update_newsletter_draft', { label: 'New label' }],
      ['send_newsletter', {}],
    ])('%s refuses an issue of another brand', async (toolName, extra) => {
      h.newsletters.findOneScoped.mockResolvedValue(
        issueRow({ brandId: 'brand-2' }),
      );

      const result = await h.handler.execute(
        toolName,
        { ...sendParams, ...extra },
        ctx,
      );

      expect(result).toMatchObject({
        error: 'Newsletter issue-1 was not found for this brand.',
        success: false,
      });
      expect(h.newsletters.updateScoped).not.toHaveBeenCalled();
      expect(h.newsletters.approveScoped).not.toHaveBeenCalled();
      expect(h.sends.create).not.toHaveBeenCalled();
    });
  });

  describe('drafts', () => {
    it("saves a draft that the Issues page's list for that brand returns", async () => {
      const rows: Record<string, unknown>[] = [];
      const matches = (where: Record<string, unknown>) =>
        rows.filter((row) =>
          Object.entries(where).every(([key, value]) => row[key] === value),
        );
      const delegate = {
        count: vi.fn(({ where }) => Promise.resolve(matches(where).length)),
        create: vi.fn(({ data }) => {
          const row = { ...issueRow(), isDeleted: false, ...data };
          rows.push(row);
          return Promise.resolve(row);
        }),
        findMany: vi.fn(({ where }) => Promise.resolve(matches(where))),
      };
      const newsletters = new NewslettersService(
        { newsletter: delegate } as never,
        { debug: vi.fn(), error: vi.fn(), log: vi.fn() } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        testTextTaskModel(),
      );
      const handler = new AgentNewsletterToolHandler(
        h.moduleAccess as never,
        newsletters,
        h.sends as never,
        h.subscribers as never,
        h.analytics as never,
      );

      const result = await handler.execute(
        'create_newsletter_draft',
        {
          brandId: 'brand-2',
          content: '# Draft',
          label: ' Launch week ',
          status: 'approved',
          topic: 'Launch',
        },
        ctx,
      );

      expect(result).toMatchObject({
        data: { issue: { brandId: 'brand-2', status: 'draft' } },
        success: true,
      });
      const issuesPage = (brandId: string) =>
        newsletters.findAllScoped({ ...user, brandId }, {}, {});
      expect((await issuesPage('brand-2')).docs).toEqual([
        expect.objectContaining({
          brandId: 'brand-2',
          content: '# Draft',
          label: 'Launch week',
          organizationId: 'org-1',
          status: 'draft',
          topic: 'Launch',
          userId: 'user-1',
        }),
      ]);
      expect((await issuesPage('brand-1')).docs).toEqual([]);
    });

    it.each([
      [{ topic: 'Launch' }, 'A newsletter issue needs a label and a topic.'],
      [{ label: '  ', topic: 'Launch' }, 'label must not be empty.'],
      [{ label: 1, topic: 'Launch' }, 'label must be text.'],
      [
        { label: 'x'.repeat(201), topic: 'Launch' },
        'label is at most 200 characters.',
      ],
    ])('refuses a draft from %j', async (params, error) => {
      expect(
        await h.handler.execute('create_newsletter_draft', params, ctx),
      ).toMatchObject({ error, success: false });
      expect(h.newsletters.createScoped).not.toHaveBeenCalled();
    });

    it('updates only the text it was given', async () => {
      await h.handler.execute(
        'update_newsletter_draft',
        { label: 'New label', newsletterId: 'issue-1', status: 'published' },
        ctx,
      );

      expect(h.newsletters.updateScoped).toHaveBeenCalledExactlyOnceWith(
        'issue-1',
        { label: 'New label' },
        user,
      );
    });

    it('refuses an update that changes nothing', async () => {
      expect(
        await h.handler.execute(
          'update_newsletter_draft',
          { newsletterId: 'issue-1' },
          ctx,
        ),
      ).toMatchObject({ success: false });
      expect(h.newsletters.updateScoped).not.toHaveBeenCalled();
    });

    it.each(['approved', 'published', 'archived'])(
      'refuses to edit an issue that is %s',
      async (status) => {
        h.newsletters.findOneScoped.mockResolvedValue(issueRow({ status }));

        expect(
          await h.handler.execute(
            'update_newsletter_draft',
            { label: 'New label', newsletterId: 'issue-1' },
            ctx,
          ),
        ).toMatchObject({
          error: expect.stringContaining(`This issue is ${status}.`),
          success: false,
        });
        expect(h.newsletters.updateScoped).not.toHaveBeenCalled();
      },
    );
  });

  describe('send', () => {
    it('approves the issue, then sends it', async () => {
      const result = await h.handler.execute(
        'send_newsletter',
        sendParams,
        ctx,
      );

      expect(result).toMatchObject({
        data: { newsletterId: 'issue-1', sendId: 'send-1' },
        success: true,
      });
      expect(h.newsletters.approveScoped).toHaveBeenCalledWith('issue-1', user);
      expect(h.sends.create).toHaveBeenCalledExactlyOnceWith(
        user,
        'issue-1',
        {},
      );
      expect(
        h.newsletters.approveScoped.mock.invocationCallOrder[0],
      ).toBeLessThan(h.sends.create.mock.invocationCallOrder[0]);
    });

    it('keeps an approval the issue already has', async () => {
      h.newsletters.findOneScoped.mockResolvedValue(
        issueRow({ status: 'approved' }),
      );

      await h.handler.execute('send_newsletter', sendParams, ctx);

      expect(h.newsletters.approveScoped).not.toHaveBeenCalled();
      expect(h.sends.create).toHaveBeenCalledOnce();
    });

    it('schedules for the exact time asked for', async () => {
      await h.handler.execute(
        'send_newsletter',
        { ...sendParams, scheduledFor: '2099-01-15T10:00:00+01:00' },
        ctx,
      );

      expect(h.sends.create).toHaveBeenCalledWith(user, 'issue-1', {
        scheduledFor: '2099-01-15T09:00:00.000Z',
      });
    });

    it.each([
      [
        'a time with no time zone',
        { params: { scheduledFor: '2099-01-15T10:00:00' } },
        'with a time zone',
      ],
      [
        'an empty time, never read as now',
        { params: { scheduledFor: '' } },
        'with a time zone',
      ],
      [
        'a time that passed while it waited',
        { params: { scheduledFor: '2020-01-15T10:00:00Z' } },
        'has passed',
      ],
      [
        'an issue edited since it was read',
        { issue: { updatedAt: new Date('2026-12-01T09:00:01.000Z') } },
        'changed after it was read',
      ],
      [
        'a title that is not the issue title',
        { params: { title: 'Something else' } },
        'changed after it was read',
      ],
      ['an archived issue', { issue: { status: 'archived' } }, "can't be sent"],
      ['an empty issue', { issue: { content: ' ' } }, 'Add content'],
      [
        'an issue that already went out',
        { sends: [{ id: 'send-0' }] },
        'already been sent',
      ],
      ['a newsletter nobody reads yet', { active: 0 }, 'no active subscribers'],
    ] as [
      string,
      {
        active?: number;
        issue?: Record<string, unknown>;
        params?: Record<string, unknown>;
        sends?: unknown[];
      },
      string,
    ][])(
      'refuses %s and leaves the issue as it was',
      async (_name, setup, error) => {
        h.newsletters.findOneScoped.mockResolvedValue(issueRow(setup.issue));
        h.sends.list.mockResolvedValue({ docs: setup.sends ?? [], total: 0 });
        h.subscribers.stats.mockResolvedValue({ active: setup.active ?? 12 });

        const result = await h.handler.execute(
          'send_newsletter',
          { ...sendParams, ...setup.params },
          ctx,
        );

        expect(result).toMatchObject({
          error: expect.stringContaining(error),
          success: false,
        });
        expect(h.newsletters.approveScoped).not.toHaveBeenCalled();
        expect(h.sends.create).not.toHaveBeenCalled();
      },
    );
  });

  describe('reads', () => {
    it('lists issues without their text, at most 50 at a time', async () => {
      const result = await h.handler.execute(
        'get_newsletters',
        { limit: 500, search: ' launch ', status: 'draft' },
        ctx,
      );

      expect(h.newsletters.findAllScoped).toHaveBeenCalledWith(
        user,
        { search: 'launch', status: ['draft'] },
        { limit: 50, page: 1 },
      );
      expect(result).toMatchObject({
        data: { issues: [{ id: 'issue-1', updatedAt: UPDATED_AT }], total: 1 },
      });
      expect(JSON.stringify(result)).not.toContain('# Hello');
    });

    it('reads one issue with its text', async () => {
      expect(
        await h.handler.execute(
          'get_newsletters',
          { newsletterId: 'issue-1' },
          ctx,
        ),
      ).toMatchObject({
        data: { issue: { content: '# Hello', updatedAt: UPDATED_AT } },
        success: true,
      });
    });

    it('reports an unknown issue', async () => {
      h.newsletters.findOneScoped.mockRejectedValue(
        new NotFoundException('Newsletter', 'issue-9'),
      );

      expect(
        await h.handler.execute(
          'get_newsletters',
          { newsletterId: 'issue-9' },
          ctx,
        ),
      ).toMatchObject({ success: false });
    });

    it('returns subscriber counts and growth, never addresses', async () => {
      const result = await h.handler.execute(
        'get_newsletter_subscribers',
        {},
        ctx,
      );

      expect(result.data).toEqual({
        from: '2026-11-01T00:00:00.000Z',
        growth: [{ date: '2026-12-01', joined: 2, left: 1 }],
        subscribers: { active: 12, total: 15 },
        to: '2026-12-01T00:00:00.000Z',
      });
    });

    it('returns the results of one sent issue only', async () => {
      h.sends.list.mockResolvedValue({
        docs: [{ id: 'send-1', scheduledFor: new Date(SENT_AT) }],
        total: 1,
      });

      const result = await h.handler.execute(
        'get_newsletter_results',
        { newsletterId: 'issue-1' },
        ctx,
      );

      expect(result.data).toEqual({
        result: { id: 'send-1' },
        topLinks: [{ sendId: 'send-1', url: 'https://example.com/a' }],
      });
    });

    it('says when an issue was never sent', async () => {
      expect(
        await h.handler.execute(
          'get_newsletter_results',
          { newsletterId: 'issue-1' },
          ctx,
        ),
      ).toMatchObject({
        error: 'This issue has not been sent yet, so it has no results.',
        success: false,
      });
    });
  });
});
