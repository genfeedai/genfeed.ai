import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { SpeechController } from '@api/collections/speech/controllers/speech.controller';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import type { SpeechToTextService } from '@api/services/speech-to-text/speech-to-text.service';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { Request } from 'express';

const user = {
  id: testId('session-user'),
  organizationId: testId('org'),
  userId: testId('user'),
} as User;
const file = {
  buffer: Buffer.from('speech'),
  originalname: 'clip.webm',
} as Express.Multer.File;
const request = {} as Request;

function setup() {
  const seen: unknown[] = [];
  let outcome = async () => ({
    creditsUsed: 2,
    duration: 31,
    language: 'en',
    text: 'Hello world',
  });
  const transcribe = async (...args: unknown[]) => {
    seen.push(args);
    return outcome();
  };
  return {
    controller: new SpeechController(createMockLogger(), {
      transcribe,
      transcribeUrl: transcribe,
    } as unknown as SpeechToTextService),
    fail: (error: Error) => {
      outcome = async () => {
        throw error;
      };
    },
    seen,
  };
}

const routes: Array<
  [string, (controller: SpeechController) => Promise<unknown>, unknown]
> = [
  [
    'a file',
    (controller) =>
      controller.transcribeAudio(request, user, file, { language: 'en' }),
    { data: file.buffer, filename: 'clip.webm' },
  ],
  [
    'a link',
    (controller) =>
      controller.transcribeUrl(request, user, {
        language: 'en',
        url: 'https://example.com/clip.mp3',
      }),
    'https://example.com/clip.mp3',
  ],
];

describe.each(routes)('SpeechController with %s', (_name, call, source) => {
  it('transcribes for the signed-in organization and reports the charge', async () => {
    const { controller, seen } = setup();

    const response = await call(controller);

    expect(JSON.stringify(response)).toContain('"creditsUsed":2');
    expect(seen).toEqual([
      [
        source,
        expect.objectContaining({
          language: 'en',
          organizationId: user.organizationId,
          userId: user.userId,
        }),
      ],
    ]);
  });

  it('keeps the message and status of a refusal', async () => {
    const { controller, fail } = setup();
    fail(new BusinessLogicException('This audio is longer than 30 minutes.'));

    await expect(call(controller)).rejects.toMatchObject({
      message: 'This audio is longer than 30 minutes.',
      status: 422,
    });
  });

  it('hides why the provider failed', async () => {
    const { controller, fail } = setup();
    fail(new Error('provider key rejected'));

    await expect(call(controller)).rejects.toMatchObject({
      response: {
        detail: 'Transcription failed. Nothing was charged. Try again.',
      },
      status: 500,
    });
  });
});
