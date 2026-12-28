import { createHash, randomUUID } from 'node:crypto';
import { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import { ByokService } from '@api/services/byok/byok.service';
import { ProviderCreditReporter } from '@api/services/integrations/_shared/provider-credit-reporter';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import {
  buildAvatar6Fields,
  buildHeyGenAvatarEngineFields,
  type HeyGenAvatarFit,
} from '@api/services/integrations/heygen/helpers/heygen-avatar-engine';
import {
  catalogPageSchema,
  groupSchema,
  type HeyGenCatalogLook,
  lookSchema,
  toCatalogAvatar,
  voiceSchema,
} from '@api/services/integrations/heygen/helpers/heygen-catalog';
import { readHeyGenLookGroupId } from '@api/services/integrations/heygen/helpers/heygen-look-group';
import { getHeyGenLookUnusableReason } from '@api/services/integrations/heygen/helpers/heygen-look-readiness';
import {
  buildHeyGenSpeechBody,
  countHeyGenSpeechCharacters,
  HEYGEN_SPEECH_MAX_ATTEMPTS,
  HEYGEN_SPEECH_RETRY_BASE_DELAY_MS,
  HEYGEN_SPEECH_RETRYABLE_STATUSES,
  HEYGEN_SPEECH_TIMEOUT_MS,
  HEYGEN_SPEECH_URL,
  HEYGEN_VOICE_CHANGE_TIMEOUT_MS,
  HEYGEN_VOICE_CHANGE_URL,
  mapHeyGenSpeechFailure,
  readHeyGenErrorEnvelope,
  readHeyGenRetryAfter,
  readHeyGenSpeech,
} from '@api/services/integrations/heygen/helpers/heygen-speech';
import {
  buildModelVideoBody,
  HEYGEN_API_ORIGIN,
  HEYGEN_VIDEO_CREATE_PATH,
  type HeyGenVideoCreateBody,
  heyGenVideoStatusUrl,
  readHeyGenVideoId,
  readHeyGenVideoStatus,
} from '@api/services/integrations/heygen/helpers/heygen-video';
import { resolveHeyGenStatusUrl } from '@api/services/integrations/heygen/helpers/heygen-video-translation';
import {
  type HeyGenVoiceListing,
  listPersonalHeyGenVoices,
  listPublicHeyGenVoices,
} from '@api/services/integrations/heygen/helpers/heygen-voice-listing';
import { heyGenAvatarCandidateSchema } from '@api/services/integrations/heygen/heygen-identity.schema';
import type {
  HeyGenAvatarCandidate,
  HeyGenNativeAvatar,
  ResolvedHeyGenConnection,
} from '@api/services/integrations/heygen/heygen-identity.types';
import {
  HEYGEN_NOT_CONNECTED_MESSAGE,
  isHeyGenPlatformKeyEnabled,
} from '@api/services/integrations/heygen/heygen-platform-access';
import type {
  HeyGenSpeechInput as HeyGenSpeechRequest,
  HeyGenSpeechResult,
} from '@api/services/integrations/heygen/heygen-speech.types';
import { ApiKeyCategory, ByokProvider } from '@genfeedai/contracts';
import {
  type AvatarVideoAspectRatio,
  type HeyGenAvatar6Resolution,
  type HeyGenAvatarEngine,
  isHeyGenAvatar6Engine,
} from '@genfeedai/contracts/constants';
import type {
  HeyGenAvatarCatalogPage,
  HeyGenAvatarMotion,
  HeyGenAvatarRef,
  HeyGenCatalogAvatar,
  HeyGenCatalogVoice,
  HeyGenConnectionRef,
} from '@genfeedai/contracts/interfaces';
import type { VideoProviderRequestState } from '@genfeedai/contracts/queue';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpService } from '@nestjs/axios';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';

type HeyGenSpeechInput =
  | string
  | {
      audioUrl?: string;
      inputText?: string;
      voiceId?: string;
    };

@Traced()
@Injectable()
export class HeyGenService {
  private readonly constructorName: string = String(this.constructor.name);
  private readonly endpoint = `${HEYGEN_API_ORIGIN}/v3`;

  constructor(
    private readonly loggerService: LoggerService,
    private readonly httpService: HttpService,
    private readonly apiKeyHelperService: ApiKeyHelperService,
    private readonly byokService: ByokService,
    @Optional() private readonly creditAlerts?: ProviderCreditReporter,
  ) {}

