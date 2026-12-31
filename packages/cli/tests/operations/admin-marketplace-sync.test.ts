import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ListingStatus } from '@genfeedai/contracts';
import type { PresetCatalogEntry } from '@genfeedai/contracts/constants/preset-catalog.constant';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { PROMPT_CATALOG_DATA } from '@genfeedai/contracts/constants/prompt-catalog.generated';
import {
  isOfferedCatalogWorkflow,
  type WorkflowCatalogWorkflow,
} from '@genfeedai/contracts/constants/workflow-catalog.constant';
import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import type { PresetExample } from '@genfeedai/contracts/interfaces/elements/preset-example.interface';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAdminTokenCache } from '../../src/api/admin-client';
import {
  applySyncPlan,
  buildPresetListing,
  buildPresetListings,
  buildPromptListing,
  buildPromptListings,
  buildWorkflowListing,
  buildWorkflowListings,
  listingMedia,
  PRESET_LISTING_SOURCE,
  PROMPT_LISTING_SOURCE,
  readSkillListings,
  readSyncPlan,
  WORKFLOW_LISTING_SOURCE,
} from '../../src/operations/admin-marketplace-sync';

const { mockGetApiUrl } = vi.hoisted(() => ({ mockGetApiUrl: vi.fn() }));

vi.mock('../../src/config/store', () => ({
  getAdminSession: async () => ({
    cookieName: 'better-auth.session_token',
    cookieValue: 'session-value',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  }),
  getApiUrl: () => mockGetApiUrl(),
}));

const ADMIN_TOKEN = `header.${Buffer.from(
  JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 })
).toString('base64url')}.signature`;

interface StoredListing extends Record<string, unknown> {
  id: string;
  packageSlug: string;
  packageSource: string;
  status: ListingStatus;
}

const CATALOG: PresetCatalogEntry[] = [
  {
    description: 'A clean portrait with room for a circular crop.',
    examples: [],
    key: 'studio-profile-picture',
    kind: 'studio',
    label: 'Profile picture',
    prompt: 'Create a professional profile picture of your subject.',
    type: 'image',
    values: { aspectRatio: '1:1' },
  },
  {
    description: 'A 10 second clip that shows what the product does.',
    examples: [],
    key: 'b2b-product-demo',
    kind: 'b2b',
    label: 'Product demo',
    prompt: '',
    type: 'video',
    values: { playbook: { key: 'b2b-product-demo' } },
  },
];

let hasSeller = false;
let listings: StoredListing[] = [];
let server: Server;
let origin: string;

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = '';
  for await (const chunk of request) raw += chunk;
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

function resource(listing: StoredListing): unknown {
  const { id, ...attributes } = listing;
  return { attributes, id, type: 'listing' };
}

/** A stand-in for the Genfeed API (mints the token) and the store API (owns listings). */
async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', origin);
  if (url.pathname === '/v1/auth/token') return send(response, 200, { token: ADMIN_TOKEN });

  if (url.pathname === '/seller/profile') {
    if (request.method === 'POST') {
      hasSeller = true;
      return send(response, 201, { data: { attributes: {}, id: 's1', type: 'seller' } });
    }
    return hasSeller
      ? send(response, 200, { data: { attributes: {}, id: 's1', type: 'seller' } })
      : send(response, 404, { title: 'Seller not found' });
  }

  if (url.pathname === '/admin/marketplace/listings' && request.method === 'GET') {
    const source = url.searchParams.get('packageSource');
    const matching = listings.filter((listing) => listing.packageSource === source);
    return send(response, 200, {
      data: matching.map(resource),
      topLevelLinks: { pagination: { limit: 100, page: 1, pages: 1, total: matching.length } },
    });
  }

  if (url.pathname === '/seller/listings' && request.method === 'POST') {
    const body = await readBody(request);
    const listing = {
      ...body,
      id: `l${listings.length + 1}`,
      status: ListingStatus.DRAFT,
    } as StoredListing;
    listings.push(listing);
    return send(response, 201, { data: resource(listing) });
  }

  const [, id, action] =
    url.pathname.match(
      /^\/(?:seller|admin\/marketplace)\/listings\/([^/]+)(?:\/(submit|approve))?$/
    ) ?? [];
  const listing = listings.find((candidate) => candidate.id === id);
  if (!listing) return send(response, 404, { title: 'Listing not found' });
  if (action === 'submit') listing.status = ListingStatus.PENDING_REVIEW;
  else if (action === 'approve') listing.status = ListingStatus.PUBLISHED;
  else if (request.method === 'PUT') Object.assign(listing, await readBody(request));
  return send(response, 200, { data: resource(listing) });
}

