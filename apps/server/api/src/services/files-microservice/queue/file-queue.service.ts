import type { UpdateCredentialDto } from '@api/collections/credentials/dto/update-credential.dto';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { disconnectUnlessRefreshedByPeer } from '@api/collections/credentials/utils/credential-refresh-disconnect.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  FILES_REQUEST_TIMEOUT_MS,
  FilesRetryPolicy,
  sendFilesRequest,
} from '@api/services/files-microservice/client/files-request-retry.util';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { requireStoredMediaKey } from '@api/services/media-urls/media-delivery-policy.util';
import { YoutubeOAuth2Util } from '@api/shared/utils/youtube-oauth/youtube-oauth.util';
import { JobState } from '@genfeedai/contracts';
import type {
  IFileProcessingJob,
  IFrameInput,
  IJobCancellationResponse,
  IJobResponse,
  IJobStatusResponse,
  IQueueStats,
  IVideoDimensions,
  IYoutubeUploadData,
} from '@genfeedai/contracts/interfaces';
import { filesServiceAuthHeaders } from '@libs/auth/files-service-key';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { ConflictException, Injectable, Optional } from '@nestjs/common';
import type { AxiosResponse } from 'axios';
import type { Observable } from 'rxjs';

type FileProcessingJob = IFileProcessingJob;
type JobResponse = IJobResponse;
type UpstreamHttpError = {
  response?: {
    status?: number;
  };
};

export type { FileProcessingJob, JobResponse };

@Traced()
@Injectable()
export class FileQueueService {
  private readonly filesServiceUrl: string;

  constructor(
    private readonly configService: ConfigService,

    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
    private readonly credentialsService: CredentialsService,
    @Optional()
    private readonly authorizedMediaUrls?: AuthorizedMediaUrlService,
  ) {
    this.filesServiceUrl =
      this.configService.get('GENFEEDAI_MICROSERVICES_FILES_URL') ??
      'http://localhost:3012';
  }

  /** The internal service key every files-service route requires. */
  private authHeaders(): Record<string, string> {
    return filesServiceAuthHeaders((key) => this.configService.get(key));
  }

  private send<T>(
    operation: string,
    execute: () => Observable<AxiosResponse<T>>,
    options: { retryPolicy?: FilesRetryPolicy } = {},
  ): Promise<AxiosResponse<T>> {
    return sendFilesRequest(execute, {
      ...options,
      logger: this.loggerService,
      operation,
    });
  }

  private requireEncryptedToken(
    value: string | null | undefined,
    label: string,
  ): string {
    if (!value) {
      throw new Error(`${label} is missing`);
    }

    return value;
  }