  recordSubmissionStatus(apiKey: string, status: number) {
    if (!this.creditAlerts || !apiKey || apiKey !== this.getApiKey()) return;
    if (status === 402) void this.creditAlerts.refused('heygen');
    else if (status >= 200 && status < 300)
      void this.creditAlerts.recovered('heygen');
  }

  private getApiKey(): string {
    return this.apiKeyHelperService.getApiKey(ApiKeyCategory.HEYGEN);
  }

  /**
   * While the platform key is off, a `platform` reference resolves to the
   * organization's own key, so saved public avatars and voices keep working.
   */
  public async resolveOrganizationConnection(
    organizationId: string,
    kind?: 'byok' | 'platform',
  ): Promise<ResolvedHeyGenConnection> {
    if (kind !== 'platform' || !isHeyGenPlatformKeyEnabled()) {
      const own = await this.lookupOwnConnection(organizationId);
      if (own) return own;
      if (kind === 'byok')
        throw new BadRequestException(
          'Reconnect your personal HeyGen account to use this identity.',
        );
      if (!isHeyGenPlatformKeyEnabled())
        throw new BadRequestException(HEYGEN_NOT_CONNECTED_MESSAGE);
    }
    const connection = this.platformConnection(organizationId);
    if (!connection)
      throw new BadRequestException(
        'The public HeyGen connection is unavailable.',
      );
    return connection;
  }

  private platformConnection(
    organizationId: string,
  ): ResolvedHeyGenConnection | undefined {
    const apiKey = this.getApiKey();
    if (!apiKey) return undefined;
    return {
      apiKey,
      binding: {
        provider: 'heygen',
        kind: 'platform',
        organizationId,
        credentialVersionId: this.platformCredentialVersion(apiKey),
      },
    };
  }

  private async lookupOwnConnection(
    organizationId: string,
  ): Promise<ResolvedHeyGenConnection | undefined> {
    const credential = await this.byokService.lookupApiKeyWithIdentity(
      organizationId,
      ByokProvider.HEYGEN,
    );
    if (!credential) return undefined;
    return {
      apiKey: credential.apiKey,
      binding: {
        provider: 'heygen',
        kind: 'byok',
        organizationId,
        credentialVersionId: credential.credentialId,
      },
    };
  }

  /** The connection that serves HeyGen's public catalogue, if there is one. */
  public async lookupPublicConnection(
    organizationId: string,
  ): Promise<ResolvedHeyGenConnection | undefined> {
    return isHeyGenPlatformKeyEnabled()
      ? this.platformConnection(organizationId)
      : this.lookupOwnConnection(organizationId);
  }

  public platformCredentialVersion(apiKey: string): string {
    return createHash('sha256')
      .update('heygen-platform-credential:v1\0')
      .update(apiKey)
      .digest('hex');
  }

  private async resolveCredential(
    apiKeyOverride?: string,
    organizationId?: string,
  ) {
    if (apiKeyOverride) return { apiKey: apiKeyOverride, hasCustomKey: true };
    const connection = await this.resolveOrganizationConnection(
      organizationId ?? 'platform',
      organizationId ? undefined : 'platform',
    );
    return {
      apiKey: connection.apiKey,
      hasCustomKey: connection.binding.kind === 'byok',
    };
  }

  private async resolveApiKey(
    apiKeyOverride?: string,
    organizationId?: string,
  ): Promise<string> {
    return (await this.resolveCredential(apiKeyOverride, organizationId))
      .apiKey;
  }

  private getHeaders(apiKey: string) {
    return { 'Content-Type': 'application/json', 'X-Api-Key': apiKey };
  }