async function syncOnce(drafts = buildPresetListings(CATALOG)) {
  const plan = await readSyncPlan(origin, drafts);
  return { plan, result: await applySyncPlan(origin, plan) };
}

describe('operations/admin-marketplace-sync', () => {
  beforeAll(async () => {
    server = createServer((request, response) => void handle(request, response));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    clearAdminTokenCache();
    mockGetApiUrl.mockResolvedValue(`${origin}/v1`);
    hasSeller = false;
    listings = [];
  });

  it('publishes every preset as a free listing and creates the seller first', async () => {
    const { result } = await syncOnce();

    expect(result).toEqual({ created: 2, failed: [], published: 2, unchanged: 0, updated: 0 });
    expect(hasSeller).toBe(true);
    expect(
      listings.map(({ packageSlug, packageSource, price, status, title, type }) => ({
        packageSlug,
        packageSource,
        price,
        status,
        title,
        type,
      }))
    ).toEqual([
      {
        packageSlug: 'studio-profile-picture',
        packageSource: PRESET_LISTING_SOURCE,
        price: 0,
        status: ListingStatus.PUBLISHED,
        title: 'Profile picture',
        type: 'preset',
      },
      {
        packageSlug: 'b2b-product-demo',
        packageSource: PRESET_LISTING_SOURCE,
        price: 0,
        status: ListingStatus.PUBLISHED,
        title: 'Product demo',
        type: 'preset',
      },
    ]);
  });

  it('creates nothing on a second run', async () => {
    await syncOnce();
    const { plan, result } = await syncOnce();

    expect(plan.entries.map((entry) => entry.action)).toEqual(['unchanged', 'unchanged']);
    expect(result).toMatchObject({ created: 0, published: 0, unchanged: 2, updated: 0 });
    expect(listings).toHaveLength(2);
  });

  it('updates a listing whose source changed and keeps it published', async () => {
    await syncOnce();
    const changed = structuredClone(CATALOG);
    changed[0].description = 'A sharper portrait with room for a circular crop.';

    const { result } = await syncOnce(buildPresetListings(changed));

    expect(result).toMatchObject({ created: 0, published: 0, unchanged: 1, updated: 1 });
    expect(listings[0]).toMatchObject({
      shortDescription: 'A sharper portrait with room for a circular crop.',
      status: ListingStatus.PUBLISHED,
    });
  });

  it('sets no media for a preset without an example', async () => {
    await syncOnce();

    for (const listing of listings) {
      expect(listing).not.toHaveProperty('thumbnail');
      expect(listing).not.toHaveProperty('previewVideo');
      expect(listing).not.toHaveProperty('previewImages');
      expect(listing.previewData).not.toHaveProperty('aspectRatio');
    }
  });

  describe('example media', () => {
    const clip: PresetExample = {
      alt: 'A founder talks to camera in a bright office.',
      aspectRatio: '9:16',
      mediaType: 'video',
      posterUrl: 'https://cdn.genfeed.ai/presets/demo-poster.jpg',
      url: 'https://cdn.genfeed.ai/presets/demo.mp4',
    };
    const picture: PresetExample = {
      alt: 'A square portrait.',
      aspectRatio: '1:1',
      mediaType: 'image',
      url: 'https://cdn.genfeed.ai/presets/portrait.png',
    };

    it('turns a clip into a card picture and a preview video', () => {
      expect(listingMedia([clip])).toEqual({
        previewData: { aspectRatio: '9:16', mediaAlt: clip.alt },
        previewVideo: clip.url,
        thumbnail: clip.posterUrl,
      });
    });

    it('turns pictures into a card picture and the preview images', () => {
      expect(listingMedia([picture]).thumbnail).toBe(picture.url);
      expect(listingMedia([picture]).previewImages).toEqual([picture.url]);
    });

    it('shows the source before the result for a photo edit', () => {
      const edit: PresetExample = {
        ...picture,
        sourceUrl: 'https://cdn.genfeed.ai/presets/before.png',
      };
      expect(listingMedia([edit]).previewImages).toEqual([edit.sourceUrl, edit.url]);
    });

    it('writes the media to the store and plans no change on the next run', async () => {
      const withExamples = structuredClone(CATALOG);
      withExamples[0].examples = [picture];
      withExamples[1].examples = [clip];

      await syncOnce(buildPresetListings(withExamples));
      const { plan, result } = await syncOnce(buildPresetListings(withExamples));

      expect(listings[0]).toMatchObject({
        previewImages: [picture.url],
        thumbnail: picture.url,
      });
      expect(listings[1]).toMatchObject({
        previewData: { aspectRatio: '9:16', mediaAlt: clip.alt, mediaType: 'video' },
        previewVideo: clip.url,
        thumbnail: clip.posterUrl,
      });
      expect(plan.entries.map((entry) => entry.action)).toEqual(['unchanged', 'unchanged']);
      expect(result).toMatchObject({ created: 0, unchanged: 2, updated: 0 });
    });

    it('plans an update when an example is added to a listed preset', async () => {
      await syncOnce();
      const withExample = structuredClone(CATALOG);
      withExample[0].examples = [picture];

      const { plan } = await syncOnce(buildPresetListings(withExample));

      expect(plan.entries.map((entry) => entry.action)).toEqual(['update', 'unchanged']);
      expect(listings[0]).toMatchObject({ thumbnail: picture.url });
    });
  });

  describe('preset cover', () => {
    const cover = 'https://cdn.genfeed.ai/assets/cards/presets/studio-profile-picture.webp';

    it('uses the cover as the card picture of a preset with no example', () => {
      const listing = buildPresetListing({ ...CATALOG[0], cover: cover });

      expect(listing.thumbnail).toBe(cover);
      expect(listing.previewData).toMatchObject({ aspectRatio: '4:5', mediaType: 'image' });
      expect(listing).not.toHaveProperty('previewImages');
      expect(listing).not.toHaveProperty('previewVideo');
    });

    it('lets an example set the card picture and keeps the cover for a clip with no poster', () => {
      const picture: PresetExample = {
        alt: 'A square portrait.',
        aspectRatio: '1:1',
        mediaType: 'image',
        url: 'https://cdn.genfeed.ai/presets/portrait.png',
      };
      const clip: PresetExample = {
        alt: 'A clip.',
        aspectRatio: '9:16',
        mediaType: 'video',
        url: 'https://cdn.genfeed.ai/presets/demo.mp4',
      };

      const withPicture = buildPresetListing({ ...CATALOG[0], cover: cover, examples: [picture] });
      const withClip = buildPresetListing({ ...CATALOG[1], cover: cover, examples: [clip] });

      expect(withPicture.thumbnail).toBe(picture.url);
      expect(withPicture.previewData).toMatchObject({ aspectRatio: '1:1' });
      expect(withClip.thumbnail).toBe(cover);
      expect(withClip.previewVideo).toBe(clip.url);
      expect(withClip.previewData).toMatchObject({ aspectRatio: '9:16' });
    });

    it('writes the cover to the store and plans no change on the next run', async () => {
      const covered = structuredClone(CATALOG);
      covered[0].cover = cover;

      await syncOnce(buildPresetListings(covered));
      const { plan } = await syncOnce(buildPresetListings(covered));

      expect(listings[0]).toMatchObject({ thumbnail: cover });
      expect(plan.entries.map((entry) => entry.action)).toEqual(['unchanged', 'unchanged']);
    });
  });

  it('finishes a listing an earlier run left as a draft', async () => {
    await syncOnce();
    listings[1].status = ListingStatus.DRAFT;

    const { plan, result } = await syncOnce();

    expect(plan.entries.map((entry) => entry.action)).toEqual(['unchanged', 'finish-review']);
    expect(result).toMatchObject({ created: 0, published: 1 });
    expect(listings[1].status).toBe(ListingStatus.PUBLISHED);
  });

  it('reports a listing whose source item is gone and leaves it in the store', async () => {
    await syncOnce();

    const plan = await readSyncPlan(origin, buildPresetListings(CATALOG.slice(0, 1)));

    expect(plan.orphans.map((listing) => listing.packageSlug)).toEqual(['b2b-product-demo']);
    expect(listings).toHaveLength(2);
  });

  it('leaves a listing the operator rejected alone', async () => {
    await syncOnce();
    listings[0].status = ListingStatus.REJECTED;

    const { plan, result } = await syncOnce();

    expect(plan.entries[0].action).toBe('rejected');
    expect(result).toMatchObject({ created: 0, published: 0, updated: 0 });
    expect(listings[0].status).toBe(ListingStatus.REJECTED);
  });

  describe('workflow listings', () => {
    const WORKFLOW: WorkflowCatalogWorkflow = {
      category: 'generation',
      description: 'Makes one image from a prompt.',
      edges: [{ id: 'e1', source: 'in', target: 'gen' }],
      inputVariables: [{ key: 'prompt', label: 'Prompt', required: true, type: 'text' }],
      key: 'one-image',
      label: 'One Image',
      nodes: [
        {
          data: { config: { inputName: 'prompt' }, label: 'Prompt' },
          id: 'in',
          position: { x: 0, y: 0 },
          type: 'workflowInput',
        },
        {
          data: { config: { actionId: 'imageGen', parameters: {} }, label: 'Image' },
          id: 'gen',
          position: { x: 300, y: 0 },
          type: 'genfeedAction',
        },
      ],
    };

    it('lists a catalog workflow as a free workflow listing the app can install', () => {
      const draft = buildWorkflowListing(WORKFLOW);

      expect(draft).toMatchObject({
        packageSlug: 'one-image',
        packageSource: WORKFLOW_LISTING_SOURCE,
        price: 0,
        title: 'One Image',
        type: 'workflow',
      });
      expect(draft.downloadData).toEqual({
        category: 'generation',
        edges: WORKFLOW.edges,
        inputVariables: WORKFLOW.inputVariables,
        key: 'one-image',
        name: 'One Image',
        nodes: WORKFLOW.nodes,
      });
      expect(draft.previewData).toEqual({
        category: 'generation',
        inputs: ['Prompt'],
        nodeCount: 2,
      });
    });

    it('lists every offered catalog workflow once', () => {
      const drafts = buildWorkflowListings();

      const slugs = drafts.map((draft) => draft.packageSlug);
      expect(drafts).toHaveLength(
        WORKFLOW_CATALOG_DATA.filter(({ key }) => isOfferedCatalogWorkflow(key)).length
      );
      expect(slugs.some((slug) => slug.includes('story-film-render'))).toBe(false);
      expect(slugs.some((slug) => slug.includes('story-film-scenes'))).toBe(false);
      expect(slugs.some((slug) => slug.includes('story-radio-play'))).toBe(false);

      expect(new Set(drafts.map((draft) => draft.packageSlug)).size).toBe(drafts.length);
      expect(drafts.every((draft) => draft.type === 'workflow' && draft.price === 0)).toBe(true);
    });

    it('publishes the workflows next to the presets and creates nothing on a second run', async () => {
      const drafts = [...buildPresetListings(CATALOG), ...buildWorkflowListings([WORKFLOW])];

      const first = await syncOnce(drafts);
      const second = await syncOnce(drafts);

      expect(first.result).toEqual({
        created: 3,
        failed: [],
        published: 3,
        unchanged: 0,
        updated: 0,
      });
      expect(listings.map((listing) => listing.type)).toEqual(['preset', 'preset', 'workflow']);
      expect(second.plan.entries.map((entry) => entry.action)).toEqual([
        'unchanged',
        'unchanged',
        'unchanged',
      ]);
    });
  });

  describe('prompt listings', () => {
    const PROMPT: PromptCatalogPrompt = {
      cover: 'https://cdn.genfeed.ai/assets/cards/presets/studio-meme.webp',
      description: 'A short reaction with a quick setup and punchline.',
      key: 'studio-meme',
      label: 'Meme prompt',
      mediaType: 'video',
      text: 'Create a short reaction meme about your topic.',
    };
    const EXAMPLE: PresetExample = {
      alt: 'A man looks at burnt toast.',
      aspectRatio: '9:16',
      mediaType: 'video',
      posterUrl: 'https://cdn.genfeed.ai/examples/toast.webp',
      url: 'https://cdn.genfeed.ai/examples/toast.mp4',
    };

    it('lists a catalog prompt as a free listing whose body is the prompt text', () => {
      const draft = buildPromptListing(PROMPT);

      expect(draft).toMatchObject({
        description: `${PROMPT.description}\n\n${PROMPT.text}`,
        packageSlug: 'studio-meme',
        packageSource: PROMPT_LISTING_SOURCE,
        price: 0,
        tags: ['prompt', 'video'],
        title: 'Meme prompt',
        type: 'prompt',
      });
      expect(draft.downloadData).toEqual({ category: 'video-generation', template: PROMPT.text });
    });

    it('uses the cover as the card picture of a prompt with no example', () => {
      const draft = buildPromptListing(PROMPT);

      expect(draft.thumbnail).toBe(PROMPT.cover);
      expect(draft.previewData).toEqual({ aspectRatio: '4:5', mediaType: 'video' });
    });

    it('lets an example set the card picture and carries every example for the row of runs', () => {
      const draft = buildPromptListing({ ...PROMPT, examples: [EXAMPLE] });

      expect(draft.thumbnail).toBe(EXAMPLE.posterUrl);
      expect(draft.previewVideo).toBe(EXAMPLE.url);
      expect(draft.previewData).toMatchObject({ examples: [EXAMPLE], mediaType: 'video' });
    });

    it('files a photo prompt under image generation and tolerates a prompt that is only text', () => {
      expect(buildPromptListing({ ...PROMPT, mediaType: 'image-edit' }).downloadData).toMatchObject(
        { category: 'image-generation' }
      );
      const draft = buildPromptListing({
        description: PROMPT.description,
        key: PROMPT.key,
        label: PROMPT.label,
        text: PROMPT.text,
      });

      expect(draft.thumbnail).toBeUndefined();
      expect(draft.previewData).toEqual({});
      expect(draft.tags).toEqual(['prompt']);
    });

    it('lists every pinned catalog prompt once', () => {
      const drafts = buildPromptListings();

      expect(drafts).toHaveLength(PROMPT_CATALOG_DATA.length);
      expect(new Set(drafts.map((draft) => draft.packageSlug)).size).toBe(drafts.length);
      expect(drafts.every((draft) => draft.type === 'prompt' && draft.price === 0)).toBe(true);
    });

    it('publishes the prompts next to the presets and creates nothing on a second run', async () => {
      const drafts = [...buildPresetListings(CATALOG), ...buildPromptListings([PROMPT])];

      const first = await syncOnce(drafts);
      const second = await syncOnce(drafts);

      expect(first.result).toEqual({
        created: 3,
        failed: [],
        published: 3,
        unchanged: 0,
        updated: 0,
      });
      expect(listings.map((listing) => listing.type)).toEqual(['preset', 'preset', 'prompt']);
      expect(second.plan.entries.map((entry) => entry.action)).toEqual([
        'unchanged',
        'unchanged',
        'unchanged',
      ]);
    });
  });

  describe('reading the skills repository', () => {
    async function writeSkill(root: string, moduleName: string, slug: string, metadata: unknown) {
      const dir = path.join(root, moduleName, slug);
      await mkdir(path.join(dir, 'references'), { recursive: true });
      await writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${slug}\n---\n# ${slug}\n`);
      await writeFile(path.join(dir, 'README.md'), 'generated readme');
      await writeFile(path.join(dir, 'references', 'rules.md'), 'rules');
      await writeFile(path.join(dir, 'metadata.json'), JSON.stringify(metadata));
    }

    it('turns each skill folder into a free listing with its files', async () => {
      const root = await mkdtemp(path.join(tmpdir(), 'skills-'));
      await writeSkill(root, 'x', 'x-post', {
        description: 'Write a single X post.',
        name: 'x-post',
        tags: ['x'],
        triggers: ['write a tweet'],
        version: '1.2.0',
      });
      await writeSkill(root, 'ads', 'broken-skill', { name: 'someone-else' });

      const { drafts, skipped } = await readSkillListings(root);

      expect(drafts).toHaveLength(1);
      expect(drafts[0]).toMatchObject({
        downloadData: {
          description: 'Write a single X post.',
          files: [
            { content: '---\nname: x-post\n---\n# x-post\n', path: 'SKILL.md' },
            { content: 'rules', path: 'references/rules.md' },
          ],
          slug: 'x-post',
        },
        packageSlug: 'x-post',
        packageSource: 'genfeedai/skills',
        previewData: { fileCount: 2, module: 'x', triggers: ['write a tweet'] },
        price: 0,
        tags: ['skill', 'x', 'x'],
        type: 'skill',
        version: '1.2.0',
      });
      expect(skipped).toEqual([
        { reason: 'metadata.json has no description', slug: 'ads/broken-skill' },
      ]);
      expect(drafts[0]).not.toHaveProperty('thumbnail');
      expect(drafts[0].previewData).not.toHaveProperty('aspectRatio');
    });

    it('uses a skill cover as the card picture, 4:5 like a preset cover', async () => {
      const root = await mkdtemp(path.join(tmpdir(), 'skills-'));
      const cover = 'https://cdn.genfeed.ai/assets/cards/skills/x.webp';
      await writeSkill(root, 'x', 'x-post', {
        cover,
        description: 'Write a single X post.',
        name: 'x-post',
      });

      const { drafts } = await readSkillListings(root);

      expect(drafts[0].thumbnail).toBe(cover);
      expect(drafts[0].previewData).toMatchObject({ aspectRatio: '4:5', module: 'x' });
      expect(drafts[0]).not.toHaveProperty('previewImages');
    });
  });
});
