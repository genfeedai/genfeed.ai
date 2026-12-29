import {
  buildSingleSerializer,
  nestedRel,
  rel,
} from '@serializers/builders/serializer.builder';
import { activitySerializerConfig } from '@serializers/configs/common/activity.config';
import { ingredientSerializerConfig } from '@serializers/configs/content/ingredient.config';
import { postSerializerConfig } from '@serializers/configs/content/post.config';
import { videoSerializerConfig } from '@serializers/configs/content/video.config';
import { describe, expect, it } from 'vitest';

const output = (adDialogue?: Record<string, unknown>) => ({
  generationHarness: {
    originalPrompt: 'A selfie ad.',
    status: 'skipped',
    ...(adDialogue ? { adDialogue } : {}),
  },
  id: 'video-1',
});
const waiting = () => output({ script: 'Try this.', status: 'pending' });
const NOT_CHECKED = {
  reasonCode: 'not_requested',
  script: 'Try this.',
  status: 'not_checked',
};

describe('a speech check that never comes', () => {
  it.each([
    ['a video', videoSerializerConfig, waiting()],
    ['an output', ingredientSerializerConfig, waiting()],
    ['a list', ingredientSerializerConfig, [output(), waiting()]],
    [
      'the activity feed',
      activitySerializerConfig,
      { id: 'activity-1', ingredient: waiting() },
    ],
    [
      'a post',
      postSerializerConfig,
      { id: 'post-1', ingredients: [waiting()] },
    ],
    [
      'an output two levels down',
      {
        attributes: ['post'],
        post: nestedRel('post', ['ingredient'], {
          ingredient: rel('ingredient', ['generationHarness']),
        }),
        type: 'thing',
      },
      { id: 'thing-1', post: { id: 'post-1', ingredient: waiting() } },
    ],
  ])('is returned as not checked in %s', (_name, config, payload) => {
    const before = JSON.stringify(payload);
    const text = JSON.stringify(
      buildSingleSerializer('server', config).serialize(payload),
    );
    expect(text).toContain(JSON.stringify(NOT_CHECKED).slice(1, 30));
    expect(text).toContain('"status":"not_checked"');
    expect(text).toContain('A selfie ad.');
    expect(text).not.toContain('"pending"');
    expect(JSON.stringify(payload)).toBe(before);
  });

  it('keeps the result of a check that did run', () => {
    const done = { script: 'Try this.', status: 'needs_review' };
    expect(
      JSON.stringify(
        buildSingleSerializer('server', videoSerializerConfig).serialize(
          output(done),
        ),
      ),
    ).toContain(JSON.stringify(done));
  });
});
