import {
  PUBLIC_LONG_FORM_ORGANIZATION_ID,
  PUBLIC_LONG_FORM_USER_ID,
  YOUTUBE_LONG_FORM_ACTION_IDS,
  YOUTUBE_LONG_FORM_WORKFLOW_ID,
  YoutubeLongFormWorkflowService,
} from '@api/collections/workflows/services/youtube-long-form-workflow.service';
import type {
  SystemWorkflowActionExecutor,
  SystemWorkflowActionRequest,
  SystemWorkflowGraphDefinition,
} from '@api/collections/workflows/system-workflow-runner.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const UPLOAD_TOKEN = 'u'.repeat(43);
const SOURCE = {
  contentType: 'video/mp4',
  mediaUrl: 'https://cdn.example/ingredients/videos/upload-1.mp4',
  storageKey: 'ingredients/videos/upload-1.mp4',
  title: 'A talk',
  uploadArtifactId: 'artifact-1',
};

const DOCUMENT = {
  content: 'Long-form body',
  outputType: 'newsletter' as const,
  summary: 'Summary',
  title: 'Long-form title',
};

describe('YoutubeLongFormWorkflowService', () => {
  const actions = new Map<string, SystemWorkflowActionExecutor>();
  const workflows = new Map<string, SystemWorkflowGraphDefinition>();
  const runner = {
    registerAction: vi.fn(
      (actionId: string, executor: SystemWorkflowActionExecutor) => {
        actions.set(actionId, executor);
      },
    ),
    registerWorkflow: vi.fn((definition: SystemWorkflowGraphDefinition) => {
      workflows.set(definition.canonicalId, definition);
    }),
    runWorkflow: vi.fn(),
  };
  const config = { isAuthorizedMediaDeliveryEnabled: false };
  const filesClient = { getPresignedDownloadUrlForObjectKey: vi.fn() };
  const whisper = { transcribeUrl: vi.fn() };
  const uploads = { requireUploaded: vi.fn() };
  const fileQueue = { processVideo: vi.fn(), waitForJob: vi.fn() };
  const prisma = {
    $transaction: vi.fn(),
    article: { create: vi.fn() },
    brand: { findFirst: vi.fn() },
    newsletter: { create: vi.fn() },
    prompt: { create: vi.fn() },
    workflowExecution: { findFirst: vi.fn() },
  };

  let service: YoutubeLongFormWorkflowService;

  beforeEach(() => {
    vi.clearAllMocks();
    actions.clear();
    workflows.clear();
    prisma.$transaction.mockImplementation(
      async (operation: (transaction: typeof prisma) => Promise<unknown>) =>
        operation(prisma),
    );
    prisma.brand.findFirst.mockResolvedValue({ id: 'brand-1' });
    uploads.requireUploaded.mockResolvedValue(SOURCE);
    config.isAuthorizedMediaDeliveryEnabled = false;
    service = new YoutubeLongFormWorkflowService(
      config as never,
      fileQueue as never,
      filesClient as never,
      { chatCompletion: vi.fn() } as never,
      prisma as never,
      runner as never,
      uploads as never,
      whisper as never,
    );
    service.onModuleInit();
  });

  it('registers the conversion graph on an uploaded video', () => {
    const conversion = workflows.get(YOUTUBE_LONG_FORM_WORKFLOW_ID);
    expect(conversion).toMatchObject({
      resultNodeId: 'persist-output',
      version: 3,
    });
    expect(conversion?.definition.inputVariables).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'uploadToken',
          required: true,
          type: 'string',
        }),
        expect.objectContaining({
          defaultValue: 'article',
          key: 'outputType',
          required: true,
        }),
        expect.objectContaining({
          defaultValue: 'account',
          key: 'persistence',
        }),
      ]),
    );
    expect(conversion?.definition.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'register-audio',
          target: 'transcribe-audio',
        }),
      ]),
    );
  });

  it('reads the uploaded video the token names, never a pasted link', async () => {
    const resolveSource = actions.get(
      YOUTUBE_LONG_FORM_ACTION_IDS.RESOLVE_SOURCE,
    );

    await expect(
      resolveSource?.(actionRequest({ uploadToken: UPLOAD_TOKEN })),
    ).resolves.toEqual(SOURCE);
    await expect(
      resolveSource?.(
        actionRequest({ youtubeUrl: 'https://youtu.be/abc12345' }),
      ),
    ).rejects.toThrow('uploadToken');
  });

  it('refuses an expired upload before starting a paid run', async () => {
    uploads.requireUploaded.mockRejectedValue(new Error('expired'));

    await expect(
      service.runPublic(UPLOAD_TOKEN, DOCUMENT.outputType),
    ).rejects.toThrow('expired');
    expect(runner.runWorkflow).not.toHaveBeenCalled();
  });

  it('runs the public tool as an ephemeral preview under the public workflow principal', async () => {
    runner.runWorkflow.mockResolvedValue({
      provenance: { executionId: 'execution-public' },
      result: DOCUMENT,
    });

    const result = await service.runPublic(
      UPLOAD_TOKEN,
      DOCUMENT.outputType,
    );

    expect(runner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: YOUTUBE_LONG_FORM_WORKFLOW_ID,
        inputValues: expect.objectContaining({
          persistence: 'preview',
          uploadToken: UPLOAD_TOKEN,
        }),
        metadata: expect.objectContaining({
          executionRetention: {
            purgeAfterHours: 24,
            scrubNodePayloads: 'all',
          },
        }),
        organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
        userId: PUBLIC_LONG_FORM_USER_ID,
      }),
    );
    expect(result).toEqual({ ...DOCUMENT, executionId: 'execution-public' });
  });

  it('runs authenticated conversion with the real tenant ownership context', async () => {
    runner.runWorkflow.mockResolvedValue({
      provenance: { executionId: 'execution-account' },
      result: {
        ...DOCUMENT,
        contentId: 'newsletter-1',
      },
    });

    const result = await service.runAuthenticated({
      brandId: 'brand-1',
      organizationId: 'org-1',
      outputType: DOCUMENT.outputType,
      uploadToken: UPLOAD_TOKEN,
      userId: 'user-1',
    });

    expect(runner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: YOUTUBE_LONG_FORM_WORKFLOW_ID,
        inputValues: expect.objectContaining({
          brandId: 'brand-1',
          persistence: 'account',
          uploadToken: UPLOAD_TOKEN,
        }),
        metadata: expect.objectContaining({
          executionRetention: {
            scrubNodePayloads: expect.arrayContaining([
              'extract-audio',
              'transcribe-audio',
              'transform-text',
            ]),
          },
        }),
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    );
    expect(result).toMatchObject({
      contentId: 'newsletter-1',
      executionId: 'execution-account',
    });
  });

  describe('extracting audio', () => {
    async function extract(kind: 'account' | 'preview') {
      fileQueue.processVideo.mockResolvedValue({ jobId: 'job-1' });
      fileQueue.waitForJob.mockResolvedValue({
        s3Key: 'audio.mp3',
        url: 'https://cdn.example/audio.mp3',
      });
      const extract = actions.get(YOUTUBE_LONG_FORM_ACTION_IDS.EXTRACT_AUDIO);
      await extract?.(
        kind === 'preview'
          ? actionRequest({ source: SOURCE })
          : actionRequest(
              { source: SOURCE },
              { organizationId: 'org-1', userId: 'user-1' },
            ),
      );
      return fileQueue.processVideo.mock.calls[0]?.[0]?.params;
    }

    it.each(['account', 'preview'] as const)(
      'reads the stored upload and limits an %s run to one hour',
      async (kind) => {
        expect(await extract(kind)).toEqual({
          maxDurationSeconds: 3600,
          s3Key: SOURCE.storageKey,
        });
      },
    );
  });

  describe('transcribing audio', () => {
    const MEDIA = {
      audioStorageKey: 'workflow-audio/audio.mp3',
      audioUrl: 'https://cdn.example/workflow-audio/audio.mp3',
      title: 'A talk',
    };

    async function transcribe() {
      whisper.transcribeUrl.mockResolvedValue({
        language: 'en',
        text: 'Hello there',
      });
      const transcribeAudio = actions.get(
        YOUTUBE_LONG_FORM_ACTION_IDS.TRANSCRIBE_AUDIO,
      );
      await transcribeAudio?.(actionRequest({ media: MEDIA }));
    }

    it('reads the audio from the CDN when media delivery is not authorized', async () => {
      await transcribe();

      expect(whisper.transcribeUrl).toHaveBeenCalledWith(MEDIA.audioUrl);
      expect(
        filesClient.getPresignedDownloadUrlForObjectKey,
      ).not.toHaveBeenCalled();
    });

    it('signs the extracted audio key under authorized media delivery, where the CDN URL answers 403', async () => {
      config.isAuthorizedMediaDeliveryEnabled = true;
      filesClient.getPresignedDownloadUrlForObjectKey.mockResolvedValue(
        'https://bucket.s3.example/signed',
      );

      await transcribe();

      expect(
        filesClient.getPresignedDownloadUrlForObjectKey,
      ).toHaveBeenCalledWith(MEDIA.audioStorageKey);
      expect(whisper.transcribeUrl).toHaveBeenCalledWith(
        'https://bucket.s3.example/signed',
      );
    });
  });

  it('returns public preview output without creating an article or newsletter', async () => {
    const persist = actions.get(YOUTUBE_LONG_FORM_ACTION_IDS.PERSIST_OUTPUT);
    expect(persist).toBeDefined();

    const result = await persist?.(
      actionRequest({ document: DOCUMENT, persistence: 'preview' }),
    );

    expect(result).toEqual(DOCUMENT);
    expect(prisma.article.create).not.toHaveBeenCalled();
    expect(prisma.newsletter.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('stores an article as sanitized HTML', async () => {
    prisma.article.create.mockResolvedValue({ id: 'article-1' });
    prisma.prompt.create.mockResolvedValue({ id: 'prompt-1' });
    const persist = actions.get(YOUTUBE_LONG_FORM_ACTION_IDS.PERSIST_OUTPUT);

    await persist?.(
      actionRequest(
        {
          brandId: 'brand-1',
          document: {
            ...DOCUMENT,
            content:
              '## Section\n\nHello **world**.\n\n<script>alert(1)</script>',
            outputType: 'article',
          },
          persistence: 'account',
        },
        { organizationId: 'org-1', userId: 'user-1' },
      ),
    );

    const created = prisma.article.create.mock.calls[0]?.[0].data.content;
    expect(created).toContain('<h2');
    expect(created).toContain('Section');
    expect(created).toContain('<strong>world</strong>');
    expect(created).not.toContain('<script');
    expect(created).not.toContain('alert(1)');
    expect(created).not.toContain('## Section');
    expect(prisma.newsletter.create).not.toHaveBeenCalled();
  });

  it('persists the selected newsletter with real org, user, brand, and source reference', async () => {
    prisma.newsletter.create.mockResolvedValue({ id: 'newsletter-1' });
    const persist = actions.get(YOUTUBE_LONG_FORM_ACTION_IDS.PERSIST_OUTPUT);

    const result = await persist?.(
      actionRequest(
        {
          brandId: 'brand-1',
          document: DOCUMENT,
          persistence: 'account',
        },
        { organizationId: 'org-1', userId: 'user-1' },
      ),
    );

    expect(prisma.newsletter.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          brandId: 'brand-1',
          organizationId: 'org-1',
          sourceRefs: [
            {
              label: DOCUMENT.title,
              sourceType: 'manual',
            },
          ],
          userId: 'user-1',
        }),
      }),
    );
    expect(result).toMatchObject({
      contentId: 'newsletter-1',
    });
  });

  it('rejects durable persistence under the synthetic public principal', async () => {
    const persist = actions.get(YOUTUBE_LONG_FORM_ACTION_IDS.PERSIST_OUTPUT);

    await expect(
      persist?.(
        actionRequest(
          { document: DOCUMENT, persistence: 'account' },
          {
            organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
            userId: PUBLIC_LONG_FORM_USER_ID,
          },
        ),
      ),
    ).rejects.toThrow('Authenticated account ownership is required');
    expect(prisma.newsletter.create).not.toHaveBeenCalled();
  });
});

function actionRequest(
  input: Record<string, unknown>,
  context: { organizationId: string; userId: string } = {
    organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
    userId: PUBLIC_LONG_FORM_USER_ID,
  },
): SystemWorkflowActionRequest {
  return {
    context: {
      executionId: 'execution-1',
      organizationId: context.organizationId,
      runId: 'run-1',
      userId: context.userId,
      workflowId: 'workflow-1',
    },
    input,
    provenance: {
      executionId: 'execution-1',
      workflowId: 'workflow-1',
      workflowLabel: 'Video to Long-form Text',
    },
  } as SystemWorkflowActionRequest;
}
