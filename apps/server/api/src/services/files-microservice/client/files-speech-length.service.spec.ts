import { FilesSpeechLengthService } from '@api/services/files-microservice/client/files-speech-length.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import type FormData from 'form-data';
import { of, throwError } from 'rxjs';

function measure(error?: unknown) {
  const sent: { body: string; url: string }[] = [];
  const service = new FilesSpeechLengthService(
    {
      post: (url: string, form: FormData) => {
        sent.push({ body: form.getBuffer().toString(), url });
        return error ? throwError(() => error) : of({ data: { seconds: 31 } });
      },
    } as unknown as HttpService,
    asConfigService({ get: () => 'https://files.test' }),
    createMockLogger(),
  );
  return {
    result: service.measureSeconds(Buffer.from('speech bytes'), 'clip.webm'),
    sent,
  };
}

function refusal(status: number) {
  return Object.assign(new Error('refused'), { response: { status } });
}

describe('FilesSpeechLengthService', () => {
  it('sends the audio itself and returns the measured length', async () => {
    const { result, sent } = measure();

    await expect(result).resolves.toBe(31);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://files.test/v1/files/speech-length');
    expect(sent[0]?.body).toContain('speech bytes');
  });

  it('tells a file without readable sound apart from a failing service', async () => {
    await expect(measure(refusal(422)).result).resolves.toBeUndefined();
    await expect(measure(refusal(500)).result).rejects.toThrow('refused');
  });
});
