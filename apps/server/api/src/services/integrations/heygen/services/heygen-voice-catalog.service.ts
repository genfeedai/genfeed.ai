import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { VoiceProvider } from '@genfeedai/contracts';
import type {
  HeyGenCatalogVoice,
  HeyGenConnectionRef,
  HeyGenGender,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

function readStoredGender(providerData: unknown): HeyGenGender | null {
  if (!providerData || typeof providerData !== 'object') return null;
  const gender = (providerData as { gender?: unknown }).gender;
  return gender === 'male' || gender === 'female' ? gender : null;
}

/**
 * Stock avatar-video voices. HeyGen's public catalogue is 300+ voices behind
 * paged requests, so the playground reads the copy the voice-catalog cron
 * already stores; only a workspace's own voices are read live.
 */
@Traced()
@Injectable()
export class HeyGenVoiceCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly heygenService: HeyGenService,
  ) {}

  async getVoices(organizationId: string): Promise<HeyGenCatalogVoice[]> {
    // A voice no connection can speak is not listed.
    const connection =
      await this.heygenService.lookupPublicConnection(organizationId);
    const [stored, personal] = await Promise.all([
      connection
        ? this.readStoredPublicVoices(
            this.heygenService.savedConnection(connection.binding),
          )
        : [],
      this.heygenService.getPersonalVoices(organizationId),
    ]);
    // Before the first sync the table is empty; read the live catalogue once.
    const publicVoices =
      stored.length > 0
        ? stored
        : await this.heygenService.getPublicVoices(organizationId);
    return [...publicVoices, ...personal].map((voice, index) => ({
      ...voice,
      index,
    }));
  }

  private async readStoredPublicVoices(
    connection: HeyGenConnectionRef,
  ): Promise<HeyGenCatalogVoice[]> {
    const rows = await this.prisma.externalVoice.findMany({
      orderBy: [{ isFeatured: 'desc' }, { name: 'asc' }],
      where: {
        externalProvider: VoiceProvider.HEYGEN,
        isActive: true,
        isDefaultSelectable: true,
      },
      select: {
        externalId: true,
        name: true,
        providerData: true,
        sampleAudioUrl: true,
      },
    });
    return rows.map(
      (row, index): HeyGenCatalogVoice => ({
        connection,
        gender: readStoredGender(row.providerData),
        index,
        name: row.name,
        ownership: 'public',
        preview: row.sampleAudioUrl ?? '',
        voiceId: row.externalId,
      }),
    );
  }
}
