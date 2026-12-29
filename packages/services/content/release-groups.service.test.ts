import {
  CredentialPlatform,
  PostFrequency,
  PostVisibility,
  ReleaseStatus,
  ReleaseTargetSource,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';
import { installFakeHttpRoutes } from '../__mocks__/http-routes.fake';
import { ReleaseGroupsService } from './release-groups.service';

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apiEndpoint: 'https://api.test.com' },
}));

const WINDOW = {
  brandId: 'brand-1',
  endDate: '2026-07-31T23:59:59.000Z',
  startDate: '2026-07-27T00:00:00.000Z',
};
const WINDOW_QUERY = new URLSearchParams(WINDOW).toString();

function release(id: string, attributes: Record<string, unknown> = {}) {
  return {
    attributes: { title: `Title of ${id}`, ...attributes },
    id,
    type: 'release-group',
  };
}

/** The service against a server that has only these routes. */
function connect(routes: Record<string, unknown>) {
  const service = new ReleaseGroupsService('token');
  return { http: installFakeHttpRoutes(service, routes), service };
}

describe('ReleaseGroupsService', () => {
  describe('reading releases', () => {
    it('loads the calendar range', async () => {
      const { service } = connect({
        [`GET ?${WINDOW_QUERY}`]: {
          data: [release('release-1', { title: 'Launch' })],
        },
      });

      expect(await service.findAll(WINDOW)).toMatchObject([
        { id: 'release-1', title: 'Launch' },
      ]);
    });

    it('filters by every calendar facet', async () => {
      const facets = {
        credentialId: ['credential-1', 'credential-2'],
        executionState: [TargetExecutionState.FAILED],
        platform: [CredentialPlatform.INSTAGRAM],
        source: [ReleaseTargetSource.WORKFLOW],
        status: [ReleaseStatus.SCHEDULED],
      };
      const query = new URLSearchParams({
        ...WINDOW,
        ...Object.fromEntries(
          Object.entries(facets).map(([key, values]) => [key, String(values)]),
        ),
      });
      const { service } = connect({
        [`GET ?${query}`]: { data: [release('release-7')] },
      });

      expect(await service.findAll({ ...WINDOW, ...facets })).toMatchObject([
        { id: 'release-7' },
      ]);
    });

    it('walks every server page for a window read', async () => {
      const page = (number: number) => ({
        data: [release(`release-${number}`)],
        links: {
          pagination: { limit: 100, page: number, pages: 3, total: 250 },
        },
      });
      const { service } = connect({
        [`GET ?${WINDOW_QUERY}&limit=100&page=1`]: page(1),
        [`GET ?${WINDOW_QUERY}&limit=100&page=2`]: page(2),
        [`GET ?${WINDOW_QUERY}&limit=100&page=3`]: page(3),
      });

      const releases = await service.findAllPages(WINDOW);

      expect(releases.map(({ id }) => id)).toEqual([
        'release-1',
        'release-2',
        'release-3',
      ]);
    });

    it('reads one page with where it is in the list', async () => {
      const { service } = connect({
        'GET ?brandId=brand-1&limit=12&page=2&publicationState=posted&sort=createdAt%3A+-1':
          {
            data: [release('release-13')],
            links: { pagination: { limit: 12, page: 2, pages: 4, total: 41 } },
          },
      });

      expect(
        await service.findAllPage({
          brandId: 'brand-1',
          limit: 12,
          page: 2,
          publicationState: 'posted',
          sort: 'createdAt: -1',
        }),
      ).toMatchObject({
        hasNext: true,
        hasPrevious: true,
        items: [{ id: 'release-13' }],
        page: 2,
        pageSize: 12,
        total: 41,
        totalPages: 4,
      });
    });

    it('loads one release with its targets', async () => {
      const { service } = connect({
        'GET /release-1': {
          data: {
            ...release('release-1'),
            relationships: {
              targets: { data: [{ id: 'target-9', type: 'channel-target' }] },
            },
          },
          included: [
            {
              attributes: { platform: CredentialPlatform.TIKTOK },
              id: 'target-9',
              type: 'channel-target',
            },
          ],
        },
      });
      const expected = {
        id: 'release-1',
        targets: [{ id: 'target-9', platform: CredentialPlatform.TIKTOK }],
      };

      expect(await service.findOne('release-1')).toMatchObject(expected);
      expect(await service.getOne('release-1')).toMatchObject(expected);
    });
  });

  it('collects spacing warnings across the calendar window in requests of at most 100', async () => {
    const { service } = connect({
      'POST https://api.test.com/schedules/spacing': (body: unknown) => {
        const { releaseIds } = body as { releaseIds: string[] };
        if (releaseIds.length > 100) throw new Error('400: too many releases');
        return { warnings: releaseIds.map((releaseId) => ({ releaseId })) };
      },
    });
    const ids = Array.from({ length: 101 }, (_, index) => String(index));

    const warnings = await service.releaseSpacing(ids);

    expect(warnings.map(({ releaseId }) => releaseId)).toEqual(ids);
  });

  it('previews a recurrence', async () => {
    const input = {
      recurrence: {
        frequency: PostFrequency.WEEKLY,
        interval: 1,
        maxRepeats: 4,
        weekdays: [1],
      },
      startAt: '2026-08-03T09:00:00.000Z',
      timezone: 'UTC',
    };
    const preview = {
      isExhausted: false,
      occurrences: ['2026-08-10T09:00:00.000Z'],
      success: true,
    };
    const { http, service } = connect({ 'POST /recurrence/preview': preview });

    expect(await service.preview(input)).toEqual(preview);
    expect(http.bodies).toEqual({ 'POST /recurrence/preview': [input] });
  });

  it('creates a release with its targets and media', async () => {
    const input = {
      baseContent: 'Caption',
      media: [{ assetId: 'ingredient-1', kind: 'image' }],
      status: ReleaseStatus.DRAFT,
      targets: [
        {
          credentialId: 'cred-1',
          order: 0,
          platform: CredentialPlatform.TIKTOK,
          visibility: PostVisibility.PUBLIC,
        },
      ],
      timezone: 'UTC',
      title: 'Hook',
    } as Parameters<ReleaseGroupsService['create']>[0];
    const { http, service } = connect({
      'POST ': { data: release('release-1', { title: 'Hook' }) },
    });

    expect(await service.create(input)).toMatchObject({
      id: 'release-1',
      title: 'Hook',
    });
    expect(http.bodies).toEqual({ 'POST ': [input] });
  });

  it('gives up a request the person left', async () => {
    const { http, service } = connect({
      [`GET ?${WINDOW_QUERY}`]: { data: [] },
      'GET /release-1': { data: release('release-1') },
      'POST ': { data: release('release-1') },
      'POST /recurrence/preview': {},
      'POST https://api.test.com/schedules/spacing': { warnings: [] },
    });
    const left = AbortSignal.abort();

    for (const request of [
      () => service.findAll(WINDOW, left),
      () => service.findAllPages(WINDOW, left),
      () => service.getOne('release-1', left),
      () => service.create({} as never, left),
      () => service.preview({} as never, left),
      () => service.releaseSpacing(['release-1'], left),
    ]) {
      await expect(request()).rejects.toThrow('canceled');
    }
    expect(http.bodies).toEqual({});
  });

  type Change = (service: ReleaseGroupsService) => Promise<IReleaseGroup>;
  const at = '2026-08-02T11:00:00.000Z';
  const target = 'release-1/targets/target-9';
  const postUrl = 'https://x.com/example/status/1860000000000000001';

  it.each<[string, Change, string, unknown]>([
    [
      'publish again at a time',
      (service) => service.republishAt('release-1', at),
      'release-1',
      { action: 'republish', scheduledDate: at },
    ],
    [
      'reopen as a draft',
      (service) => service.reopen('release-1'),
      'release-1',
      { action: 'reopen' },
    ],
    [
      'reopen at a time',
      (service) => service.reopen('release-1', at),
      'release-1',
      { action: 'reopen', scheduledDate: at },
    ],
    [
      'reschedule the release',
      (service) => service.update('release-1', { scheduledDate: at }),
      'release-1',
      { scheduledDate: at },
    ],
    [
      'pause the whole release',
      (service) => service.pause('release-1'),
      'release-1',
      { action: 'pause' },
    ],
    [
      'resume the whole release',
      (service) => service.resume('release-1'),
      'release-1',
      { action: 'resume' },
    ],
    [
      'resume one target',
      (service) => service.resume('release-1', 'target-9'),
      'release-1',
      { action: 'resume', targetId: 'target-9' },
    ],
    [
      'pause the series',
      (service) => service.pauseFuture('release-1'),
      'release-1',
      { action: 'series-pause' },
    ],
    [
      'resume the series',
      (service) => service.resumeFuture('release-1'),
      'release-1',
      { action: 'series-resume' },
    ],
    [
      'cancel the rest of the series',
      (service) => service.cancelFuture('release-1'),
      'release-1',
      { action: 'series-cancel-future' },
    ],
    [
      'edit the rest of the series',
      (service) => service.editFuture('release-1', { scheduledDate: at }),
      'release-1/series/future',
      { scheduledDate: at },
    ],
    [
      'reschedule one target',
      (service) =>
        service.updateTarget('release-1', 'target-9', { scheduledDate: at }),
      target,
      { scheduledDate: at },
    ],
    [
      'retry a failed target',
      (service) =>
        service.updateTarget('release-1', 'target-9', {
          executionState: TargetExecutionState.SCHEDULED,
        }),
      target,
      { executionState: TargetExecutionState.SCHEDULED },
    ],
    [
      'close a hand-posted quote with its link',
      (service) => service.completeManualPost('release-1', 'target-9', postUrl),
      target,
      {
        error: null,
        executionState: TargetExecutionState.PUBLISHED,
        url: postUrl,
      },
    ],
    [
      'close a hand-posted quote without a link',
      (service) => service.completeManualPost('release-1', 'target-9', ''),
      target,
      { error: null, executionState: TargetExecutionState.PUBLISHED },
    ],
    [
      'skip a quote',
      (service) => service.skipManualPost('release-1', 'target-9'),
      target,
      { error: null, executionState: TargetExecutionState.SKIPPED },
    ],
    [
      'hand a target to the TikTok app',
      (service) => service.publishTargetViaTikTokApp('release-1', 'target-9'),
      target,
      { action: 'publish-via-tiktok-app' },
    ],
  ])(
    'can %s and returns the changed release',
    async (_, change, path, body) => {
      const route = `PATCH /${path}`;
      const { http, service } = connect({
        [route]: { data: release('release-1', { title: 'Changed' }) },
      });

      expect(await change(service)).toMatchObject({
        id: 'release-1',
        title: 'Changed',
      });
      expect(http.bodies).toEqual({ [route]: [body] });
    },
  );
});
