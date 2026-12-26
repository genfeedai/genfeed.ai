import { createSystemWorkflowEngine } from '@api/collections/workflows/fixtures/system-workflow-engine.fixture';
import { WORKFLOW_ARTIFACT_ACTION_IDS } from '@api/collections/workflows/services/workflow-artifact-lifecycle.service';
import {
  YOUTUBE_LONG_FORM_WORKFLOW_ID,
  YoutubeLongFormWorkflowService,
} from '@api/collections/workflows/services/youtube-long-form-workflow.service';
import { describe, expect, it, vi } from 'vitest';

const DOCUMENT = {
  content: '## Post better\n\nVolume is not a strategy.',
  summary: 'Quality beats volume.',
  title: 'Post better, not more',
};

/**
 * Runs the published video-to-article graph through the real engine. Only the
 * upload lookup, files service, speech model and text model are stubbed.
 */
describe('video to long-form workflow engine execution', () => {
  it('writes an article from the words spoken in the video', async () => {
    const engine = createSystemWorkflowEngine();
    engine.runner.registerAction(
      WORKFLOW_ARTIFACT_ACTION_IDS.REGISTER,
      async () => ({
        artifactId: 'artifact-1',
        expiresAt: '2026-12-27T12:00:00.000Z',
        state: 'ACTIVE',
      }),
    );
    const chatCompletion = vi.fn().mockResolvedValue({
      choices: [
        {
          message: {
            tool_calls: [
              {
                function: {
                  arguments: JSON.stringify(DOCUMENT),
                  name: 'submit_long_form_document',
                },
              },
            ],
          },
        },
      ],
    });
    new YoutubeLongFormWorkflowService(
      { isAuthorizedMediaDeliveryEnabled: false } as never,
      {
        processVideo: vi.fn().mockResolvedValue({ jobId: 'job-1' }),
        waitForJob: vi.fn().mockResolvedValue({
          s3Key: 'audio.mp3',
          url: 'https://cdn.example/audio.mp3',
        }),
      } as never,
      {} as never,
      { chatCompletion } as never,
      {} as never,
      engine.runner,
      {
        requireUploaded: vi.fn().mockResolvedValue({
          contentType: 'video/mp4',
          mediaUrl: 'https://cdn.example/ingredients/videos/upload-1.mp4',
          storageKey: 'ingredients/videos/upload-1.mp4',
          title: 'A talk',
          uploadArtifactId: 'artifact-0',
        }),
      } as never,
      {
        transcribeUrl: vi.fn().mockResolvedValue({
          duration: 40,
          language: 'en',
          segments: [],
          srt: '',
          text: 'Most teams post more. The good ones post better.',
        }),
      } as never,
    ).onModuleInit();

    const { errors, output } = await engine.run(YOUTUBE_LONG_FORM_WORKFLOW_ID, {
      outputType: 'article',
      persistence: 'preview',
      uploadToken: 'u'.repeat(43),
    });

    expect(errors).toEqual([]);
    expect(output).toEqual({ ...DOCUMENT, outputType: 'article' });
    expect(chatCompletion.mock.calls[0]?.[0].messages[1].content).toBe(
      'Video title: A talk\n\nTranscript:\nMost teams post more. The good ones post better.',
    );
  });
});
