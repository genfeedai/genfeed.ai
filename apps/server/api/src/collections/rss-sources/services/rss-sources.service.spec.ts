import {
  MEMBER,
  NOW,
  ORG,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import type { RssSourcesQueryDto } from '@api/collections/rss-sources/dto/rss-sources-query.dto';
import type { UpdateRssSourceDto } from '@api/collections/rss-sources/dto/update-rss-source.dto';
import {
  createRssSourcesWorld,
  entry,
  FEED,
  OTHER_ORG,
  type RssSourcesWorld,
  rss,
  SCOPE,
  sourceBody,
} from '@api/collections/rss-sources/services/rss-sources.world.testing';
import { MAX_FOR_EACH_ITEMS } from '@api/collections/workflows/system-workflow-for-each.util';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  PublishApprovalStatus,
  ReleaseStatus,
  RssApprovalMode,
  RssFeedItemStatus,
  RssImportPolicy,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { BadRequestException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const web = vi.hoisted(() => ({
  pages: new Map<string, () => Response>(),
}));
// The guard is the real one for an address it refuses by its spelling.
vi.mock('@libs/security/destination-guard', async (original) => {
  const guard =
    await original<typeof import('@libs/security/destination-guard')>();
  return {
    ...guard,
    safeFetch: async (url: string, init: RequestInit) => {
      if (guard.isBlockedLiteralHost(new URL(url).hostname))
        return guard.safeFetch(url, init);
      const page = web.pages.get(url);
      if (!page) throw new Error(`No page at ${url}`);
      return page();
    },
  };
});

const { APPROVAL, AUTO } = RssApprovalMode;
const { DRAFT, PUBLISH_NOW, SCHEDULED } = RssImportPolicy;
const { FAILED, IMPORTED, SKIPPED } = RssFeedItemStatus;
const IN_FIVE_MINUTES = new Date(NOW.getTime() + 5 * 60 * 1000);
const OTHER_SCOPE = { organizationId: OTHER_ORG, userId: 'owner-2' };
const MAX_FEED_BYTES = 5 * 1024 * 1024;

describe('RssSourcesService', () => {
  let world: RssSourcesWorld;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    web.pages.clear();
    world = createRssSourcesWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const publish = (xml: string, url = FEED, status = 200) =>
    web.pages.set(url, () => new Response(xml, { status }));
  const poll = async (source: Row, scope: Row = {}) => {
    await world.workflows.enqueueSource({
      ...SCOPE,
      sourceId: String(source.id),
      ...scope,
    });
    await world.runQueued();
  };
  const sweep = async () => {
    await world.workflows.enqueueSweep();
    await world.runQueued();
  };
  /** A second organization with its own brand, channel and owner. */
  const addOtherOrganization = () => {
    world.seed('organization', { id: OTHER_ORG, userId: 'owner-2' });
    world.seed('organizationSetting', { organizationId: OTHER_ORG });
    world.seed('subscription', { organizationId: OTHER_ORG, status: 'ACTIVE' });
    world.seed('brand', { id: 'brand-2', organizationId: OTHER_ORG });
    world.connect('cred-other', {
      brandId: 'brand-2',
      organizationId: OTHER_ORG,
    });
  };
  const followElsewhere = async (columns: Row = {}) => {
    const { id } = await world.sources.createScoped(
      sourceBody({
        brandId: 'brand-2',
        targetChannels: [
          { credentialId: 'cred-other', platform: CredentialPlatform.TWITTER },
        ],
        ...columns,
      }),
      OTHER_SCOPE,
    );
    return world.row('rssSource', id);
  };
  const items = () => world.rows('rssFeedItem');
  const statuses = () => items().map(({ guid, status }) => [guid, status]);
  const titles = () => world.rows('postGroup').map(({ title }) => title);

  describe('managing sources', () => {
    it('adds a source that keeps its items as drafts until told otherwise', async () => {
      const added = await world.sources.createScoped(sourceBody(), SCOPE);

      expect(added).toMatchObject({
        approvalMode: APPROVAL,
        brandId: 'brand-1',
        feedUrl: FEED,
        importPolicy: DRAFT,
        isEnabled: true,
        label: 'Industry feed',
        lastPolledAt: null,
        organizationId: ORG,
        targetChannels: [
          { credentialId: 'cred-x', platform: CredentialPlatform.TWITTER },
        ],
        timezone: 'UTC',
        userId: MEMBER,
      });
      expect(await world.sources.findOneScoped(added.id, SCOPE)).toEqual(added);
    });

    it('stores every setting the person chose', async () => {
      world.seed('brand', { id: 'brand-b', organizationId: ORG });
      const chosen = {
        approvalMode: AUTO,
        brandId: 'brand-b',
        importPolicy: SCHEDULED,
        isEnabled: false,
        timezone: 'Europe/Paris',
      };

      expect(
        await world.sources.createScoped(sourceBody(chosen), SCOPE),
      ).toMatchObject(chosen);
    });

    it.each<[string, Row]>([
      ['no channel', { targetChannels: [] }],
      ['no feed address', { feedUrl: 'not an address' }],
      ['no name', { label: '' }],
    ])('refuses a source with %s', async (_what, columns) => {
      await expect(world.follow(columns)).rejects.toMatchObject({
        response: { detail: expect.any(String), title: expect.any(String) },
      });
      expect(world.rows('rssSource')).toEqual([]);
    });

    it("refuses another organization's brand, in a new source and in an edit", async () => {
      addOtherOrganization();
      const missing = "Brand with identifier 'brand-2' not found";
      await expect(world.follow({ brandId: 'brand-2' })).rejects.toThrow(
        missing,
      );
      expect(world.rows('rssSource')).toEqual([]);

      const source = await world.follow();
      await expect(
        world.sources.updateScoped(
          String(source.id),
          { brandId: 'brand-2', label: 'Moved' },
          SCOPE,
        ),
      ).rejects.toThrow(missing);
      expect(source).toMatchObject({
        brandId: 'brand-1',
        label: 'Industry feed',
      });
    });

    it('leaves every setting an edit does not name', async () => {
      const source = await world.follow({
        approvalMode: AUTO,
        importPolicy: PUBLISH_NOW,
        isEnabled: false,
        timezone: 'Europe/Paris',
      });
      const { brandId, feedUrl, targetChannels } = structuredClone(source);

      const edited = await world.sources.updateScoped(
        String(source.id),
        { label: 'Renamed' },
        SCOPE,
      );

      const expected = {
        approvalMode: AUTO,
        brandId,
        feedUrl,
        importPolicy: PUBLISH_NOW,
        isEnabled: false,
        label: 'Renamed',
        targetChannels,
        timezone: 'Europe/Paris',
      };
      expect(edited).toMatchObject(expected);
      expect(source).toMatchObject(expected);
    });

    it('stores each setting an edit names', async () => {
      world.seed('brand', { id: 'brand-b', organizationId: ORG });
      const source = await world.follow();
      const edit: UpdateRssSourceDto = {
        approvalMode: AUTO,
        brandId: 'brand-b',
        feedUrl: 'https://example.com/other.xml',
        importPolicy: PUBLISH_NOW,
        isEnabled: false,
        targetChannels: [
          { credentialId: 'cred-b', platform: CredentialPlatform.LINKEDIN },
        ],
        timezone: 'Europe/Paris',
      };

      expect(
        await world.sources.updateScoped(String(source.id), edit, SCOPE),
      ).toMatchObject(edit);
      expect(source).toMatchObject(edit);
    });

    it('lists the newest first, page by page, without deleted or foreign ones', async () => {
      addOtherOrganization();
      await followElsewhere({ label: 'Foreign' });
      for (const label of ['One', 'Two', 'Three', 'Gone']) {
        vi.setSystemTime(Date.now() + 1000);
        await world.follow({ label });
      }
      const [, , , , gone] = world.rows('rssSource');
      await world.sources.removeScoped(String(gone.id), SCOPE);
      const list = async (query: Partial<RssSourcesQueryDto> = {}) => {
        const { docs, ...rest } = await world.sources.findAllScoped(
          SCOPE,
          query as RssSourcesQueryDto,
        );
        return { ...rest, labels: docs.map(({ label }) => label) };
      };

      expect(await list()).toEqual({
        labels: ['Three', 'Two', 'One'],
        limit: 10,
        page: 1,
        pages: 1,
        total: 3,
      });
      expect((await list({ limit: 2 })).labels).toEqual(['Three', 'Two']);
      expect(await list({ limit: 2, page: 2 })).toEqual({
        labels: ['One'],
        limit: 2,
        page: 2,
        pages: 2,
        total: 3,
      });
      expect(await list({ limit: 1000, page: 0 })).toMatchObject({
        limit: 100,
        page: 1,
      });
      expect(await list({ label: 'Nothing' })).toMatchObject({
        labels: [],
        pages: 1,
        total: 0,
      });
    });

    it('filters the list by brand, name and whether a source is on', async () => {
      world.seed('brand', { id: 'brand-b', organizationId: ORG });
      await world.follow({ label: 'Off', isEnabled: false });
      await world.follow({ label: 'B', brandId: 'brand-b' });
      const labels = async (query: Partial<RssSourcesQueryDto>) =>
        (
          await world.sources.findAllScoped(SCOPE, query as RssSourcesQueryDto)
        ).docs.map(({ label }) => label);

      expect(await labels({ brandId: 'brand-b' })).toEqual(['B']);
      expect(await labels({ isEnabled: false })).toEqual(['Off']);
      expect(await labels({ isEnabled: true })).toEqual(['B']);
      expect(await labels({ label: 'Off' })).toEqual(['Off']);
    });

    it("cannot read, edit, delete or poll another organization's source", async () => {
      addOtherOrganization();
      const foreign = await followElsewhere();
      const before = structuredClone(foreign);
      const id = String(foreign.id);
      publish(rss(entry('a')));
      const missing = `RSS source with identifier '${id}' not found`;

      for (const attempt of [
        () => world.sources.findOneScoped(id, SCOPE),
        () => world.sources.updateScoped(id, { label: 'Taken' }, SCOPE),
        () => world.sources.removeScoped(id, SCOPE),
        () => poll(foreign),
      ])
        await expect(attempt()).rejects.toThrow(missing);
      expect(foreign).toEqual(before);
      expect(items()).toEqual([]);
    });

    it('no longer finds a deleted source, even for a poll already queued', async () => {
      const source = await world.follow();
      const id = String(source.id);
      publish(rss(entry('a')));
      await world.workflows.enqueueSource({ ...SCOPE, sourceId: id });
      await world.sources.removeScoped(id, SCOPE);
      const missing = `RSS source with identifier '${id}' not found`;

      await expect(world.sources.findOneScoped(id, SCOPE)).rejects.toThrow(
        missing,
      );
      await expect(world.runQueued()).rejects.toThrow(missing);
      expect(items()).toEqual([]);
    });

    it('needs an organization to find a source', async () => {
      const source = await world.follow();
      await expect(
        world.sources.findOneScoped(String(source.id), {
          organizationId: '',
          userId: MEMBER,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('importing a feed', () => {
    describe('that has more entries than one poll takes', () => {
      const guids = (count: number) =>
        Array.from({ length: count }, (_, index) => `entry-${index}`);

      it('takes the first 500 and gets to the rest with the next poll', async () => {
        const source = await world.follow();
        const feed = guids(501);
        publish(rss(...feed.map((guid) => entry(guid))));

        await poll(source);

        expect(statuses()).toEqual(
          feed.slice(0, 500).map((guid) => [guid, IMPORTED]),
        );
        expect(source).toMatchObject({
          failedCount: 0,
          importedCount: 500,
          lastError: null,
          lastPolledAt: NOW,
        });

        await poll(source);

        expect(statuses()).toEqual(feed.map((guid) => [guid, IMPORTED]));
        expect(source).toMatchObject({ failedCount: 0, importedCount: 501 });
      });

      it('finds what is new behind everything it imported before', async () => {
        const source = await world.follow();
        const known = guids(1_000);
        for (const guid of known)
          world.seed('rssFeedItem', {
            guid,
            organizationId: ORG,
            rssSourceId: source.id,
            status: IMPORTED,
          });
        publish(rss(...[...known, 'late'].map((guid) => entry(guid))));

        await poll(source);

        expect(titles()).toEqual(['Title late']);
        expect(source).toMatchObject({ failedCount: 0, importedCount: 1 });
      });

      describe('and may send entries out by itself', () => {
        const hoursAgo = (hours: number) =>
          new Date(NOW.getTime() - hours * 60 * 60 * 1000);
        const dated = (guid: string, hours: number) =>
          entry(guid, `<pubDate>${hoursAgo(hours).toUTCString()}</pubDate>`);
        /** A source with 500 imported entries, and the feed that holds them. */
        const followLongFeed = async (columns: Row, lastPolledAt: unknown) => {
          const source = await world.follow({ approvalMode: AUTO, ...columns });
          source.lastPolledAt = lastPolledAt;
          for (const guid of guids(500))
            world.seed('rssFeedItem', {
              guid,
              organizationId: ORG,
              rssSourceId: source.id,
              status: IMPORTED,
            });
          return source;
        };
        const known = () => guids(500).map((guid) => entry(guid));
        /** The entries that wait for a person, and those that do not. */
        const outcome = () => {
          const states = world
            .rows('post')
            .map(({ label, targetExecutionState }) => [
              label,
              targetExecutionState === TargetExecutionState.DRAFT,
            ]);
          return {
            drafts: states.filter(([, isDraft]) => isDraft).map(([id]) => id),
            sent: states.filter(([, isDraft]) => !isDraft).map(([id]) => id),
          };
        };

        it.each<[string, RssImportPolicy, Date | null, string[]]>([
          ['polled an hour ago', PUBLISH_NOW, hoursAgo(1), ['Title new']],
          ['polled an hour ago', SCHEDULED, hoursAgo(1), ['Title new']],
          [
            'last polled a week ago',
            PUBLISH_NOW,
            hoursAgo(7 * 24),
            ['Title new', 'Title recent'],
          ],
          ['never polled', PUBLISH_NOW, null, []],
          ['never polled', SCHEDULED, null, []],
        ])(
          'keeps its old entries as drafts when %s (%s)',
          async (_when, importPolicy, lastPolledAt, sent) => {
            const source = await followLongFeed({ importPolicy }, lastPolledAt);
            publish(
              rss(
                dated('new', 0.5),
                dated('recent', 2),
                dated('old', 25),
                entry('undated'),
                ...known(),
              ),
            );
            await poll(source);

            const all = ['new', 'recent', 'old', 'undated'].map(
              (guid) => `Title ${guid}`,
            );
            expect(outcome()).toEqual({
              drafts: all.filter((title) => !sent.includes(title)),
              sent,
            });
            expect(world.jobs).toHaveLength(
              importPolicy === PUBLISH_NOW ? sent.length : 0,
            );
            expect(source).toMatchObject({ failedCount: 0, importPolicy });
          },
        );

        it('does not take an old entry that was edited for a new one', async () => {
          const source = await followLongFeed(
            { importPolicy: PUBLISH_NOW },
            hoursAgo(1),
          );
          const atom = ['edited', ...guids(500)].map(
            (guid) =>
              `<entry><title>Title ${guid}</title><id>${guid}</id>` +
              `<updated>${hoursAgo(0.5).toISOString()}</updated>` +
              `<published>${hoursAgo(48).toISOString()}</published></entry>`,
          );
          publish(
            `<feed xmlns="http://www.w3.org/2005/Atom">${atom.join('')}</feed>`,
          );
          await poll(source);

          expect(outcome()).toEqual({ drafts: ['Title edited'], sent: [] });
          expect(world.jobs).toEqual([]);
        });
      });
    });

    it('makes one draft per entry, for a person to approve', async () => {
      const source = await world.follow();
      publish(
        rss(
          entry(
            'a',
            '<pubDate>Wed, 01 Jul 2026 10:00:00 GMT</pubDate>' +
              '<enclosure url="https://example.com/a.png"/>',
          ),
          entry('b'),
        ),
      );

      await poll(source);

      const [release] = world.rows('postGroup');
      expect(titles()).toEqual(['Title a', 'Title b']);
      expect(items()).toMatchObject([
        {
          brandId: 'brand-1',
          error: null,
          guid: 'a',
          imageUrl: 'https://example.com/a.png',
          organizationId: ORG,
          postGroupId: release.id,
          publishedAt: new Date('2026-07-01T10:00:00.000Z'),
          rssSourceId: source.id,
          status: IMPORTED,
          summary: 'Summary a',
          title: 'Title a',
          url: 'https://example.com/a',
          userId: MEMBER,
        },
        { guid: 'b', publishedAt: null, status: IMPORTED },
      ]);
      expect(release).toMatchObject({
        baseContent: 'Summary a\n\nhttps://example.com/a',
        brandId: 'brand-1',
        organizationId: ORG,
        ownerId: MEMBER,
        rssFeedItemId: items()[0].id,
        rssSourceId: source.id,
        status: ReleaseStatus.DRAFT,
      });
      expect(world.rows('post')).toMatchObject(
        ['a', 'b'].map((id) => ({
          credentialId: 'cred-x',
          description: `Summary ${id}\n\nhttps://example.com/${id}`,
          platform: CredentialPlatform.TWITTER,
          scheduledDate: null,
          source: 'rss',
          targetExecutionState: TargetExecutionState.DRAFT,
        })),
      );
      expect(world.jobs).toEqual([]);
      expect(
        await world.sources.findOneScoped(String(source.id), SCOPE),
      ).toMatchObject({
        failedCount: 0,
        importedCount: 2,
        lastError: null,
        lastPolledAt: NOW,
        skippedCount: 0,
      });
    });

    it('imports only what is new the next time', async () => {
      const source = await world.follow();
      publish(rss(entry('a')));
      await poll(source);
      publish(rss(entry('b'), entry('a')));
      await poll(source);

      expect(titles()).toEqual(['Title a', 'Title b']);
      expect(statuses()).toEqual([
        ['a', IMPORTED],
        ['b', IMPORTED],
      ]);
      expect(source).toMatchObject({
        failedCount: 0,
        importedCount: 2,
        skippedCount: 1,
      });
    });

    it('imports the same entry once for each source that has it', async () => {
      publish(rss(entry('a')));
      await poll(await world.follow());
      await poll(await world.follow({ label: 'Again' }));

      expect(titles()).toEqual(['Title a', 'Title a']);
    });

    it('reads Atom feeds too', async () => {
      const source = await world.follow();
      publish(
        '<feed><entry><title>Atom</title><id>tag:1</id>' +
          '<link href="https://example.com/atom"/></entry></feed>',
      );
      await poll(source);

      expect(statuses()).toEqual([['tag:1', IMPORTED]]);
      // Without a summary the link is the whole text.
      expect(world.rows('post')[0].description).toBe(
        'https://example.com/atom',
      );
    });

    it('schedules an entry five minutes ahead and approves it', async () => {
      const source = await world.follow({
        approvalMode: AUTO,
        importPolicy: SCHEDULED,
        timezone: 'Europe/Paris',
      });
      publish(rss(entry('a')));
      await poll(source);

      expect(world.rows('postGroup')).toMatchObject([
        {
          scheduledAt: IN_FIVE_MINUTES,
          status: ReleaseStatus.SCHEDULED,
          timezone: 'Europe/Paris',
        },
      ]);
      const [post] = world.rows('post');
      expect(post).toMatchObject({
        scheduledDate: IN_FIVE_MINUTES,
        targetExecutionState: TargetExecutionState.SCHEDULED,
      });
      expect(world.rows('publishApproval')).toMatchObject([
        { postId: post.id, status: PublishApprovalStatus.APPROVED },
      ]);
      expect(world.jobs).toEqual([]);
    });

    it('publishes an entry at once, and only once', async () => {
      const source = await world.follow({
        approvalMode: AUTO,
        importPolicy: PUBLISH_NOW,
      });
      publish(rss(entry('a')));
      // A run that stops here takes the entry up again the next time.
      const seen: unknown[] = [];
      world.world.onEnqueue = () => seen.push(...statuses());
      await poll(source);
      await poll(source);

      expect(seen).toEqual([['a', RssFeedItemStatus.PENDING]]);
      const [post] = world.rows('post');
      expect(world.jobs).toMatchObject([
        { organizationId: ORG, postId: post.id, source: 'publish_now' },
      ]);
      expect(statuses()).toEqual([['a', IMPORTED]]);
    });

    it.each([
      [PUBLISH_NOW, APPROVAL],
      [SCHEDULED, APPROVAL],
      [DRAFT, AUTO],
    ])(
      'sends nothing out by itself with %s and %s',
      async (importPolicy, approvalMode) => {
        const source = await world.follow({ approvalMode, importPolicy });
        publish(rss(entry('a')));
        await poll(source);

        expect(world.rows('postGroup')).toMatchObject([
          { scheduledAt: null, status: ReleaseStatus.DRAFT },
        ]);
        expect(world.rows('publishApproval')).toEqual([]);
        expect(world.jobs).toEqual([]);
      },
    );

    it('makes one post per channel, in their order, with the signature of each', async () => {
      world.connect('cred-linkedin', { platform: CredentialPlatform.LINKEDIN });
      const sign = (id: string, columns: Row = {}) =>
        world.seed('postingSignature', {
          body: `Signed ${id}`,
          id,
          isEnabled: true,
          organizationId: ORG,
          platforms: [],
          ...columns,
        });
      sign('on');
      sign('off', { isEnabled: false });
      sign('foreign', { organizationId: OTHER_ORG });
      const channel = (signatureId?: string, columns: Row = {}) => ({
        credentialId: 'cred-x',
        platform: CredentialPlatform.TWITTER,
        ...(signatureId ? { signatureId } : {}),
        ...columns,
      });
      const source = await world.follow({
        targetChannels: [
          channel('on', {
            credentialId: 'cred-linkedin',
            platform: CredentialPlatform.LINKEDIN,
          }),
          channel('off'),
          channel('foreign'),
          channel(),
        ],
      });
      publish(rss(entry('a')));
      await poll(source);

      expect(
        world
          .rows('post')
          .map(({ order, platform, targetAttachments }) => [
            order,
            platform,
            targetAttachments,
          ]),
      ).toEqual([
        [
          0,
          CredentialPlatform.LINKEDIN,
          [
            {
              body: 'Signed on',
              kind: 'signature',
              order: 0,
              platform: CredentialPlatform.LINKEDIN,
            },
          ],
        ],
        [1, CredentialPlatform.TWITTER, []],
        [2, CredentialPlatform.TWITTER, []],
        [3, CredentialPlatform.TWITTER, []],
      ]);
    });

    it('skips the entries when no channel can be posted to', async () => {
      const source = await world.follow({
        targetChannels: [{ credentialId: 'cred-x', platform: 'myspace' }],
      });
      publish(rss(entry('a')));
      await poll(source);

      expect(items()).toMatchObject([
        { error: 'No valid target channels.', guid: 'a', status: SKIPPED },
      ]);
      expect(world.rows('postGroup')).toEqual([]);
    });

    it('keeps an entry that could not go out, and sends it once it can', async () => {
      const source = await world.follow({
        approvalMode: AUTO,
        importPolicy: PUBLISH_NOW,
      });
      const channel = world.row('credential', 'cred-x');
      const { accessTokenExpiry } = channel;
      channel.accessTokenExpiry = new Date('2026-07-01T00:00:00.000Z');
      publish(rss(entry('a')));

      await poll(source);
      const reason = expect.stringContaining('credential is expired');
      expect(items()).toMatchObject([
        { error: reason, postGroupId: null, status: FAILED },
      ]);
      expect(source).toMatchObject({
        failedCount: 1,
        importedCount: 0,
        lastError: reason,
      });
      expect(world.jobs).toEqual([]);

      channel.accessTokenExpiry = accessTokenExpiry;
      await poll(source);
      expect(titles()).toEqual(['Title a']);
      expect(items()).toMatchObject([
        {
          error: null,
          postGroupId: world.rows('postGroup')[0].id,
          status: IMPORTED,
        },
      ]);
      expect(world.jobs).toHaveLength(1);
      expect(source).toMatchObject({
        failedCount: 1,
        importedCount: 1,
        lastError: null,
      });
    });

    describe('when an entry goes wrong', () => {
      const publishing = { approvalMode: AUTO, importPolicy: PUBLISH_NOW };
      const {
        FAILED: UNDELIVERED,
        PUBLISHED,
        ...states
      } = TargetExecutionState;
      /** The brand policy refuses the posts it is given, until told otherwise. */
      const refuse = (isRefused: (post: Row) => boolean) => {
        world.world.onPolicyCheck = async (post) => {
          if (isRefused(post)) throw new BadRequestException('Needs approval.');
        };
      };
      const sent = () => world.jobs.map(({ postId }) => postId);
      const postOf = (id: string) =>
        world
          .rows('post')
          .find(({ description }) => String(description).endsWith(`/${id}`));

      it('imports the rest, and sends only what was held back the next time', async () => {
        const source = await world.follow(publishing);
        const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
        publish(rss(...ids.map((id) => entry(id))));
        refuse(({ description }) => String(description).endsWith('/b'));

        await poll(source);

        const sentFirst = ids.filter((id) => id !== 'b');
        expect(statuses()).toEqual(
          ids.map((id) => [id, id === 'b' ? FAILED : IMPORTED]),
        );
        expect(sent().sort()).toEqual(
          sentFirst.map((id) => postOf(id)?.id).sort(),
        );
        expect(source).toMatchObject({
          failedCount: 1,
          importedCount: 5,
          lastError: expect.stringContaining('Needs approval.'),
          lastPolledAt: NOW,
        });

        refuse(() => false);
        await poll(source);

        expect(sent().slice(sentFirst.length)).toEqual([postOf('b')?.id]);
        expect(source).toMatchObject({
          failedCount: 1,
          importedCount: 6,
          lastError: null,
          skippedCount: 5,
        });
      });

      it('sends the post of a refused channel later, and no other one again', async () => {
        world.connect('cred-linkedin', {
          platform: CredentialPlatform.LINKEDIN,
        });
        world.connect('cred-threads', {
          platform: CredentialPlatform.THREADS,
        });
        const source = await world.follow({
          ...publishing,
          targetChannels: [
            { credentialId: 'cred-x', platform: CredentialPlatform.TWITTER },
            {
              credentialId: 'cred-linkedin',
              platform: CredentialPlatform.LINKEDIN,
            },
            {
              credentialId: 'cred-threads',
              platform: CredentialPlatform.THREADS,
            },
          ],
        });
        publish(rss(entry('a')));
        refuse(({ platform }) => platform !== CredentialPlatform.TWITTER);
        await poll(source);
        const [x, linkedin, threads] = world.rows('post').map(({ id }) => id);
        expect(sent()).toEqual([x]);

        // One channel stays refused; the other one goes out all the same.
        refuse(({ platform }) => platform === CredentialPlatform.LINKEDIN);
        await poll(source);
        expect(sent()).toEqual([x, threads]);
        expect(statuses()).toEqual([['a', FAILED]]);

        refuse(() => false);
        await poll(source);
        expect(sent()).toEqual([x, threads, linkedin]);
        expect(statuses()).toEqual([['a', IMPORTED]]);
      });

      it.each([states.SCHEDULED, states.PUBLISHING, PUBLISHED, UNDELIVERED])(
        'does not send an entry again that is %s but was not marked as imported',
        async (state) => {
          const source = await world.follow(publishing);
          publish(rss(entry('a')));
          vi.spyOn(world.prisma.rssFeedItem, 'update').mockRejectedValueOnce(
            new Error('Connection lost'),
          );
          await poll(source);
          expect(statuses()).toEqual([['a', RssFeedItemStatus.PENDING]]);
          expect(source.lastError).toContain('Connection lost');
          const [post] = world.rows('post');
          post.targetExecutionState = state;

          await poll(source);

          expect(sent()).toEqual([post.id]);
          expect(post.targetExecutionState).toBe(state);
          expect(statuses()).toEqual([['a', IMPORTED]]);
        },
      );
    });
  });

  describe('a feed that cannot be read', () => {
    it.each<[string, Row, () => void, string]>([
      ['answers an error', {}, () => publish('', FEED, 502), 'status 502'],
      [
        'is on a private address',
        { feedUrl: 'http://127.0.0.1/feed.xml' },
        () => undefined,
        'private or reserved address',
      ],
      [
        'is larger than 5 MB',
        {},
        () => publish('x'.repeat(MAX_FEED_BYTES + 1)),
        'size limit',
      ],
    ])('is recorded when it %s', async (_how, columns, prepare, reason) => {
      const source = await world.follow(columns);
      prepare();

      await expect(poll(source)).rejects.toThrow(reason);

      expect(source).toMatchObject({
        failedCount: 1,
        importedCount: 0,
        lastError: expect.stringContaining(reason),
        lastPolledAt: NOW,
      });
      expect(items()).toEqual([]);
    });

    it('is no longer marked once it can be read again', async () => {
      const source = await world.follow();
      publish('', FEED, 502);
      await expect(poll(source)).rejects.toThrow();
      // Exactly 5 MB is still read.
      const feed = rss(entry('a'));
      publish(feed + ' '.repeat(MAX_FEED_BYTES - feed.length));
      await poll(source);

      expect(source.lastError).toBeNull();
      expect(statuses()).toEqual([['a', IMPORTED]]);
    });
  });

  describe('the sweep of every source', () => {
    it('queues nothing while no source is on', async () => {
      await world.follow({ isEnabled: false });
      const gone = await world.follow();
      await world.sources.removeScoped(String(gone.id), SCOPE);

      expect(await world.workflows.enqueueSweep()).toBeNull();
      expect(world.queued).toEqual([]);
    });

    it('is one job per quarter of an hour, behind work people wait for', async () => {
      await world.follow();
      const at = (time: string) =>
        world.workflows.enqueueSweep(new Date(`2026-07-08T${time}Z`));

      const first = await at('12:30:00');
      expect(await at('12:44:59')).toBe(first);
      expect(await at('12:45:00')).not.toBe(first);
      expect(world.queued[0]).toMatchObject({
        id: first,
        options: {
          attempts: 3,
          dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        },
      });
    });

    it('imports each source for its own organization', async () => {
      addOtherOrganization();
      await followElsewhere({ feedUrl: 'https://example.com/other.xml' });
      await world.follow();
      await world.follow({ isEnabled: false, label: 'Off' });
      const gone = await world.follow({ label: 'Gone' });
      await world.sources.removeScoped(String(gone.id), SCOPE);
      publish(rss(entry('a')));
      publish(rss(entry('b')), 'https://example.com/other.xml');

      await sweep();

      expect(
        world
          .rows('postGroup')
          .map(({ brandId, organizationId, title }) => [
            title,
            organizationId,
            brandId,
          ])
          .sort(),
      ).toEqual([
        ['Title a', ORG, 'brand-1'],
        ['Title b', OTHER_ORG, 'brand-2'],
      ]);
    });

    it('goes on past a feed that cannot be read', async () => {
      const broken = await world.follow({
        feedUrl: 'https://example.com/broken.xml',
      });
      await world.follow();
      publish('', 'https://example.com/broken.xml', 500);
      publish(rss(entry('a')));

      await sweep();

      expect(titles()).toEqual(['Title a']);
      expect(broken.lastError).toContain('status 500');
    });

    it('reads every feed when there are more than one run can take', async () => {
      publish(rss());
      const first = await world.follow();
      for (let index = 1; index <= MAX_FOR_EACH_ITEMS; index += 1)
        world.seed('rssSource', { ...first, id: `feed-${index}` });
      const unread = () =>
        world.rows('rssSource').filter((row) => row.lastPolledAt === null);
      expect(unread()).toHaveLength(MAX_FOR_EACH_ITEMS + 1);

      await sweep();
      expect(unread()).toHaveLength(1);
      expect(world.queued).toHaveLength(1);

      await world.runQueued();
      expect(unread()).toEqual([]);
      expect(world.queued).toEqual([]);
    });

    it('imports nothing while Publishing is switched off', async () => {
      const source = await world.follow();
      publish(rss(entry('a')));
      world.switchModule('publishing', false);

      await sweep();

      expect(items()).toEqual([]);
      expect(source.lastPolledAt).toBeNull();
    });
  });

  it('runs a poll a person asked for ahead of background work', async () => {
    const source = await world.follow();
    await world.workflows.enqueueSource({
      ...SCOPE,
      sourceId: String(source.id),
    });

    expect(world.queued).toMatchObject([
      {
        input: { organizationId: ORG, userId: MEMBER },
        options: {
          attempts: 3,
          dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
        },
      },
    ]);
  });
});