  private requireConfigString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(`${label} is missing`);
    }

    return value;
  }

  /**
   * Refresh YouTube OAuth token
   */
  private async refreshYoutubeToken(credential: {
    id: string;
    organizationId: string;
    refreshToken: string;
  }): Promise<{
    access_token?: string | null;
    refresh_token?: string | null;
    expiry_date?: number | null;
  }> {
    try {
      // Use centralized OAuth2 client factory
      const oauth2Client = YoutubeOAuth2Util.createClient(
        this.requireConfigString(
          this.configService.get('GOOGLE_OAUTH_CLIENT_ID'),
          'GOOGLE_OAUTH_CLIENT_ID',
        ),
        this.requireConfigString(
          this.configService.get('GOOGLE_OAUTH_CLIENT_SECRET'),
          'GOOGLE_OAUTH_CLIENT_SECRET',
        ),
        this.requireConfigString(
          this.configService.get('YOUTUBE_REDIRECT_URI'),
          'YOUTUBE_REDIRECT_URI',
        ),
      );

      const decryptedRefreshToken = EncryptionUtil.decrypt(
        credential.refreshToken,
      );

      // Set credentials with refresh token
      oauth2Client.setCredentials({
        refresh_token: decryptedRefreshToken,
      });

      // Get new access token (side effect: populates oauth2Client.credentials)
      await oauth2Client.getAccessToken();
      const newCredentials = oauth2Client.credentials;

      if (!newCredentials?.access_token) {
        throw new Error('Failed to obtain access token from refresh');
      }

      // Update credential in database
      const updateData: Partial<UpdateCredentialDto> = {
        accessToken: newCredentials.access_token,
        ...(newCredentials.expiry_date
          ? {
              accessTokenExpiry: new Date(
                newCredentials.expiry_date,
              ).toISOString(),
            }
          : {}),
        isConnected: true,
        ...(newCredentials.refresh_token
          ? { refreshToken: newCredentials.refresh_token }
          : {}),
      };

      await this.credentialsService.patch(credential.id, updateData);

      this.loggerService.log('YouTube token refreshed successfully');

      return newCredentials;
    } catch (error: unknown) {
      this.loggerService.error('Failed to refresh YouTube token', error);

      // Mark credential as disconnected unless a concurrent refresh stored a new token
      const { refreshed } = await disconnectUnlessRefreshedByPeer({
        // A peer's refresh keeps Google's refresh token and replaces only the
        // access token, so either one changing means the channel is fine.
        isRefreshedByPeer: (stored, loaded) =>
          (Boolean(stored.refreshToken) &&
            stored.refreshToken !== loaded.refreshToken) ||
          (Boolean(stored.accessToken) &&
            stored.accessToken !== loaded.accessToken),
        loaded: credential,
        organizationId: credential.organizationId,
        readStored: () =>
          this.credentialsService.findOne({
            id: credential.id,
            organizationId: credential.organizationId,
          }),
        writer: this.credentialsService,
      });
      if (refreshed?.accessToken) {
        return {
          access_token: EncryptionUtil.decrypt(refreshed.accessToken),
          expiry_date: refreshed.accessTokenExpiry
            ? new Date(refreshed.accessTokenExpiry).getTime()
            : null,
          refresh_token: refreshed.refreshToken
            ? EncryptionUtil.decrypt(refreshed.refreshToken)
            : null,
        };
      }

      throw error;
    }
  }

  async processVideo(job: FileProcessingJob): Promise<JobResponse> {
    try {
      const response = await this.send('processVideo', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/process/video`,
          job,
          {
            headers: this.authHeaders(),
            timeout: FILES_REQUEST_TIMEOUT_MS.STANDARD,
          },
        ),
      );
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error('Failed to queue video processing job', error);
      throw error;
    }
  }

  async processImage(job: FileProcessingJob): Promise<JobResponse> {
    try {
      const response = await this.send('processImage', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/process/image`,
          job,
          {
            headers: this.authHeaders(),
            timeout: FILES_REQUEST_TIMEOUT_MS.STANDARD,
          },
        ),
      );
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error('Failed to queue image processing job', error);
      throw error;
    }
  }

  async processFile(job: FileProcessingJob): Promise<JobResponse> {
    try {
      const response = await this.send('processFile', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/process/file`,
          job,
          {
            headers: this.authHeaders(),
            timeout: FILES_REQUEST_TIMEOUT_MS.STANDARD,
          },
        ),
      );
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error('Failed to queue file processing job', error);
      throw error;
    }
  }

  async getJobStatus(jobId: string): Promise<IJobStatusResponse> {
    try {
      const response = await this.send(
        'getJobStatus',
        () =>
          this.httpService.get(
            `${this.filesServiceUrl}/v1/files/job/${jobId}`,
            {
              headers: this.authHeaders(),
              timeout: FILES_REQUEST_TIMEOUT_MS.QUICK,
            },
          ),
        { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
      );
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error(`Failed to get job status for ${jobId}`, error);
      throw error;
    }
  }

  /** Job status, or null when the files service no longer holds the job. */
  async findJobStatus(jobId: string): Promise<IJobStatusResponse | null> {
    try {
      const response = await this.send(
        'getJobStatus',
        () =>
          this.httpService.get(
            `${this.filesServiceUrl}/v1/files/job/${jobId}`,
            {
              headers: this.authHeaders(),
              timeout: FILES_REQUEST_TIMEOUT_MS.QUICK,
            },
          ),
        { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
      );
      return response.data;
    } catch (error: unknown) {
      if ((error as UpstreamHttpError).response?.status === 404) {
        return null;
      }
      this.loggerService.error(`Failed to get job status for ${jobId}`, error);
      throw error;
    }
  }

  async cancelEditorRender(jobId: string): Promise<IJobCancellationResponse> {
    try {
      const response = await this.send('cancelEditorRender', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/job/${jobId}/cancel`,
          {},
          {
            headers: this.authHeaders(),
            timeout: FILES_REQUEST_TIMEOUT_MS.QUICK,
          },
        ),
      );
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error(
        `Failed to cancel editor render ${jobId}`,
        error,
      );
      const status = (error as UpstreamHttpError).response?.status;
      if (status === 404) {
        throw new NotFoundException('Editor render job', jobId);
      }
      if (status === 409) {
        throw new ConflictException('Editor render job is already terminal');
      }
      throw error;
    }
  }

  async waitForJob(
    jobId: string,
    timeout: number = 60000,
  ): Promise<Record<string, unknown>> {
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      const status = await this.getJobStatus(jobId);

      if (status.state === JobState.COMPLETED) {
        // @ts-expect-error TS2322
        return status.result;
      }

      if (status.state === JobState.FAILED) {
        throw new Error(status.failedReason || 'Job failed');
      }

      // Wait 1 second before checking again
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    throw new Error('Job timeout');
  }

  async getQueueStats(): Promise<IQueueStats> {
    try {
      const response = await this.send(
        'getQueueStats',
        () =>
          this.httpService.get(`${this.filesServiceUrl}/v1/files/stats`, {
            headers: this.authHeaders(),
            timeout: FILES_REQUEST_TIMEOUT_MS.QUICK,
          }),
        { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
      );
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error('Failed to get queue statistics', error);
      throw error;
    }
  }

  // Helper methods for common operations
  addWatermark(
    ingredientId: string,
    filePath: string,
    text?: string,
  ): Promise<JobResponse> {
    return this.processFile({
      filePath,
      ingredientId,
      organizationId: 'system',
      params: {
        filePath,
        watermarkText: text,
      },
      type: 'add-watermark',
      userId: 'system',
    });
  }

  createGif(
    ingredientId: string,
    videoPath: string,
    options?: Record<string, unknown>,
  ): Promise<IJobResponse> {
    return this.processVideo({
      ingredientId,
      organizationId: 'system',
      params: {
        inputPath: videoPath,
        ...options,
      },
      type: 'video-to-gif',
      userId: 'system',
    });
  }

  convertToPortrait(
    ingredientId: string,
    videoPath: string,
    dimensions?: IVideoDimensions,
  ): Promise<IJobResponse> {
    return this.processVideo({
      ingredientId,
      organizationId: 'system',
      params: {
        height: dimensions?.height || 1920,
        inputPath: videoPath,
        width: dimensions?.width || 1080,
      },
      type: 'convert-to-portrait',
      userId: 'system',
    });
  }

  prepareAllFiles(
    ingredientId: string,
    frames: IFrameInput[],
    musicId?: string,
  ): Promise<IJobResponse> {
    return this.processFile({
      ingredientId,
      organizationId: 'system',
      params: {
        frames,
        musicId,
      },
      type: 'prepare-all-files',
      userId: 'system',
    });
  }

  cleanupTempFiles(ingredientId: string, delay?: number): Promise<JobResponse> {
    return this.processFile({
      delay,
      ingredientId,
      organizationId: 'system',
      params: {
        isDeleteOutputEnabled: true,
      },
      type: 'cleanup-temp-files',
      userId: 'system',
    });
  }

  async uploadYoutube(data: IYoutubeUploadData): Promise<IJobResponse> {
    try {
      let sourceStorageKey: string | undefined;
      if (this.configService.isAuthorizedMediaDeliveryEnabled) {
        if (!this.authorizedMediaUrls)
          throw new Error('Authorized media issuer is unavailable');
        const [source] = await this.authorizedMediaUrls.readSources(
          data.organizationId,
          [data.ingredientId],
        );
        if (
          !source ||
          !['VIDEO', 'VIDEO_EDIT', 'AVATAR'].includes(source.category)
        )
          throw new Error('YouTube source video is unavailable');
        sourceStorageKey = requireStoredMediaKey(source);
      }
      // Fetch credential from database
      const credential = await this.credentialsService.findOneSelect(
        {
          id: data.credentialId,
          organizationId: data.organizationId,
          isDeleted: false,
          isConnected: true,
        },
        { id: true, refreshToken: true },
      );

      if (!credential) {
        throw new Error('YouTube credential not found or not connected');
      }

      // Refresh token to ensure it's valid
      this.loggerService.log('Refreshing YouTube token before upload');
      await this.refreshYoutubeToken({
        id: credential.id,
        organizationId: data.organizationId,
        refreshToken: this.requireEncryptedToken(
          credential.refreshToken,
          'YouTube refreshToken',
        ),
      });

      // Re-fetch credential to get the refreshed token
      const refreshedCredential = await this.credentialsService.findOneSelect(
        {
          id: data.credentialId,
          organizationId: data.organizationId,
          isDeleted: false,
        },
        { accessToken: true, refreshToken: true },
      );

      if (!refreshedCredential) {
        throw new Error('Failed to fetch refreshed credential');
      }

      // Decrypt tokens before sending to Files microservice
      const decryptedAccessToken = EncryptionUtil.decrypt(
        this.requireEncryptedToken(
          refreshedCredential.accessToken,
          'YouTube accessToken',
        ),
      );
      const decryptedRefreshToken = EncryptionUtil.decrypt(
        this.requireEncryptedToken(
          refreshedCredential.refreshToken,
          'YouTube refreshToken',
        ),
      );

      const response = await this.send('uploadYoutube', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/process/youtube`,
          {
            brandId: data.brandId,
            containsSyntheticMedia: data.containsSyntheticMedia,
            credential: {
              accessToken: decryptedAccessToken,
              clientId: this.configService.get('GOOGLE_OAUTH_CLIENT_ID'),
              clientSecret: this.configService.get(
                'GOOGLE_OAUTH_CLIENT_SECRET',
              ),
              redirectUri: this.configService.get('YOUTUBE_REDIRECT_URI'),
              refreshToken: decryptedRefreshToken,
            },
            description: data.description,
            id: data.postId,
            ingredientId: data.ingredientId,
            ...(sourceStorageKey ? { sourceStorageKey } : {}),
            metadata: {
              websocketUrl: data.websocketUrl || '',
            },
            organizationId: data.organizationId,
            postId: data.postId,
            room: data.room,
            scheduledDate: data.scheduledDate,
            selfDeclaredMadeForKids: data.selfDeclaredMadeForKids,
            // The Files service names its provider-facing YouTube privacy
            // field `status`; the value is visibility, never lifecycle.
            status: data.visibility,
            tags: data.tags,
            title: data.title,
            type: 'upload-youtube',
            userId: data.userId,
          },
          {
            headers: this.authHeaders(),
            timeout: FILES_REQUEST_TIMEOUT_MS.STANDARD,
          },
        ),
      );
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error('Failed to queue YouTube upload job', error);
      throw error;
    }
  }
}
