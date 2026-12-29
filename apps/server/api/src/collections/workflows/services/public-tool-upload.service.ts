import { randomBytes, randomUUID } from 'node:crypto';
import { hashToken, toBase64Url } from '@api/auth/shared/pkce.util';
import { WORKFLOW_ARTIFACT_ACTION_IDS } from '@api/collections/workflows/services/workflow-artifact-lifecycle.service';
import {
  PUBLIC_LONG_FORM_ORGANIZATION_ID,
  PUBLIC_LONG_FORM_USER_ID,
} from '@api/collections/workflows/services/youtube-long-form-workflow.constants';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { assertPresignedUploadAllowed } from '@api/services/uploads/presigned-upload-policy.util';
import { createGenfeedActionNode } from '@genfeedai/actions';
import { IngredientCategory } from '@genfeedai/contracts';
import { PUBLIC_TOOL_UPLOAD_MAX_BYTES } from '@genfeedai/contracts/constants';
import type { IPublicToolUpload } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { resolveIngredientMediaUrl } from '@libs/media/media-url.util';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import type Redis from 'ioredis';

export const PUBLIC_TOOL_UPLOAD_WORKFLOW_ID = 'public-tool-upload.register';

const FILE_EXTENSION = /\.[^.]*$/;
const UPLOAD_PREFIX = 'public-tool-upload:';
/** The upload URL lives one hour; the token leaves time to use the file after. */
const UPLOAD_TOKEN_TTL_SECONDS = 2 * 60 * 60;
const UPLOAD_URL_TTL_SECONDS = 60 * 60;
const UPLOAD_TYPE = 'videos';

/** A video a website visitor uploaded, as the free tools read it. */
export type UploadedVideoSource = {
  contentType: string;
  mediaUrl: string;
  storageKey: string;
  title: string;
  uploadArtifactId: string;
};

/**
 * Temporary uploads for the website's free tools. The visitor has no account,
 * so an opaque token names the upload and the stored object is registered as a
 * workflow artifact: the artifact sweep deletes it a day later unless someone
 * claims it into a workspace.
 */
@Traced()
@Injectable()
export class PublicToolUploadService implements OnModuleInit {
  constructor(
    private readonly configService: ConfigService,
    private readonly filesClientService: FilesClientService,
    private readonly redisService: RedisService,
    private readonly runner: SystemWorkflowRunnerService,
  ) {}

  onModuleInit(): void {
    this.runner.registerWorkflow({
      canonicalId: PUBLIC_TOOL_UPLOAD_WORKFLOW_ID,
      definition: {
        edges: [],
        inputVariables: [
          {
            key: 'storageKey',
            label: 'Storage key',
            required: true,
            type: 'string',
          },
        ],
        nodes: [
          createGenfeedActionNode({
            actionId: WORKFLOW_ARTIFACT_ACTION_IDS.REGISTER,
            id: 'register-upload',
            inputVariableKeys: ['storageKey'],
            label: 'Register temporary upload',
            parameters: {
              kind: 'source-video',
              producerNodeId: 'register-upload',
              retentionPolicy: 'ttl',
            },
            position: { x: 0, y: 120 },
          }),
        ],
      },
      description:
        'Registers one website visitor upload for deletion unless it is claimed.',
      label: 'Public Tool Upload',
      resultNodeId: 'register-upload',
      retention: SystemWorkflowRetention.KEPT,
      version: 1,
    });
  }

  async prepare(input: {
    contentType: string;
    filename: string;
    sizeBytes: number;
  }): Promise<IPublicToolUpload> {
    const redis = this.requireRedis();
    const contentType = assertPresignedUploadAllowed({
      category: IngredientCategory.VIDEO,
      contentType: input.contentType,
      maxBytesOverride: PUBLIC_TOOL_UPLOAD_MAX_BYTES,
      sizeBytes: input.sizeBytes,
    });
    const uploadKey = randomUUID();
    const presigned = await this.filesClientService.getPresignedUploadUrl(
      uploadKey,
      UPLOAD_TYPE,
      contentType,
      PUBLIC_TOOL_UPLOAD_MAX_BYTES,
      input.sizeBytes,
    );
    const mediaUrl = resolveIngredientMediaUrl(
      { s3Key: presigned.s3Key },
      this.configService.cdnUrl,
    );
    if (!presigned.s3Key || !mediaUrl) {
      throw this.unavailable();
    }

    // Registered before the URL leaves the server, so no visitor can store an
    // object the sweep does not know about.
    const { result } = await this.runner.runWorkflow<{ artifactId: string }>({
      actionType: PUBLIC_TOOL_UPLOAD_WORKFLOW_ID,
      canonicalId: PUBLIC_TOOL_UPLOAD_WORKFLOW_ID,
      inputValues: { storageKey: presigned.s3Key },
      metadata: { origin: 'website-free-tool' },
      organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
      source: 'PublicToolUploadService.prepare',
      userId: PUBLIC_LONG_FORM_USER_ID,
    });

    const uploadToken = toBase64Url(randomBytes(32));
    const source: UploadedVideoSource = {
      contentType,
      mediaUrl,
      storageKey: presigned.s3Key,
      title: this.titleFromFilename(input.filename),
      uploadArtifactId: result.artifactId,
    };
    await redis.set(
      this.uploadKey(uploadToken),
      JSON.stringify(source),
      'EX',
      UPLOAD_TOKEN_TTL_SECONDS,
    );
    return {
      expiresIn: UPLOAD_URL_TTL_SECONDS,
      id: uploadKey,
      uploadToken,
      uploadUrl: presigned.uploadUrl,
    };
  }

  /** Refuse a missing, expired or unfinished upload before any paid work. */
  async requireUploaded(uploadToken: string): Promise<UploadedVideoSource> {
    const stored = await this.requireRedis().get(this.uploadKey(uploadToken));
    if (!stored) {
      throw new BadRequestException({
        code: 'public_tool_upload_expired',
        detail: 'This upload has expired. Upload your video again.',
        title: 'Bad Request',
      });
    }
    const source = JSON.parse(stored) as UploadedVideoSource;
    if (
      !(await this.filesClientService.storedObjectExists(source.storageKey))
    ) {
      throw new BadRequestException({
        code: 'public_tool_upload_incomplete',
        detail: 'Your video did not finish uploading. Upload it again.',
        title: 'Bad Request',
      });
    }
    return source;
  }

  private titleFromFilename(filename: string): string {
    return filename.replace(FILE_EXTENSION, '').trim() || 'Uploaded video';
  }

  private uploadKey(uploadToken: string): string {
    return `${UPLOAD_PREFIX}${hashToken(uploadToken)}`;
  }

  private requireRedis(): Redis {
    const client = this.redisService.getPublisher();
    if (!client) {
      throw this.unavailable();
    }
    return client;
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 'public_tool_upload_unavailable',
      detail: 'Uploads are temporarily unavailable. Please try again.',
      title: 'Service Unavailable',
    });
  }
}
