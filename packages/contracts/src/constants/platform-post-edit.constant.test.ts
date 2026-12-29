import { describe, expect, it } from 'vitest';
import { supportsPostDeletionOnPlatform } from './platform-post-deletion.constant';
import {
  getPostEditCapability,
  isPostTextEditableOnPlatform,
} from './platform-post-edit.constant';

describe('changing a published Facebook post', () => {
  it('offers a text edit without a title, and a delete', () => {
    expect(getPostEditCapability('FACEBOOK')).toEqual({ title: false });
    expect(supportsPostDeletionOnPlatform('facebook')).toBe(true);
  });

  it.each([
    ['facebook', '1001_2002', true],
    ['FACEBOOK', '1001_2002', true],
    ['facebook', '3003', false],
    ['facebook', null, false],
    ['mastodon', '3003', true],
    ['twitter', '1001_2002', false],
    [undefined, '1001_2002', false],
  ])('%s post %s: text editable is %s', (platform, externalId, expected) => {
    expect(isPostTextEditableOnPlatform(platform, externalId)).toBe(expected);
  });
});
