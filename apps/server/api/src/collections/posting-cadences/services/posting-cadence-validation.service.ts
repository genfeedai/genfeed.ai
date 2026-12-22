import {
  assertPlatformAvailable,
  isYoutubeHiddenFrom,
} from '@api/action-origin/youtube-app-only.policy';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import type { ReservationRecord } from './posting-cadence.types';

@Traced()
@Injectable()
export class PostingCadenceValidationService {
  constructor(private readonly prisma: PrismaService) {}

  async assertCredential(
    organizationId: string,
    brandId: string,
    credentialId: string,
  ): Promise<void> {
    const credential = await this.prisma.credential.findFirst({
      select: { id: true, platform: true },
      where: scopedWhere(organizationId, {
        brandId,
        id: credentialId,
      }),
    });
    if (!credential) {
      throw new NotFoundException('Credential', credentialId);
    }
    assertPlatformAvailable(credential.platform);
  }

  /** Refuses an outside caller a cadence or slot on a YouTube channel. */
  async assertChannelAvailable(
    organizationId: string,
    credentialId: string,
  ): Promise<void> {
    if (!isYoutubeHiddenFrom()) return;
    const credential = await this.prisma.credential.findFirst({
      select: { platform: true },
      // A disconnected channel is still YouTube.
      where: scopedWhere(organizationId, {
        id: credentialId,
        isDeleted: undefined,
      }),
    });
    assertPlatformAvailable(credential?.platform);
  }

  /** The stored slot, refused to a caller who may not act on its channel. */
  async findReservation(
    organizationId: string,
    identityKey: string,
  ): Promise<ReservationRecord | null> {
    const reservation = await this.prisma.slotReservation.findFirst({
      where: scopedWhere(organizationId, { identityKey }),
    });
    if (reservation) {
      await this.assertChannelAvailable(
        organizationId,
        reservation.credentialId,
      );
    }
    return reservation;
  }
}
