import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { resolveLinkPreview } from '@api/shared/utils/link-preview/link-preview.util';
import { type TrackedLink, toPrismaJson } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Logger } from '@nestjs/common';

const CARD_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** An unreadable destination is tried again after this, not per crawler hit. */
const MISSING_CARD_TTL_MS = 60 * 60 * 1000;

export type LinkCard = {
  description: string | null;
  imageUrl: string | null;
  title: string;
};

type StoredLinkCard = Omit<LinkCard, 'title'> & {
  fetchedAt: string;
  title: string | null;
};

function readStoredCard(value: unknown): StoredLinkCard | null {
  if (!value || typeof value !== 'object' || !('fetchedAt' in value)) {
    return null;
  }
  return value as StoredLinkCard;
}

function toLinkCard(stored: StoredLinkCard | null): LinkCard | null {
  return stored?.title
    ? {
        description: stored.description,
        imageUrl: stored.imageUrl,
        title: stored.title,
      }
    : null;
}

/**
 * Keeps the preview card (title, description, image) of a short link's
 * destination, so social crawlers get it without reading the destination.
 */
@Traced()
@Injectable()
export class LinkCardService {
  private readonly logger = new Logger(LinkCardService.name);
  private readonly pending = new Map<string, Promise<LinkCard | null>>();

  constructor(private readonly prisma: PrismaService) {}

  /** Null when the destination shares no readable title. Never throws. */
  async getCard(link: TrackedLink): Promise<LinkCard | null> {
    const stored = readStoredCard(link.card);
    const ttl = stored?.title ? CARD_TTL_MS : MISSING_CARD_TTL_MS;
    if (stored && Date.now() - Date.parse(stored.fetchedAt) < ttl) {
      return toLinkCard(stored);
    }

    // Concurrent crawlers share one read. It also ends a destination that
    // leads back to this link: the nested request waits for the same read.
    const running = this.pending.get(link.id);
    if (running !== undefined) return running;

    const refresh = this.refreshCard(link, stored).finally(() => {
      this.pending.delete(link.id);
    });
    this.pending.set(link.id, refresh);
    return refresh;
  }

  private async refreshCard(
    link: TrackedLink,
    previous: StoredLinkCard | null,
  ): Promise<LinkCard | null> {
    try {
      const preview = await resolveLinkPreview(link.originalUrl);
      const card: StoredLinkCard = {
        description: preview
          ? preview.description
          : (previous?.description ?? null),
        fetchedAt: new Date().toISOString(),
        imageUrl: preview ? preview.imageUrl : (previous?.imageUrl ?? null),
        title: preview?.title ?? previous?.title ?? null,
      };
      // Matching the destination keeps a slow read from storing the old
      // page's card on a link that was edited meanwhile.
      await this.prisma.trackedLink.updateMany({
        data: { card: toPrismaJson(card) },
        where: scopedWhere(link.organizationId, {
          id: link.id,
          originalUrl: link.originalUrl,
        }),
      });
      return toLinkCard(card);
    } catch (error: unknown) {
      this.logger.warn(`Link card not refreshed: ${link.id}`, {
        error: error instanceof Error ? error.message : String(error),
      });
      return toLinkCard(previous);
    }
  }
}