  /** Renders a trained look with an engine checked against it. */
  public async generateNativeAvatarVideo(
    metadataId: string,
    avatar: HeyGenNativeAvatar,
    voiceInput: HeyGenSpeechInput,
    apiKey: string,
    aspectRatio: AvatarVideoAspectRatio = '9:16',
    engine: HeyGenAvatarEngine = 'avatar_iv',
    resolution?: HeyGenAvatar6Resolution,
    motion?: HeyGenAvatarMotion,
    fit?: HeyGenAvatarFit,
  ): Promise<string> {
    const speech =
      typeof voiceInput === 'string' ? { audioUrl: voiceInput } : voiceInput;
    const engineFields = buildHeyGenAvatarEngineFields(
      avatar,
      engine,
      resolution,
      motion,
    );
    const avatarId = avatar.lookId;
    if (
      !avatarId.trim() ||
      !apiKey ||
      (speech.audioUrl && (speech.voiceId || speech.inputText)) ||
      (!speech.audioUrl &&
        (!speech.voiceId?.trim() || !speech.inputText?.trim()))
    )
      throw new BadRequestException(
        'Choose a native avatar and either authorized audio or a voice with script.',
      );
    return this.submitAvatarVideo(apiKey, {
      type: 'avatar',
      avatar_id: avatarId,
      ...(speech.audioUrl
        ? { audio_url: speech.audioUrl }
        : { script: speech.inputText, voice_id: speech.voiceId }),
      aspect_ratio: aspectRatio,
      fit: fit ?? 'cover',
      resolution: aspectRatio === '1:1' ? '1080p' : '720p',
      // An engine that fixes the resolution (Avatar 6) overrides the default.
      ...engineFields,
      callback_id: metadataId,
    });
  }

  /** Animate an image directly; trained avatar looks use generateNativeAvatarVideo. */
  public async generatePhotoAvatarVideo(
    metadataId: string,
    photoUrl: string,
    voiceInput: HeyGenSpeechInput,
    organizationId?: string,
    _userId?: string,
    apiKeyOverride?: string,
    aspectRatio: AvatarVideoAspectRatio = '9:16',
    engine: HeyGenAvatarEngine = 'avatar_iv',
    resolution: HeyGenAvatar6Resolution = '1080p',
    motion?: HeyGenAvatarMotion,
    fit?: HeyGenAvatarFit,
  ): Promise<string> {
    const speech =
      typeof voiceInput === 'string' ? { audioUrl: voiceInput } : voiceInput;
    const audioUrl = speech.audioUrl?.trim();
    if (engine === 'avatar_v')
      throw new BadRequestException('Avatar V requires a digital twin.');
    if (!photoUrl.trim())
      throw new BadRequestException('A photo URL is required');
    if (!audioUrl && (!speech.voiceId?.trim() || !speech.inputText?.trim())) {
      throw new BadRequestException(
        'Either audioUrl or voiceId with inputText is required for photo avatar generation',
      );
    }
    const apiKey = await this.resolveApiKey(apiKeyOverride, organizationId);
    return this.submitAvatarVideo(apiKey, {
      type: 'image',
      image: { type: 'url', url: photoUrl },
      ...(audioUrl
        ? { audio_url: audioUrl }
        : { script: speech.inputText, voice_id: speech.voiceId }),
      aspect_ratio: aspectRatio,
      fit: fit ?? 'cover',
      ...(isHeyGenAvatar6Engine(engine)
        ? buildAvatar6Fields(engine, resolution, motion)
        : {
            engine: { type: 'avatar_iv' },
            resolution: aspectRatio === '1:1' ? '1080p' : '720p',
          }),
      callback_id: metadataId,
    });
  }

