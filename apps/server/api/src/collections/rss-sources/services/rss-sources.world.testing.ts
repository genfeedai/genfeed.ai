import {
  createPostGroupsWorld,
  MEMBER,
  ORG,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import type { CreateRssSourceDto } from '@api/collections/rss-sources/dto/create-rss-source.dto';
import { RssSourceWorkflowService } from '@api/collections/rss-sources/services/rss-source-workflow.service';
import { RssSourcesService } from '@api/collections/rss-sources/services/rss-sources.service';
import {
  createSystemWorkflowRuntime,
  SYSTEM_WORKFLOW_TABLES,
} from '@api/collections/workflows/fixtures/system-workflow-runtime.fixture';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  RssApprovalMode,
  RssImportPolicy,
} from '@genfeedai/contracts';

export const OTHER_ORG = 'org-2';
export const FEED = 'https://example.com/feed.xml';
export const SCOPE = {
  brandId: 'brand-1',
  organizationId: ORG,
  userId: MEMBER,
};

/** What the database fills in for a source and for an item of its feed. */
const RSS_DEFAULTS = {
  rssFeedItem: { error: null, postGroupId: null, status: 'PENDING' },
  rssSource: {
    approvalMode: RssApprovalMode.APPROVAL,
    brandId: null,
    failedCount: 0,
    importedCount: 0,
    importPolicy: RssImportPolicy.DRAFT,
    isEnabled: true,
    lastError: null,
    lastPolledAt: null,
    skippedCount: 0,
    timezone: 'UTC',
  },
};

/** One entry of an RSS 2.0 feed. */
export const entry = (id: string, extra = ''): string =>
  `<item><title>Title ${id}</title><link>https://example.com/${id}</link>` +
  `<guid>${id}</guid><description>Summary ${id}</description>${extra}</item>`;
export const rss = (...entries: string[]): string =>
  `<rss version="2.0"><channel><title>Feed</title>${entries.join('')}</channel></rss>`;

/** The body that adds a source with one X channel. */
export const sourceBody = (columns: Row = {}): CreateRssSourceDto => ({
  feedUrl: FEED,
  label: 'Industry feed',
  targetChannels: [
    { credentialId: 'cred-x', platform: CredentialPlatform.TWITTER },
  ],
  ...columns,
});

/**
 * One organization with a brand and an X channel, and the feeds it follows.
 * The source service, its workflows, the runner that runs them and the release
 * services are the real ones on in-memory tables; the queues are fakes.
 */
export function createRssSourcesWorld() {
  const posts = createPostGroupsWorld({
    ...SYSTEM_WORKFLOW_TABLES,
    defaults: RSS_DEFAULTS,
    unique: {
      ...SYSTEM_WORKFLOW_TABLES.unique,
      rssFeedItem: ['rssSourceId', 'guid'],
    },
  });
  const runtime = createSystemWorkflowRuntime(posts.prisma, {
    insert: posts.seed,
    rows: posts.rows,
  });
  posts.world.onRawQuery = runtime.answerSql;
  const sources = new RssSourcesService(posts.prisma, posts.service);
  const workflows = new RssSourceWorkflowService(
    sources,
    runtime.queue,
    runtime.runner,
  );
  workflows.onModuleInit();
  posts.seed('organizationSetting', { organizationId: ORG });

  return {
    ...posts,
    /** Adds a source through the service and returns its row. */
    follow: async (columns: Row = {}): Promise<Row> => {
      const { id } = await sources.createScoped(sourceBody(columns), SCOPE);
      return posts.row('rssSource', id);
    },
    queued: runtime.queued,
    runQueued: runtime.runQueued,
    sources,
    switchModule: runtime.switchModule,
    workflows,
  };
}

export type RssSourcesWorld = ReturnType<typeof createRssSourcesWorld>;
