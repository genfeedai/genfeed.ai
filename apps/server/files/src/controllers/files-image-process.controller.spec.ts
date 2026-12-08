import { FilesImageProcessController } from '@files/controllers/files-image-process.controller';
import { ImageProcessService } from '@files/services/image-process/image-process.service';
import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

describe('FilesImageProcessController', () => {
  const controller = new FilesImageProcessController(new ImageProcessService());

  it('answers 400 for a body that is not a valid request, before decoding', async () => {
    await expect(
      controller.process({ inputBase64: 42 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.process(undefined)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('decodes a valid request and returns what the service made', async () => {
    const source = await sharp({
      create: {
        background: { b: 0, g: 0, r: 255 },
        channels: 3,
        height: 20,
        width: 30,
      },
    })
      .png()
      .toBuffer();

    const result = await controller.process({
      inputBase64: source.toString('base64'),
      outputs: [
        {
          encode: { format: 'png' },
          steps: [{ fit: 'inside', height: 10, op: 'resize', width: 10 }],
        },
      ],
    });

    expect(result.metadata).toMatchObject({
      format: 'png',
      height: 20,
      width: 30,
    });
    expect(result.outputs[0]).toMatchObject({ format: 'png', width: 10 });
  });
});
