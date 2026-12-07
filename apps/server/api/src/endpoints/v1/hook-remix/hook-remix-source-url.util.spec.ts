import { assertHookRemixSourceUrl } from '@api/endpoints/v1/hook-remix/hook-remix-source-url.util';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

describe('assertHookRemixSourceUrl', () => {
  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/shorts/dQw4w9WgXcQ',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
  ])('accepts %s', (url) => {
    expect(() => assertHookRemixSourceUrl(url)).not.toThrow();
  });

  it.each([
    'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://169.254.169.254/latest/meta-data/',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://localhost:3012/v1/files/job/1',
    'https://10.0.0.5/video.mp4',
    'https://www.youtube.com.attacker.example/watch?v=x',
    'https://www.youtube.com@attacker.example/watch?v=x',
    'https://user:pass@www.youtube.com/watch?v=x',
    'https://attacker.example/video.mp4',
    'file:///etc/passwd',
    'ftp://www.youtube.com/watch?v=x',
    '--exec=id',
    '',
  ])('rejects %s', (url) => {
    expect(() => assertHookRemixSourceUrl(url)).toThrow(BadRequestException);
  });
});
