import {
  buildSelfHostedUploadBody,
  isSelfHostedUploadUrl,
} from '@genfeedai/helpers/media/signed-upload.helper';
import { describe, expect, it } from 'vitest';

describe('isSelfHostedUploadUrl', () => {
  it.each([
    ['http://localhost:3010/v1/files/upload', true],
    ['https://files.example.test/v1/files/upload?uploadToken=abc', true],
    [
      'https://bucket.s3.amazonaws.com/v1/files/upload?X-Amz-Signature=a',
      false,
    ],
    ['https://storage.example.test/ingredients/images/1?signature=a', false],
  ])('classifies %s', (uploadUrl, expected) => {
    expect(isSelfHostedUploadUrl(uploadUrl)).toBe(expected);
  });
});

describe('buildSelfHostedUploadBody', () => {
  it('sends the file as a base64 source under the asset key and type', () => {
    expect(
      buildSelfHostedUploadBody({
        contentType: 'image/png',
        dataUrl: 'data:image/png;base64,aGk=',
        key: 'ingredient-1',
        type: 'images',
      }),
    ).toEqual({
      key: 'ingredient-1',
      source: {
        contentType: 'image/png',
        data: 'data:image/png;base64,aGk=',
        type: 'base64',
      },
      type: 'images',
    });
  });
});
