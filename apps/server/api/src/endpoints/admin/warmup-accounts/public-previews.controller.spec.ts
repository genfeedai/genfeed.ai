import type { ContentPreviewsService } from '@api/collections/content-previews/services/content-previews.service';
import type { ProfileClaimService } from '@api/endpoints/admin/warmup-accounts/profile-claim.service';
import { PublicPreviewsController } from '@api/endpoints/admin/warmup-accounts/public-previews.controller';
import { PublicProfileClaimController } from '@api/endpoints/admin/warmup-accounts/public-profile-claim.controller';
import { RATE_LIMIT_KEY } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { RequestMethod } from '@nestjs/common';
import { HEADERS_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeSingle: vi.fn(
    (_request: unknown, _serializer: unknown, data: unknown) => ({ data }),
  ),
}));

const PERSON = 'Mozilla/5.0 (Macintosh) Safari/605.1.15';
const CRAWLER = 'Slackbot-LinkExpanding 1.0';
const TOKEN = 'a'.repeat(43);

const request = (userAgent: string) =>
  ({ headers: { 'user-agent': userAgent } }) as never;

describe('PublicPreviewsController', () => {
  const open = { account: { id: 'warmup_1' }, preview: { id: 'preview_1' } };
  const previews = {
    project: vi.fn(),
    recordClaimClick: vi.fn(),
    recordView: vi.fn(),
    resolveOpen: vi.fn(),
  };
  const profileClaims = { claim: vi.fn(), isAccountClaimable: vi.fn() };
  const controller = new PublicPreviewsController(
    previews as unknown as ContentPreviewsService,
    profileClaims as unknown as ProfileClaimService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    previews.resolveOpen.mockResolvedValue(open);
    previews.project.mockResolvedValue({ handle: 'northwind', items: [] });
    profileClaims.isAccountClaimable.mockResolvedValue(true);
  });

  it('reads without claiming or counting, whoever asks', async () => {
    await expect(controller.read(request(PERSON), TOKEN)).resolves.toEqual({
      data: { handle: 'northwind', isClaimable: true, items: [] },
    });
    await controller.read(request(CRAWLER), TOKEN);

    expect(profileClaims.claim).not.toHaveBeenCalled();
    expect(previews.recordView).not.toHaveBeenCalled();
    expect(previews.recordClaimClick).not.toHaveBeenCalled();
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        PublicPreviewsController.prototype.read,
      ),
    ).toBe(RequestMethod.GET);
  });

  it('counts a view from a person only', async () => {
    await controller.view(request(CRAWLER), TOKEN);
    expect(previews.recordView).not.toHaveBeenCalled();

    await controller.view(request(PERSON), TOKEN);
    expect(previews.recordView).toHaveBeenCalledExactlyOnceWith(open);
  });

  it('claims through the shared claim, for the account the token names', async () => {
    await controller.claim(request(PERSON), TOKEN);

    expect(profileClaims.claim).toHaveBeenCalledExactlyOnceWith(open.account);
    expect(previews.recordClaimClick).toHaveBeenCalledExactlyOnceWith(open);
  });

  it('does nothing for a dead link', async () => {
    previews.resolveOpen.mockRejectedValue({ status: 404 });

    for (const call of [
      controller.read(request(PERSON), TOKEN),
      controller.view(request(PERSON), TOKEN),
      controller.claim(request(PERSON), TOKEN),
    ])
      await expect(call).rejects.toMatchObject({ status: 404 });

    expect(profileClaims.claim).not.toHaveBeenCalled();
    expect(previews.recordView).not.toHaveBeenCalled();
  });

  it('keeps every answer out of caches, referrers and indexes, and limits each route', () => {
    const headers = Reflect.getMetadata(
      HEADERS_METADATA,
      PublicPreviewsController.prototype.read,
    ) as { name: string; value: string }[];
    expect(headers).toEqual(
      expect.arrayContaining([
        { name: 'Cache-Control', value: 'no-store' },
        { name: 'Referrer-Policy', value: 'no-referrer' },
        { name: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
      ]),
    );

    const limit = (handler: object) =>
      Reflect.getMetadata(RATE_LIMIT_KEY, handler);
    // The same limits as "Claim this profile" on a public profile.
    // The read is made by the website's server, so it counts the reader named.
    expect(limit(PublicPreviewsController.prototype.read)).toEqual({
      ...limit(PublicProfileClaimController.prototype.status),
      countsWebsiteVisitor: true,
    });
    expect(limit(PublicPreviewsController.prototype.claim)).toEqual(
      limit(PublicProfileClaimController.prototype.claim),
    );
    expect(limit(PublicPreviewsController.prototype.view)).toBeDefined();
  });
});
