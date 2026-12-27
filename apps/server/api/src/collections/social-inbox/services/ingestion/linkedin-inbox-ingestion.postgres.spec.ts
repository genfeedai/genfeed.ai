import { randomUUID } from 'node:crypto';
import { recordExternalPublicationWrite } from '@api/collections/posts/services/post-publication-capture.write';
import { SocialInboxIngestionService } from '@api/collections/social-inbox/services/social-inbox-ingestion.service';
import { LinkedInCommentsService } from '@api/services/integrations/linkedin/services/linkedin-comments.service';
import {
  PostStatus,
  SocialMessageDirection,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { of } from 'rxjs';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

/** A disposable, migrated database, never DATABASE_URL. */
const connectionString = process.env.BRAND_DELETE_SAFETY_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'LinkedIn comment sync on PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const userId = randomUUID();
    const organizationId = randomUUID();
    const brandId = randomUUID();
    const scope = { brandId, organizationId, userId };
    let sequence = 0;
    const nextId = () => `${Date.now()}${String(sequence++).padStart(4, '0')}`;
    /** LinkedIn's list of comments on the post, in its order. */
    let listed: { id: string; isOwn?: boolean; text?: string }[];
    let accountId: string;
    let postId: string;
    let postUrn: string;

    // The real reader, on a stand-in for LinkedIn's own paging.
    const http = {
      get: vi.fn(
        (
          url: string,
          { params }: { params: { count: number; start: number } },
        ) =>
          of({
            data: {
              // A captured reply is kept as a post too; it has no comments.
              elements: (url.includes(encodeURIComponent(postUrn))
                ? listed
                : []
              )
                .slice(params.start, params.start + params.count)
                .map(({ id, isOwn, text }) => ({
                  actor: `urn:li:person:${isOwn ? accountId : 'reader'}`,
                  created: { time: Date.now() },
                  id,
                  message: { text },
                  object: postUrn,
                })),
            },
          }),
      ),
    };
    const linkedIn = new LinkedInCommentsService(
      http as never,
      createMockLogger(),
      async () => 'token',
      async () => ({ accessToken: 'token', authorUrn: 'urn:li:person:brand' }),
    );
    const inbox = new SocialInboxIngestionService(
      asPrismaService(prisma),
      {} as never,
      {} as never,
      {} as never,
      linkedIn as never,
      { emit: vi.fn() } as never,
      { get: () => undefined } as never,
      {} as never,
    );

    const comment = (text?: string) => ({
      id: nextId(),
      isOwn: text === 'own',
      text,
    });
    const sync = (limit = 25) => inbox.ingestLinkedInComments(scope, { limit });
    /** The extension records a reply the brand wrote on LinkedIn itself. */
    const capture = (externalId: string, author?: { externalId: string }) =>
      recordExternalPublicationWrite(
        asPrismaService(prisma),
        {
          author,
          brandId,
          contextUrl: `https://www.linkedin.com/feed/update/${postUrn}/`,
          description: 'our own reply',
          externalId,
          platform: 'linkedin',
          publicationDate: new Date().toISOString(),
          publicationKind: 'reply',
        },
        scope,
      );
    async function stored(direction: SocialMessageDirection) {
      const rows = await prisma.socialMessage.findMany({
        select: { externalMessageId: true },
        where: { direction, isDeleted: false, organizationId, postId },
      });
      return rows.map((row) => row.externalMessageId).sort();
    }

    beforeAll(async () => {
      await prisma.user.create({
        data: { handle: `linkedin-${userId}`, id: userId },
      });
      await prisma.organization.create({
        data: {
          id: organizationId,
          label: 'LinkedIn',
          slug: `l-${organizationId}`,
          userId,
        },
      });
      await prisma.brand.create({
        data: {
          id: brandId,
          label: 'LinkedIn',
          organizationId,
          slug: `l-${brandId}`,
          userId,
        },
      });
    });
    beforeEach(async () => {
      vi.clearAllMocks();
      // One account and one post per test: a sync reads all of an account's posts.
      await prisma.credential.updateMany({
        data: { isConnected: false },
        where: { organizationId },
      });
      accountId = randomUUID();
      const credential = await prisma.credential.create({
        data: {
          brandId,
          externalId: accountId,
          isConnected: true,
          organizationId,
          platform: 'LINKEDIN',
          userId,
        },
      });
      postUrn = `urn:li:share:${nextId()}`;
      const post = await prisma.post.create({
        data: {
          brandId,
          category: 'TEXT',
          credentialId: credential.id,
          description: 'own post',
          externalId: postUrn,
          organizationId,
          platform: 'linkedin',
          status: PostStatus.PUBLIC,
          targetExecutionState: TargetExecutionState.PUBLISHED,
          url: `https://www.linkedin.com/feed/update/${postUrn}`,
          userId,
        },
      });
      postId = post.id;
    });
    afterAll(() => prisma.$disconnect());

    it.each([
      ['known as sent before the sync', true, SocialMessageDirection.OUTBOUND],
      ['recognised by the sync', false, SocialMessageDirection.OBSERVED],
    ])(
      'receives a comment written before a captured reply %s',
      async (_case, isAuthorKnown, captured) => {
        const [a, b, own, c] = ['a', 'b', 'own', 'c'].map(comment);
        listed = [a];
        await sync();
        listed = [a, b, own, c];
        await capture(
          own.id,
          isAuthorKnown ? { externalId: accountId } : undefined,
        );
        expect(await stored(captured)).toEqual([own.id]);

        expect(await sync()).toMatchObject({ messagesCreated: 2 });

        expect(await stored(SocialMessageDirection.INBOUND)).toEqual(
          [a.id, b.id, c.id].sort(),
        );
        expect(await stored(SocialMessageDirection.OUTBOUND)).toEqual([own.id]);
      },
    );

    it('reads on past pages that hold only own replies or no text', async () => {
      const [a, own1, own2, own3, own4, late] = [
        'a',
        'own',
        'own',
        'own',
        'own',
        'late',
      ].map(comment);
      const images = [comment(), comment()];
      listed = [a, own1, own2, own3, own4, ...images, late];
      for (const own of [own1, own2, own3, own4]) await capture(own.id);
      await sync(2);

      expect(await sync(2)).toMatchObject({ messagesCreated: 1 });

      expect(await stored(SocialMessageDirection.INBOUND)).toEqual(
        [a.id, late.id].sort(),
      );
    });

    it('stops at the end of the list when nothing is new', async () => {
      const own = [comment('own'), comment('own')];
      listed = [comment('a'), ...own];
      for (const { id } of own) await capture(id);
      await sync(2);
      http.get.mockClear();

      expect(await sync(2)).toMatchObject({ messagesCreated: 0 });

      expect(http.get.mock.calls.map(([, { params }]) => params.start)).toEqual(
        [1, 3],
      );
    });
  },
);
