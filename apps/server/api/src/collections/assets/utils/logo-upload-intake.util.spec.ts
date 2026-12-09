import { readLogoUploadIntake } from '@api/collections/assets/utils/logo-upload-intake.util';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

type Metadata = { format?: string; height?: number; width?: number };

/** Stands in for the files service: answers with the metadata scripted for the call. */
function files(answer: Metadata | 'refuse' | 'down') {
  const processImage = vi.fn(async () => {
    if (answer === 'refuse') {
      throw Object.assign(new Error('unreadable'), {
        response: { status: 422 },
      });
    }
    if (answer === 'down') {
      throw Object.assign(new Error('connect ECONNREFUSED'), {
        code: 'ECONNREFUSED',
      });
    }
    return { decoder: 'test', metadata: answer, outputs: [] };
  });
  return { files: { processImage }, processImage };
}

function upload(buffer: Buffer, mimetype: string, originalname: string) {
  return { buffer, mimetype, originalname };
}

const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" onload="alert(1)"><rect width="120" height="40"/></svg>',
);

async function refusal(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error: unknown) {
    return error instanceof BadRequestException ? error.message : 'other';
  }
}

describe('readLogoUploadIntake', () => {
  it('sanitizes a brand logo SVG and keeps that markup as the vector', async () => {
    const { files: client, processImage } = files({
      format: 'svg',
      height: 40,
      width: 120,
    });
    const intake = await readLogoUploadIntake(
      upload(SVG, 'image/svg+xml', 'mark.svg'),
      true,
      client,
    );

    expect(intake).toMatchObject({
      contentType: 'image/svg+xml',
      originalFormat: 'svg',
      originalHeight: 40,
      originalWidth: 120,
    });
    expect(intake.vector?.toString()).toBe(intake.body.toString());
    expect(intake.body.toString()).not.toContain('onload');
    // The size is read from the sanitized markup, never from the raw upload.
    expect(processImage).toHaveBeenCalledTimes(1);
    const [sent] = processImage.mock.calls[0] as unknown as [Buffer];
    expect(sent.toString()).not.toContain('onload');
  });

  it('records the format and size of a raster upload and passes it through', async () => {
    const png = Buffer.from('png bytes');
    const { files: client, processImage } = files({
      format: 'png',
      height: 30,
      width: 90,
    });

    const intake = await readLogoUploadIntake(
      upload(png, 'image/png', 'logo.png'),
      true,
      client,
    );

    expect(intake).toEqual({
      body: png,
      contentType: 'image/png',
      originalFormat: 'png',
      originalHeight: 30,
      originalWidth: 90,
    });
    expect(processImage).toHaveBeenCalledWith(
      png,
      expect.objectContaining({ limitInputPixels: 100_000_000 }),
    );
  });

  it('stores a raster the files service cannot read without a size', async () => {
    const png = Buffer.from('not really a png');
    const { files: client } = files('refuse');

    const intake = await readLogoUploadIntake(
      upload(png, 'image/png', 'logo.png'),
      true,
      client,
    );

    expect(intake).toEqual({ body: png, contentType: 'image/png' });
  });

  it('does not mistake a files outage for an unreadable image', async () => {
    const { files: client } = files('down');

    await expect(
      readLogoUploadIntake(
        upload(Buffer.from('x'), 'image/png', 'logo.png'),
        true,
        client,
      ),
    ).rejects.toThrow('ECONNREFUSED');
  });

  it.each([
    [
      'an SVG for anything but a brand logo',
      upload(SVG, 'image/svg+xml', 'banner.svg'),
      false,
      'svg_upload_brand_logo_only',
      files({}).files,
    ],
    [
      'an SVG with no size the renderer can read',
      upload(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'),
        'image/svg+xml',
        'mark.svg',
      ),
      true,
      'svg_logo_unreadable',
      files('refuse').files,
    ],
    [
      'a file named .svg that is not an SVG',
      upload(Buffer.from('<html></html>'), 'image/svg+xml', 'page.svg'),
      true,
      'svg_logo_not_svg',
      files({}).files,
    ],
  ])('refuses %s', async (_case, file, isVectorAllowed, reason, client) => {
    expect(
      await refusal(readLogoUploadIntake(file, isVectorAllowed, client)),
    ).toBe(reason);
  });
});
