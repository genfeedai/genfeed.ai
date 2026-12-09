import { detectEventUploadImageType } from '@api/events/event-upload-image.util';
import { describe, expect, it } from 'vitest';

describe('detectEventUploadImageType', () => {
  it('reads a JPEG from its first bytes', () => {
    expect(
      detectEventUploadImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00])),
    ).toEqual({ contentType: 'image/jpeg', extension: 'jpg' });
  });

  it('reads a PNG from its signature', () => {
    expect(
      detectEventUploadImageType(
        Buffer.concat([
          Buffer.from('89504e470d0a1a0a', 'hex'),
          Buffer.from('rest'),
        ]),
      ),
    ).toEqual({ contentType: 'image/png', extension: 'png' });
  });

  it('reads a WebP from its RIFF header', () => {
    expect(
      detectEventUploadImageType(
        Buffer.concat([
          Buffer.from('RIFF'),
          Buffer.from([0, 0, 0, 0]),
          Buffer.from('WEBPVP8 '),
        ]),
      ),
    ).toEqual({ contentType: 'image/webp', extension: 'webp' });
  });

  it('refuses anything else, whatever the file is called', () => {
    expect(detectEventUploadImageType(Buffer.from('<svg></svg>'))).toBeNull();
    expect(detectEventUploadImageType(Buffer.from('GIF89a'))).toBeNull();
    expect(detectEventUploadImageType(Buffer.alloc(0))).toBeNull();
  });
});
