import { ElevenLabsAccountVoicesService } from '@api/collections/voices/services/elevenlabs-account-voices.service';
import { ExternalVoiceCatalogService } from '@api/collections/voices/services/external-voice-catalog.service';
import { VoicesService } from '@api/collections/voices/services/voices.service';
import type { ChangeableVoice } from '@api/collections/voices/voice-change.types';
import { scopedWhere } from '@api/index';
import { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import { ElevenLabsConnectionService } from '@api/services/integrations/elevenlabs/services/elevenlabs-connection.service';
import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import {
  FileInputType,
  IngredientCategory,
  VoiceCloneStatus,
  VoiceProvider,
} from '@genfeedai/contracts';
import type { AdMultiplierAccounts } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import type { UploadSource } from '@genfeedai/contracts/interfaces';
import { downloadBounded } from '@libs/security/bounded-download';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const SPEECH_DOWNLOAD_TIMEOUT_MS = 60_000;
const SPEECH_MAX_BYTES = 50 * 1024 * 1024;

/**
 * Says an existing recording in another voice and keeps its words and timing.
 * It runs on the organization's own ElevenLabs or HeyGen account, which that
 * supplier bills; Genfeed charges no credits for it.
 */
@Traced()
@Injectable()
export class VoiceChangeService {
  constructor(
    private readonly voices: VoicesService,
    private readonly accountVoices: ElevenLabsAccountVoicesService,
    private readonly catalog: ExternalVoiceCatalogService,
    private readonly elevenLabs: ElevenLabsService,
    private readonly elevenLabsConnection: ElevenLabsConnectionService,
    private readonly heyGen: HeyGenService,
  ) {}

  /**
   * The provider voice behind a voice id. Refuses one of another organization
   * or brand, one that cannot change a recording, and a missing account.
   */
  async resolve(
    organizationId: string,
    brandId: string,
    voiceId: string,
  ): Promise<ChangeableVoice> {
    const voice = await this.findVoice(organizationId, brandId, voiceId);
    if (voice.provider === VoiceProvider.ELEVENLABS)
      await this.elevenLabsConnection.resolve(organizationId);
    else await this.heyGen.resolveOrganizationConnection(organizationId);
    return voice;
  }

  /** Which supplier accounts this organization can use now. */
  async readAccounts(organizationId: string): Promise<AdMultiplierAccounts> {
    const [elevenLabs, hasHeyGen] = await Promise.all([
      this.elevenLabsConnection.findPersonalConnection(organizationId),
      this.heyGen.resolveOrganizationConnection(organizationId).then(
        () => true,
        (error: unknown) => {
          // A refusal means there is no account; an outage must surface.
          if (error instanceof BadRequestException) return false;
          throw error;
        },
      ),
    ]);
    return { hasElevenLabs: Boolean(elevenLabs), hasHeyGen };
  }

  /** The recording in the new voice, ready to be stored. */
  async change(
    organizationId: string,
    voice: ChangeableVoice,
    speechUrl: string,
  ): Promise<UploadSource> {
    if (voice.provider === VoiceProvider.HEYGEN) {
      const { apiKey } =
        await this.heyGen.resolveOrganizationConnection(organizationId);
      return {
        type: FileInputType.URL,
        url: await this.heyGen.changeVoice({
          apiKey,
          speechUrl,
          voiceId: voice.externalVoiceId,
        }),
      };
    }
    const { apiKey } = await this.elevenLabsConnection.resolve(organizationId);
    const { data } = await downloadBounded(speechUrl, {
      createError: () => new Error('The speech could not be downloaded.'),
      deadlineMs: SPEECH_DOWNLOAD_TIMEOUT_MS,
      destination: { allowPrivateNetwork: false },
      maxBytes: SPEECH_MAX_BYTES,
      timeoutError: new Error('The speech download timed out.'),
    });
    return {
      contentType: 'audio/mpeg',
      data: await this.elevenLabs.changeVoice(
        voice.externalVoiceId,
        { contentType: 'audio/wav', data, filename: 'speech.wav' },
        apiKey,
      ),
      type: FileInputType.BUFFER,
    };
  }

  private async findVoice(
    organizationId: string,
    brandId: string,
    voiceId: string,
  ): Promise<ChangeableVoice> {
    const saved = await this.voices.prisma.ingredient.findFirst({
      select: {
        cloneStatus: true,
        externalVoiceId: true,
        isCloned: true,
        isVoiceActive: true,
        voiceProvider: true,
      },
      where: scopedWhere(organizationId, {
        id: voiceId,
        category: IngredientCategory.VOICE,
        OR: [{ brandId }, { brandId: null }],
      }),
    });
    if (saved?.voiceProvider === VoiceProvider.ELEVENLABS) {
      const { externalVoiceId } = await this.accountVoices.resolveSpeechVoice(
        organizationId,
        voiceId,
      );
      return { externalVoiceId, provider: VoiceProvider.ELEVENLABS };
    }
    if (
      saved?.voiceProvider === VoiceProvider.HEYGEN &&
      saved.isCloned &&
      saved.cloneStatus === VoiceCloneStatus.READY &&
      saved.isVoiceActive !== false &&
      saved.externalVoiceId
    )
      return {
        externalVoiceId: saved.externalVoiceId,
        provider: VoiceProvider.HEYGEN,
      };
    const stock = saved ? null : await this.catalog.findOne(voiceId);
    if (stock?.isActive && stock.externalProvider === VoiceProvider.ELEVENLABS)
      return {
        externalVoiceId: stock.externalId,
        provider: VoiceProvider.ELEVENLABS,
      };
    throw new BadRequestException(
      'Choose an ElevenLabs voice or a voice you cloned with HeyGen, saved for this brand.',
    );
  }
}