  private async submitAvatarVideo(
    apiKey: string,
    body: Record<string, unknown>,
  ): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      // Never automatically retry an ambiguous paid submission.
      const response = await firstValueFrom(
        this.httpService.post<unknown>(`${this.endpoint}/videos`, body, {
          headers: {
            ...this.getHeaders(apiKey),
            'Idempotency-Key': randomUUID(),
          },
          timeout: 30_000,
        }),
      );
      this.recordSubmissionStatus(apiKey, response.status);
      if (response.status === 402) throw new HeyGenSubmissionRejectedError();
      if (response.status !== 200)
        throw new Error('HeyGen API returned non-200 status');
      const videoId = readHeyGenVideoId(response.data);
      if (!videoId)
        throw new Error('HeyGen submission returned no operation identity');
      return videoId;
    } catch (error: unknown) {
      this.loggerService.error(`${caller} error`, {
        errorType: error instanceof Error ? error.name : 'Unknown',
      });
      if (isAxiosError(error) && error.response?.status === 402) {
        this.recordSubmissionStatus(apiKey, 402);
        throw new HeyGenSubmissionRejectedError();
      }
      throw error;
    }
  }

  /**
   * HeyGen Voice (`heygen-voice-1`) on the synchronous
   * `POST /v3/models/audio/tts`: one request, one WAV url back, no polling.
   * Billed per submitted character, so the result carries the characters
   * counted. Only 502/503/504 are retried, because HeyGen documents those as
   * "did not complete and is safe to retry"; a timeout or dropped connection
   * is ambiguous and is never replayed.
   */
  public async generateSpeech(
    params: HeyGenSpeechRequest & {
      apiKeyOverride?: string;
      organizationId?: string;
    },
  ): Promise<HeyGenSpeechResult> {
    let body: ReturnType<typeof buildHeyGenSpeechBody>;
    try {
      body = buildHeyGenSpeechBody(params);
    } catch (error: unknown) {
      throw new BadRequestException(
        error instanceof Error
          ? error.message
          : 'Invalid HeyGen Voice request.',
      );
    }
    const apiKey = await this.resolveApiKey(
      params.apiKeyOverride,
      params.organizationId,
    );
    return readHeyGenSpeech(
      await this.postAudioModel(
        HEYGEN_SPEECH_URL,
        body,
        {
          headers: this.getHeaders(apiKey),
          timeout: HEYGEN_SPEECH_TIMEOUT_MS,
        },
        apiKey,
      ),
      countHeyGenSpeechCharacters(body.text),
    );
  }

  /**
   * `POST /v3/models/audio/sts`: the same words and timing in another voice.
   * Only instant voices work. The key makes a repeated request return the
   * first result without a second charge.
   */
  public async changeVoice(params: {
    apiKey: string;
    idempotencyKey: string;
    speechUrl: string;
    voiceId: string;
  }): Promise<string> {
    const { audioUrl } = readHeyGenSpeech(
      await this.postAudioModel(
        HEYGEN_VOICE_CHANGE_URL,
        {
          audio: { type: 'url', url: params.speechUrl },
          voice_id: params.voiceId,
        },
        {
          headers: {
            ...this.getHeaders(params.apiKey),
            'Idempotency-Key': params.idempotencyKey,
          },
          timeout: HEYGEN_VOICE_CHANGE_TIMEOUT_MS,
        },
        params.apiKey,
      ),
      0,
    );
    return audioUrl;
  }

  /** One synchronous audio request, retried only when HeyGen says it may be. */
  private async postAudioModel(
    url: string,
    body: unknown,
    options: { headers: Record<string, string>; timeout: number },
    apiKey: string,
  ): Promise<unknown> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    for (let attempt = 1; ; attempt += 1) {
      let status: number;
      let data: unknown;
      let retryAfter: number | undefined;
      try {
        const response = await firstValueFrom(
          this.httpService.post<unknown>(url, body, options),
        );
        this.recordSubmissionStatus(apiKey, response.status);
        if (response.status >= 200 && response.status < 300)
          return response.data;
        status = response.status;
        data = response.data;
        retryAfter = readHeyGenRetryAfter(response.headers);
      } catch (error: unknown) {
        if (!isAxiosError(error) || !error.response) {
          this.loggerService.error(`${caller} error`, {
            errorType: error instanceof Error ? error.name : 'Unknown',
          });
          throw error;
        }
        status = error.response.status;
        this.recordSubmissionStatus(apiKey, status);
        data = error.response.data;
        retryAfter = readHeyGenRetryAfter(error.response.headers);
      }
      if (
        HEYGEN_SPEECH_RETRYABLE_STATUSES.has(status) &&
        attempt < HEYGEN_SPEECH_MAX_ATTEMPTS
      ) {
        await sleep(HEYGEN_SPEECH_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
        continue;
      }
      const { code, param } = readHeyGenErrorEnvelope(data);
      this.loggerService.error(`${caller} error`, {
        code: code ?? null,
        status,
      });
      throw mapHeyGenSpeechFailure(status, code, param, retryAfter);
    }
  }

  public async getVoices(
    organizationId?: string,
    _userId?: string,
    apiKeyOverride?: string,
  ): Promise<HeyGenCatalogVoice[]> {
    const orgId = organizationId ?? 'platform';
    if (apiKeyOverride)
      return this.readVoiceCatalog({
        apiKey: apiKeyOverride,
        binding: { provider: 'heygen', kind: 'byok', organizationId: orgId },
      });
    const voices = await this.readAccessibleCatalog(
      organizationId,
      (connection, ownership) => this.readVoiceCatalog(connection, ownership),
    );
    return voices.map((voice, index) => ({
      ...voice,
      index,
    }));
  }

  /** Stock voices, read live (the fallback for an empty voice table). */
  public getPublicVoices(
    organizationId: string,
  ): Promise<HeyGenCatalogVoice[]> {
    return listPublicHeyGenVoices(this.voiceListing(), organizationId);
  }

  /** The workspace's own HeyGen voices; empty without an entitled BYOK key. */
  public getPersonalVoices(
    organizationId: string,
  ): Promise<HeyGenCatalogVoice[]> {
    return listPersonalHeyGenVoices(this.voiceListing(), organizationId);
  }

  private voiceListing(): HeyGenVoiceListing {
    return {
      constructorName: this.constructorName,
      lookupPersonalConnection: (organizationId) =>
        this.lookupOwnConnection(organizationId),
      lookupPublicConnection: (organizationId) =>
        this.lookupPublicConnection(organizationId),
      readVoiceCatalog: (connection, ownership) =>
        this.readVoiceCatalog(connection, ownership),
      warn: (message, context) => this.loggerService.warn(message, context),
    };
  }

  private async readVoiceCatalog(
    connection: { apiKey: string; binding: HeyGenConnectionRef },
    ownership?: 'public' | 'private',
  ): Promise<HeyGenCatalogVoice[]> {
    const partitions = ownership
      ? [ownership]
      : connection.binding.kind === 'byok'
        ? (['public', 'private'] as const)
        : (['public'] as const);
    const output: HeyGenCatalogVoice[] = [];
    for (const partition of partitions) {
      const items = await this.getCatalog('/voices', connection.apiKey, 100, {
        type: partition,
      });
      for (const item of items) {
        const voice = voiceSchema.parse(item);
        output.push({
          index: output.length,
          name: voice.name,
          gender: voice.gender,
          preview: voice.preview_audio_url ?? '',
          voiceId: voice.voice_id,
          ownership: partition,
          connection: this.savedConnection(connection.binding),
        });
      }
    }
    return output;
  }

  public savedConnection(binding: HeyGenConnectionRef): HeyGenConnectionRef {
    return binding.kind === 'platform'
      ? {
          provider: 'heygen',
          kind: 'platform',
          organizationId: binding.organizationId,
        }
      : { ...binding };
  }

  public async getAvatars(
    organizationId?: string,
    _userId?: string,
    apiKeyOverride?: string,
  ): Promise<HeyGenCatalogAvatar[]> {
    const orgId = organizationId ?? 'platform';
    let avatars: HeyGenCatalogLook[];
    if (apiKeyOverride)
      avatars = await this.readAvatarCatalog({
        apiKey: apiKeyOverride,
        binding: { provider: 'heygen', kind: 'byok', organizationId: orgId },
      });
    else
      avatars = await this.readAccessibleCatalog(
        organizationId,
        (connection, ownership) =>
          this.readAvatarCatalog(connection, ownership),
      );
    return avatars.map((look, index) => toCatalogAvatar(look, index));
  }

  public async getAvatarPage(
    organizationId: string,
    ownership: 'public' | 'private' = 'public',
    cursor?: string,
  ): Promise<HeyGenAvatarCatalogPage> {
    // Check binding storage even for public pages; lookup failure is not absence.
    const own = await this.lookupOwnConnection(organizationId);
    if (!own && (ownership === 'private' || !isHeyGenPlatformKeyEnabled()))
      return { avatars: [], ownership, nextCursor: null };
    const connection =
      own && (ownership === 'private' || !isHeyGenPlatformKeyEnabled())
        ? own
        : await this.resolveOrganizationConnection(organizationId, 'platform');
    const page = await this.readCatalogPage(
      '/avatars/looks',
      connection.apiKey,
      50,
      { ownership },
      cursor,
    );
    const looks = await this.readAvatarCatalog(
      connection,
      ownership,
      page.data,
    );
    return {
      avatars: looks.map((look, index) => toCatalogAvatar(look, index)),
      ownership,
      nextCursor: page.has_more ? (page.next_token ?? null) : null,
    };
  }

  /** Catalogue sources fail independently; identity admission never falls back. */
  private async readAccessibleCatalog<T>(
    organizationId: string | undefined,
    read: (
      connection: ResolvedHeyGenConnection,
      ownership: 'public' | 'private',
    ) => Promise<T[]>,
  ): Promise<T[]> {
    const orgId = organizationId ?? 'platform';
    // Entitlement/storage failures must not be mistaken for a missing binding.
    const own = organizationId
      ? await this.lookupOwnConnection(orgId)
      : undefined;
    const publicConnection = isHeyGenPlatformKeyEnabled()
      ? this.platformConnection(orgId)
      : own;
    if (!organizationId && !publicConnection)
      throw new BadRequestException('Connect HeyGen to load identities.');
    const sources: Promise<T[]>[] = [];
    if (publicConnection) sources.push(read(publicConnection, 'public'));
    if (own) sources.push(read(own, 'private'));
    const results = await Promise.allSettled(sources);
    if (
      results.length &&
      results.every((result) => result.status === 'rejected')
    ) {
      const failure = results.find((result) => result.status === 'rejected');
      throw failure?.reason ?? new Error('HeyGen catalogue is unavailable.');
    }
    return results.flatMap((result) =>
      result.status === 'fulfilled' ? result.value : [],
    );
  }

  /** Ownership comes from a filtered provider response, never from missing fields. */
  private async readAvatarCatalog(
    connection: { apiKey: string; binding: HeyGenConnectionRef },
    ownership?: 'public' | 'private',
    pageItems?: Record<string, unknown>[],
    lookId?: string,
    groupId?: string,
  ): Promise<HeyGenCatalogLook[]> {
    const partitions = ownership
      ? [ownership]
      : connection.binding.kind === 'byok'
        ? (['public', 'private'] as const)
        : (['public'] as const);
    const output: HeyGenCatalogLook[] = [];
    const groups = new Map<string, Promise<z.infer<typeof groupSchema>>>();
    for (const partition of partitions) {
      if (partition === 'private' && connection.binding.kind !== 'byok')
        throw new BadRequestException(
          'Private avatars require your personal HeyGen connection.',
        );
      const items =
        pageItems ??
        (await this.getCatalog(
          '/avatars/looks',
          connection.apiKey,
          50,
          { ownership: partition, ...(groupId ? { group_id: groupId } : {}) },
          lookId,
        ));
      // Five look/group resolutions at a time; groups are deduplicated per request.
      for (let offset = 0; offset < items.length; offset += 5) {
        output.push(
          ...(await Promise.all(
            items.slice(offset, offset + 5).map(async (item) => {
              const look = lookSchema.parse(item);
              let group: z.infer<typeof groupSchema> | undefined;
              let groupUnavailable = false;
              if (partition === 'private' && look.group_id) {
                let pending = groups.get(look.group_id);
                if (!pending) {
                  pending = this.readAvatarGroup(
                    look.group_id,
                    connection.apiKey,
                  );
                  groups.set(look.group_id, pending);
                }
                try {
                  group = await pending;
                } catch {
                  groupUnavailable = true;
                }
              }
              const reason = getHeyGenLookUnusableReason({
                group,
                groupUnavailable,
                look,
                partition,
              });
              const avatarRef: HeyGenAvatarRef = {
                version: 1,
                source: 'heygen-look',
                provider: 'heygen' as const,
                lookId: look.id,
                groupId: look.group_id ?? null,
                ownership: partition,
                label: look.name,
                preview: look.preview_image_url ?? null,
                avatarType: look.avatar_type ?? null,
                supportedEngines: look.supported_api_engines,
                readiness: {
                  lookStatus: look.status ?? null,
                  groupStatus: group?.status ?? null,
                  consentStatus: group?.consent_status ?? null,
                  usable: reason === null,
                  reason,
                },
                connection: this.savedConnection(connection.binding),
              };
              return { avatarRef, gender: look.gender };
            }),
          )),
        );
      }
    }
    return output;
  }

  private async readAvatarGroup(groupId: string, apiKey: string) {
    const response = await firstValueFrom(
      this.httpService.get<unknown>(
        `${this.endpoint}/avatars/${encodeURIComponent(groupId)}`,
        { headers: this.getHeaders(apiKey), timeout: 15_000 },
      ),
    );
    return z.object({ data: groupSchema }).parse(response.data).data;
  }

  public async resolveAvatarSelection(
    candidate: HeyGenAvatarCandidate,
    organizationId: string,
  ): Promise<{
    avatarRef: HeyGenAvatarRef;
    connection: ResolvedHeyGenConnection;
  }> {
    const parsed = heyGenAvatarCandidateSchema.safeParse(candidate);
    if (!parsed.success)
      throw new BadRequestException('Select a valid avatar reference.');
    candidate = parsed.data;
    if (
      candidate.connection &&
      candidate.connection.organizationId !== organizationId
    )
      throw new BadRequestException(
        'This avatar belongs to another organization.',
      );
    const connection = await this.resolveOrganizationConnection(
      organizationId,
      candidate.ownership === 'private'
        ? 'byok'
        : (candidate.connection?.kind ?? 'platform'),
    );
    // A public look is found through its avatar group, not by paging thousands.
    const groupId =
      candidate.ownership === 'public'
        ? (candidate.groupId ??
          (await readHeyGenLookGroupId(
            this.httpService,
            `${this.endpoint}/avatars/looks/${encodeURIComponent(candidate.lookId)}`,
            this.getHeaders(connection.apiKey),
          )))
        : null;
    const catalog = await this.readAvatarCatalog(
      connection,
      candidate.ownership,
      undefined,
      candidate.lookId,
      groupId ?? undefined,
    );
    const avatarRef = catalog.find(
      ({ avatarRef: avatar }) => avatar.lookId === candidate.lookId,
    )?.avatarRef;
    if (!avatarRef)
      throw new BadRequestException(
        'The selected avatar is unavailable on this connection. Reselect an avatar.',
      );
    if (candidate.groupId != null && candidate.groupId !== avatarRef.groupId)
      throw new BadRequestException(
        'The selected look does not belong to this avatar group.',
      );
    if (!avatarRef.readiness.usable)
      throw new BadRequestException(
        avatarRef.readiness.reason ?? 'The selected avatar is unavailable.',
      );
    return { avatarRef, connection };
  }

  public async validateVoiceSelection(
    voiceId: string,
    connection: ResolvedHeyGenConnection,
    ownership?: 'public' | 'private',
  ): Promise<HeyGenCatalogVoice> {
    if (ownership === 'private' && connection.binding.kind !== 'byok')
      throw new BadRequestException(
        'Private voices require your personal HeyGen connection.',
      );
    const voices = await this.readVoiceCatalog(connection, ownership);
    const voice = voices.find((candidate) => candidate.voiceId === voiceId);
    if (!voice)
      throw new BadRequestException(
        'The selected HeyGen voice is unavailable on this connection. Reselect a voice.',
      );
    return { ...voice, connection: this.savedConnection(connection.binding) };
  }

  public async getConnectionStatus(organizationId?: string): Promise<{
    hasCustomKey: boolean;
    isConnected: boolean;
    state: 'disconnected' | 'connected' | 'invalid';
  }> {
    if (!organizationId)
      return { hasCustomKey: false, isConnected: false, state: 'disconnected' };
    const credential = await this.byokService.lookupApiKeyWithIdentity(
      organizationId,
      ByokProvider.HEYGEN,
    );
    if (!credential)
      return { hasCustomKey: false, isConnected: false, state: 'disconnected' };
    try {
      await firstValueFrom(
        this.httpService.get(`${this.endpoint}/users/me`, {
          headers: this.getHeaders(credential.apiKey),
          timeout: 15_000,
        }),
      );
      return { hasCustomKey: true, isConnected: true, state: 'connected' };
    } catch (error) {
      if (
        isAxiosError(error) &&
        [401, 403].includes(error.response?.status ?? 0)
      )
        return { hasCustomKey: true, isConnected: false, state: 'invalid' };
      throw error;
    }
  }

  private async readCatalogPage(
    path: string,
    apiKey: string,
    limit: number,
    filters: Record<string, string>,
    token?: string,
  ): Promise<z.infer<typeof catalogPageSchema>> {
    const response = await firstValueFrom(
      this.httpService.get<unknown>(`${this.endpoint}${path}`, {
        headers: this.getHeaders(apiKey),
        params: { ...filters, limit, ...(token ? { token } : {}) },
        timeout: 15_000,
      }),
    );
    if (response.status !== 200)
      throw new Error('HeyGen API returned non-200 status');
    const data = catalogPageSchema.parse(response.data);
    if (data.has_more && (!data.next_token || data.next_token === token))
      throw new Error('HeyGen returned an invalid catalog cursor');
    return data;
  }

  /** Every page of a HeyGen `/v3` catalog, or the page holding `findId`. */
  public async getCatalog(
    path: string,
    apiKey: string,
    limit: number,
    filters: Record<string, string> = {},
    findId?: string,
  ): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    const seenTokens = new Set<string>();
    let token: string | undefined;
    for (let page = 0; page < 100; page++) {
      const data = await this.readCatalogPage(
        path,
        apiKey,
        limit,
        filters,
        token,
      );
      if (findId) {
        const match = data.data.find((item) => item.id === findId);
        if (match) return [match];
      } else items.push(...data.data);
      if (!data.has_more) return items;
      if (!data.next_token || seenTokens.has(data.next_token))
        throw new Error('HeyGen returned an invalid catalog cursor');
      token = data.next_token;
      seenTokens.add(token);
    }
    throw new Error('HeyGen catalog exceeded the pagination limit');
  }

  /**
   * HeyGen Video (`heygen-video-1`) on `POST /v3/models/videos`.
   * Returns the accepted request for durable polling. Prompt enhancement stays
   * off so the compiled brief is not rewritten.
   */
  public async submitModelVideo(params: {
    apiKeyOverride?: string;
    aspectRatio?: string;
    duration?: number;
    imageUrls?: readonly string[];
    onProviderSubmissionStarted?: () => unknown;
    prompt: string;
    resolution?: string;
    seed?: number;
    videoUrls?: readonly string[];
  }): Promise<string> {
    const apiKey = await this.resolveApiKey(params.apiKeyOverride);
    const body = buildModelVideoBody(params);
    return this.createModelVideo(
      apiKey,
      body,
      params.onProviderSubmissionStarted,
    );
  }

  private async createModelVideo(
    apiKey: string,
    body: HeyGenVideoCreateBody,
    onProviderSubmissionStarted?: () => unknown,
  ): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      await onProviderSubmissionStarted?.();
      const response = await firstValueFrom(
        this.httpService.post(
          `${HEYGEN_API_ORIGIN}${HEYGEN_VIDEO_CREATE_PATH}`,
          body,
          {
            headers: {
              ...this.getHeaders(apiKey),
              'Idempotency-Key': randomUUID(),
            },
          },
        ),
      );
      const videoId = readHeyGenVideoId(response.data);
      if (!videoId) {
        throw new Error('HeyGen Video submission returned no video id.');
      }
      this.recordSubmissionStatus(apiKey, response.status);
      this.loggerService.log(`${caller} submitted ${videoId}`);
      return videoId;
    } catch (error: unknown) {
      if (isAxiosError(error) && error.response?.status === 402) {
        this.recordSubmissionStatus(apiKey, 402);
        throw new HeyGenSubmissionRejectedError();
      }
      if (error instanceof HeyGenSubmissionRejectedError) {
        throw error;
      }
      this.loggerService.error(`${caller} error`, {
        errorType: error instanceof Error ? error.name : 'Unknown',
      });
      throw error;
    }
  }

  /** Reads an accepted render, on the platform key when that key submitted it. */
  async readVideoRequest(
    videoId: string,
    apiKeyOverride?: string,
  ): Promise<VideoProviderRequestState> {
    const apiKey = apiKeyOverride || this.getApiKey();
    if (!apiKey)
      throw new BadRequestException(
        'The public HeyGen connection is unavailable.',
      );
    const result = await this.readModelVideo(videoId, apiKey);
    if (
      result.status === 'completed' &&
      'videoUrl' in result &&
      result.videoUrl
    )
      return { state: 'completed', videoUrl: result.videoUrl };
    if (result.status === 'failed' || result.status === 'cancelled')
      return {
        state: 'failed',
        reason:
          'failureMessage' in result && result.failureMessage
            ? result.failureMessage
            : 'HeyGen video generation failed',
      };
    return { state: 'pending' };
  }

  private async readModelVideo(videoId: string, apiKey: string) {
    try {
      const read = async (url: string): Promise<unknown> => {
        const response = await firstValueFrom(
          this.httpService.get(url, { headers: this.getHeaders(apiKey) }),
        );
        return response.data;
      };
      const statusUrl = await resolveHeyGenStatusUrl(
        videoId,
        heyGenVideoStatusUrl,
        read,
      );
      return statusUrl
        ? readHeyGenVideoStatus(await read(statusUrl))
        : { status: 'pending' };
    } catch (error: unknown) {
      const statusCode = isAxiosError(error)
        ? error.response?.status
        : undefined;
      if (statusCode !== undefined && statusCode < 500) {
        throw error;
      }
      return { status: 'pending' };
    }
  }
}
