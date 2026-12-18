import { LinkCardService } from '@api/collections/tracked-links/services/link-card.service';
import { resolveLinkPreview } from '@api/shared/utils/link-preview/link-preview.util';
import type { TrackedLink } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.mock('@api/shared/utils/link-preview/link-preview.util', () => ({
  resolveLinkPreview: vi.fn(),
}));

const HOUR_MS = 60 * 60 * 1000;

describe('LinkCardService', () => {
  const preview = {
    description: 'Desc',
    imageUrl: 'https://example.com/a.png',
    title: 'Title',
    url: 'https://example.com/p',
  };
  const card = {
    description: 'Desc',
    imageUrl: 'https://example.com/a.png',
    title: 'Title',
  };
  const storedAt = (ageMs: number, stored: Record<string, unknown> = card) => ({
    ...stored,
    fetchedAt: new Date(Date.now() - ageMs).toISOString(),
  });

  const makeService = () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    return {
      service: new LinkCardService(
        asPrismaService({ trackedLink: { updateMany } }),
      ),
      updateMany,
    };
  };
  const makeLink = (storedCard: unknown = null) =>
    ({
      card: storedCard,
      id: 'link-1',
      organizationId: 'org-1',
      originalUrl: 'https://example.com/p',
    }) as unknown as TrackedLink;

  beforeEach(() => {
    vi.mocked(resolveLinkPreview).mockReset().mockResolvedValue(preview);
  });

  it('reads a new destination and stores its card on that link', async () => {
    const { service, updateMany } = makeService();

    await expect(service.getCard(makeLink())).resolves.toEqual(card);
    expect(updateMany).toHaveBeenCalledWith({
      data: { card: expect.objectContaining(card) },
      where: expect.objectContaining({
        id: 'link-1',
        organizationId: 'org-1',
        originalUrl: 'https://example.com/p',
      }),
    });
  });

  it('serves a stored card without reading the destination', async () => {
    const { service } = makeService();

    await expect(
      service.getCard(makeLink(storedAt(24 * HOUR_MS))),
    ).resolves.toEqual(card);
    expect(resolveLinkPreview).not.toHaveBeenCalled();
  });

  it('keeps an old card when the destination can no longer be read', async () => {
    vi.mocked(resolveLinkPreview).mockResolvedValue(null);
    const { service } = makeService();

    await expect(
      service.getCard(makeLink(storedAt(8 * 24 * HOUR_MS))),
    ).resolves.toEqual(card);
  });

  it('tries a destination without a card again only after an hour', async () => {
    const missing = { description: null, imageUrl: null, title: null };
    const { service } = makeService();

    await expect(
      service.getCard(makeLink(storedAt(HOUR_MS / 2, missing))),
    ).resolves.toBeNull();
    await expect(
      service.getCard(makeLink(storedAt(2 * HOUR_MS, missing))),
    ).resolves.toEqual(card);
  });

  it('reads the destination once for crawlers that arrive together', async () => {
    const { service } = makeService();
    const link = makeLink();

    await Promise.all([service.getCard(link), service.getCard(link)]);

    expect(resolveLinkPreview).toHaveBeenCalledOnce();
  });

  it('resolves null instead of failing when the card cannot be stored', async () => {
    const { service, updateMany } = makeService();
    updateMany.mockRejectedValue(new Error('db down'));

    await expect(service.getCard(makeLink())).resolves.toBeNull();
  });
});
