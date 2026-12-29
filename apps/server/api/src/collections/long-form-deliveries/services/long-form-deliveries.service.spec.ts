import { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { LongFormDeliveriesService } from '@api/collections/long-form-deliveries/services/long-form-deliveries.service';
import { NewslettersService } from '@api/collections/newsletters/services/newsletters.service';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import {
  createPostGroupsWorld,
  MEMBER,
  NOW,
  ORG,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { ArticleStatus, ReleaseStatus } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';

vi.unmock('@genfeedai/prisma');

const ctx = { brandId: 'brand-1', organizationId: ORG, userId: MEMBER };
const UPDATED_AT = new Date('2026-07-01T10:00:00.000Z');
const LATER = '2026-07-09T12:00:00.000Z';
const BODY = '<h2>Intro</h2><p>Body</p>';

type ArticlesDependency<Index extends number> = ConstructorParameters<
  typeof ArticlesService
>[Index];
type NewslettersDependency<Index extends number> = ConstructorParameters<
  typeof NewslettersService
>[Index];

/** A collaborator that no path of a delivery reaches. */
const unused = <Service>(): Service => ({}) as unknown as Service;

/**
 * Deliveries on the real release, article, newsletter and brand access
 * services, on in-memory tables. The publish queue keeps what it gets.
 */
function createDeliveries() {
  const world = createPostGroupsWorld({
    relations: {
      article: { brand: { from: 'brandId', table: 'brand', to: 'id' } },
    },
  });
  const { logger, prisma } = world;
  const config = asConfigService({ get: () => 'https://genfeed.ai/' });
  const readiness =
    unused<ConstructorParameters<typeof PostGroupPersistenceService>[2]>();
  const service = new LongFormDeliveriesService(
    prisma,
    world.service,
    new PostGroupPersistenceService(
      prisma,
      new PostGroupContractService(),
      readiness,
    ),
    new ArticlesService(
      prisma,
      logger,
      config,
      unused<ArticlesDependency<3>>(),
      unused<ArticlesDependency<4>>(),
      unused<ArticlesDependency<5>>(),
      unused<ArticlesDependency<6>>(),
    ),
    new NewslettersService(
      prisma,
      logger,
      unused<NewslettersDependency<2>>(),
      unused<NewslettersDependency<3>>(),
      new AgentArtifactReferenceService(prisma, logger),
      unused<NewslettersDependency<5>>(),
      unused<NewslettersDependency<6>>(),
    ),
    new BrandAccessService(prisma),
    config,
  );

  world.row('brand', 'brand-1').slug = 'acme';
  world.seed('brand', { id: 'brand-2', organizationId: ORG, slug: 'second' });
  world.seed('brand', { id: 'brand-foreign', organizationId: 'org-2' });
  for (const [id, platform] of [
    ['ghost', 'GHOST'],
    ['wordpress', 'WORDPRESS'],
    ['medium', 'MEDIUM'],
    ['devto', 'DEVTO'],
    ['x', 'TWITTER'],
    ['beehiiv', 'BEEHIIV'],
  ]) {
    world.connect(id, { platform });
  }
  world.connect('ghost-2', { brandId: 'brand-2', platform: 'GHOST' });

  return {
    addArticle: (values: Row = {}) =>
      world.seed('article', {
        brandId: 'brand-1',
        content: BODY,
        id: 'article-1',
        label: 'Launch notes',
        organizationId: ORG,
        scope: 'USER',
        slug: 'launch-notes',
        status: ArticleStatus.DRAFT,
        updatedAt: UPDATED_AT,
        userId: MEMBER,
        ...values,
      }),
    addNewsletter: (values: Row = {}) =>
      world.seed('newsletter', {
        brandId: 'brand-1',
        content: '# Weekly\n\nHello **readers**.',
        id: 'newsletter-1',
        label: 'Weekly issue',
        organizationId: ORG,
        status: 'approved',
        updatedAt: UPDATED_AT,
        userId: MEMBER,
        ...values,
      }),
    /** Lets the member publish to the second brand too. */
    assignSecondBrand: () =>
      world.seed('memberBrand', {
        id: 'brand-2',
        memberId: 'member-1',
        organizationId: ORG,
      }),
    /** The targets of every release, as stored. */
    posts: () => world.rows('post'),
    releases: () => world.rows('postGroup'),
    service,
    world,
  };
}

type Deliveries = ReturnType<typeof createDeliveries>;

const deliver = (
  deliveries: Deliveries,
  credentialId: string,
  dto: Record<string, unknown> = {},
  context: Parameters<LongFormDeliveriesService['deliverArticle']>[0] = ctx,
) =>
  deliveries.service.deliverArticle(context, 'article-1', {
    credentialId,
    ...dto,
  });

const send = (
  deliveries: Deliveries,
  mode: 'send' | 'draft' | 'schedule',
  scheduledDate?: string,
  credentialId = 'beehiiv',
) =>
  deliveries.service.deliverNewsletter(ctx, 'newsletter-1', {
    credentialId,
    mode,
    scheduledDate,
  });

const expectNothingQueued = (deliveries: Deliveries) => {
  expect(deliveries.releases()).toEqual([]);
  expect(deliveries.posts()).toEqual([]);
  expect(deliveries.world.jobs).toEqual([]);
};

describe('LongFormDeliveriesService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('delivering an article', () => {
    it('queues one post for the account, linked to the article, and marks it published', async () => {
      const deliveries = createDeliveries();
      const article = deliveries.addArticle();

      const release = await deliver(deliveries, 'ghost');

      expect(release.status).toBe(ReleaseStatus.SCHEDULED);
      expect(deliveries.releases()).toHaveLength(1);
      expect(deliveries.posts()).toEqual([
        expect.objectContaining({
          brandId: 'brand-1',
          credentialId: 'ghost',
          description: BODY,
          entityArticleId: 'article-1',
          organizationId: ORG,
        }),
      ]);
      expect(deliveries.world.jobs).toHaveLength(1);
      expect(article.status).toBe(ArticleStatus.PUBLISHED);
    });

    it.each(['wordpress', 'medium', 'devto'])(
      'accepts a connected %s account',
      async (account) => {
        const deliveries = createDeliveries();
        deliveries.addArticle();

        await deliver(deliveries, account);

        expect(deliveries.posts()).toEqual([
          expect.objectContaining({ credentialId: account }),
        ]);
      },
    );

    it('returns the queued release for a repeated delivery instead of publishing twice', async () => {
      const deliveries = createDeliveries();
      deliveries.addArticle({ status: ArticleStatus.PUBLISHED });

      const first = await deliver(deliveries, 'ghost');
      const second = await deliver(deliveries, 'ghost');

      expect(second.id).toBe(first.id);
      expect(deliveries.releases()).toHaveLength(1);
      expect(deliveries.world.jobs).toHaveLength(1);
    });

    it('sends only the preview and a link for a paid article', async () => {
      const deliveries = createDeliveries();
      deliveries.addArticle({
        accessLevel: 'paid',
        content: '<p>Free opening.</p><p>Second part.</p><p>Paid secret.</p>',
      });

      await deliver(deliveries, 'ghost');

      expect(deliveries.posts()[0].description).toBe(
        '<p>Free opening.</p><p><a href="https://genfeed.ai/@acme/articles/launch-notes">Read the full article on Genfeed</a></p>',
      );
    });

    it('publishes an X article with its cover image', async () => {
      const deliveries = createDeliveries();
      deliveries.addArticle({
        coverImageUrl: 'https://cdn.example.com/x-cover.png',
      });

      await deliver(deliveries, 'x');

      expect(JSON.stringify(deliveries.posts()[0])).toContain(
        '"postFormat":"article"',
      );
      expect(JSON.stringify(deliveries.posts()[0])).toContain(
        '"coverImageUrl":"https://cdn.example.com/x-cover.png"',
      );
      expect(deliveries.world.jobs).toHaveLength(1);
    });

    it('schedules for later without publishing now', async () => {
      const deliveries = createDeliveries();
      const article = deliveries.addArticle();

      const release = await deliver(deliveries, 'x', {
        mode: 'schedule',
        scheduledDate: LATER,
      });

      expect(release.status).toBe(ReleaseStatus.SCHEDULED);
      expect(deliveries.posts()[0].scheduledDate).toEqual(new Date(LATER));
      expect(article.status).toBe(ArticleStatus.DRAFT);
    });

    it.each([
      ['Dev.to', 'devto'],
      ['X', 'x'],
    ])(
      'asks %s for a provider draft and leaves the article unpublished',
      async (_name, account) => {
        const deliveries = createDeliveries();
        const article = deliveries.addArticle();

        await deliver(deliveries, account, { mode: 'draft' });

        expect(JSON.stringify(deliveries.posts()[0])).toContain(
          '"saveAsDraft":true',
        );
        expect(deliveries.world.jobs).toHaveLength(1);
        expect(article.status).toBe(ArticleStatus.DRAFT);
      },
    );

    it.each([
      ['a newsletter account', 'beehiiv', 400],
      ['an account of another brand', 'ghost-2', 404],
      ['an unknown account', 'nowhere', 404],
    ])('refuses %s', async (_name, account, status) => {
      const deliveries = createDeliveries();
      const article = deliveries.addArticle();

      await expect(deliver(deliveries, account)).rejects.toMatchObject({
        status,
      });

      expectNothingQueued(deliveries);
      expect(article.status).toBe(ArticleStatus.DRAFT);
    });

    it.each(['publish', 'schedule'])(
      'checks the article reads well before a %s',
      async (mode) => {
        const deliveries = createDeliveries();
        deliveries.addArticle({ content: 'word '.repeat(401) });

        await expect(
          deliver(deliveries, 'ghost', { mode, scheduledDate: LATER }),
        ).rejects.toThrow(/H2/);

        expectNothingQueued(deliveries);
      },
    );

    it('refuses an article without content', async () => {
      const deliveries = createDeliveries();
      deliveries.addArticle({ content: '   ' });

      await expect(deliver(deliveries, 'ghost')).rejects.toThrow(
        'Article must have content before it can be delivered',
      );

      expectNothingQueued(deliveries);
    });

    it('refuses to schedule in the past', async () => {
      const deliveries = createDeliveries();
      deliveries.addArticle();

      await expect(
        deliver(deliveries, 'x', {
          mode: 'schedule',
          scheduledDate: '2020-01-01T00:00:00.000Z',
        }),
      ).rejects.toThrow('Choose a future publish time');

      expectNothingQueued(deliveries);
    });

    it.each([
      ['of another organization', { organizationId: 'org-2' }],
      ['that a teammate keeps private', { userId: 'user-2' }],
    ])('answers 404 for an article %s', async (_name, values) => {
      const deliveries = createDeliveries();
      deliveries.addArticle(values);

      await expect(deliver(deliveries, 'ghost')).rejects.toMatchObject({
        status: 404,
      });

      expectNothingQueued(deliveries);
    });

    it("delivers a teammate's article that the organization shares", async () => {
      const deliveries = createDeliveries();
      deliveries.addArticle({
        scope: 'ORGANIZATION',
        status: ArticleStatus.PUBLISHED,
        userId: 'user-2',
      });

      await deliver(deliveries, 'ghost');

      expect(deliveries.world.jobs).toHaveLength(1);
    });

    it('delivers an article of a named brand that is not the active one', async () => {
      const deliveries = createDeliveries();
      const article = deliveries.addArticle({ brandId: 'brand-2' });
      deliveries.assignSecondBrand();

      await deliver(deliveries, 'ghost-2', { brandId: 'brand-2' });

      expect(deliveries.posts()).toEqual([
        expect.objectContaining({ brandId: 'brand-2' }),
      ]);
      expect(article.status).toBe(ArticleStatus.PUBLISHED);
    });

    it('refuses a hosted member who is not assigned to the brand', async () => {
      vi.stubEnv('GENFEED_CLOUD', 'true');
      const deliveries = createDeliveries();
      deliveries.addArticle({ brandId: 'brand-2' });

      await expect(
        deliver(deliveries, 'ghost-2', { brandId: 'brand-2' }),
      ).rejects.toMatchObject({ status: 403 });

      expectNothingQueued(deliveries);
    });

    it('reads a brand of another organization as not found', async () => {
      const deliveries = createDeliveries();
      deliveries.addArticle();

      await expect(
        deliver(deliveries, 'ghost', { brandId: 'brand-foreign' }),
      ).rejects.toThrow('brand-foreign');

      expectNothingQueued(deliveries);
    });

    it('refuses a brand outside the ones the API key is limited to', async () => {
      const deliveries = createDeliveries();
      deliveries.addArticle({ brandId: 'brand-2' });
      deliveries.assignSecondBrand();

      await expect(
        deliver(
          deliveries,
          'ghost-2',
          { brandId: 'brand-2' },
          { ...ctx, allowedBrandIds: ['brand-1'] },
        ),
      ).rejects.toMatchObject({ status: 404 });

      expectNothingQueued(deliveries);
    });
  });

  describe('delivering a newsletter', () => {
    it('sends the rendered issue now and publishes it in the workspace', async () => {
      const deliveries = createDeliveries();
      const newsletter = deliveries.addNewsletter();

      await send(deliveries, 'send');

      expect(deliveries.posts()).toEqual([
        expect.objectContaining({
          credentialId: 'beehiiv',
          description: expect.stringContaining('<strong>readers</strong>'),
          entityNewsletterId: 'newsletter-1',
        }),
      ]);
      expect(JSON.stringify(deliveries.posts()[0])).toContain(
        '"providerStatus":"confirmed"',
      );
      expect(deliveries.world.jobs).toHaveLength(1);
      expect(newsletter.status).toBe('published');
    });

    it('asks Beehiiv for a draft now and leaves the newsletter unpublished', async () => {
      const deliveries = createDeliveries();
      const newsletter = deliveries.addNewsletter();

      await send(deliveries, 'draft');

      expect(JSON.stringify(deliveries.posts()[0])).toContain(
        '"providerStatus":"draft"',
      );
      expect(deliveries.world.jobs).toHaveLength(1);
      expect(newsletter.status).toBe('approved');
    });

    it('schedules the send and records the send time', async () => {
      const deliveries = createDeliveries();
      const newsletter = deliveries.addNewsletter();

      await send(deliveries, 'schedule', LATER);

      expect(deliveries.posts()[0].scheduledDate).toEqual(new Date(LATER));
      expect(newsletter).toMatchObject({
        scheduledFor: new Date(LATER),
        status: 'approved',
      });
    });

    it.each([
      [
        'a time in the past',
        {},
        '2020-01-01T00:00:00.000Z',
        'beehiiv',
        'Choose a future send time to schedule the newsletter.',
      ],
      [
        'a blog account',
        {},
        LATER,
        'ghost',
        'Choose a connected Beehiiv publication of this brand.',
      ],
      [
        'an issue without content',
        { content: ' ' },
        LATER,
        'beehiiv',
        'Newsletter must have content before it can be delivered',
      ],
      [
        'an issue without a brand',
        { brandId: null },
        LATER,
        'beehiiv',
        'Newsletter must belong to a brand before it can be delivered',
      ],
    ])('refuses %s', async (_name, values, when, account, message) => {
      const deliveries = createDeliveries();
      deliveries.addNewsletter(values);

      await expect(send(deliveries, 'schedule', when, account)).rejects.toThrow(
        message,
      );

      expectNothingQueued(deliveries);
    });

    it('answers 404 for a newsletter of another organization', async () => {
      const deliveries = createDeliveries();
      deliveries.addNewsletter({ organizationId: 'org-2' });

      await expect(send(deliveries, 'send')).rejects.toMatchObject({
        status: 404,
      });

      expectNothingQueued(deliveries);
    });
  });

  describe('listing deliveries', () => {
    const readScope = {
      brandId: 'brand-1',
      organizationId: ORG,
      ownerUserId: MEMBER,
    };

    it('lists the targets of every release of the article', async () => {
      const deliveries = createDeliveries();
      deliveries.addArticle();
      await deliver(deliveries, 'ghost');
      await deliver(deliveries, 'medium');

      const targets = await deliveries.service.listArticleDeliveries(
        readScope,
        'article-1',
      );

      expect(targets.map(({ credentialId }) => credentialId).sort()).toEqual([
        'ghost',
        'medium',
      ]);
    });

    it('lists the targets of a newsletter', async () => {
      const deliveries = createDeliveries();
      deliveries.addNewsletter();
      await send(deliveries, 'send');

      await expect(
        deliveries.service.listNewsletterDeliveries(ORG, 'newsletter-1'),
      ).resolves.toEqual([
        expect.objectContaining({ credentialId: 'beehiiv' }),
      ]);
    });

    it('hides the deliveries of a private article of a teammate', async () => {
      const deliveries = createDeliveries();
      deliveries.addArticle({ userId: 'user-2' });

      await expect(
        deliveries.service.listArticleDeliveries(readScope, 'article-1'),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('lets an organization override read without the ownership filter', async () => {
      const deliveries = createDeliveries();
      deliveries.addArticle({ userId: 'user-2' });

      await expect(
        deliveries.service.listArticleDeliveries(
          { organizationId: ORG },
          'article-1',
        ),
      ).resolves.toEqual([]);
    });

    it.each(['article', 'newsletter'])(
      'answers 404 for the %s of another organization',
      async (kind) => {
        const deliveries = createDeliveries();
        deliveries.addArticle({ organizationId: 'org-2' });
        deliveries.addNewsletter({ organizationId: 'org-2' });

        await expect(
          kind === 'article'
            ? deliveries.service.listArticleDeliveries(
                { organizationId: ORG },
                'article-1',
              )
            : deliveries.service.listNewsletterDeliveries(ORG, 'newsletter-1'),
        ).rejects.toMatchObject({ status: 404 });
      },
    );
  });
});
