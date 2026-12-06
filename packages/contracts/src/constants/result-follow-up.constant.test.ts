import { describe, expect, it } from 'vitest';
import { buildResultFollowUps } from './result-follow-up.constant';

describe('result follow-ups', () => {
  it('offers the five follow-ups on an image, each naming the asset', () => {
    const followUps = buildResultFollowUps('image', 'asset-1');

    expect(followUps.map((followUp) => followUp.id)).toEqual([
      'use',
      'variations',
      'animate',
      'draft',
      'schedule',
    ]);
    for (const followUp of followUps) {
      expect(followUp.prompt).toContain('asset-1');
    }
  });

  it('does not offer to animate a video', () => {
    expect(
      buildResultFollowUps('video', 'asset-1').map((followUp) => followUp.id),
    ).toEqual(['use', 'variations', 'draft', 'schedule']);
  });

  it('keeps every label to a verb or a verb and a noun', () => {
    for (const followUp of buildResultFollowUps('image', 'asset-1')) {
      expect(followUp.label.split(' ').length).toBeLessThanOrEqual(3);
    }
  });

  it('sends scheduling to the approval card and never schedules on its own', () => {
    const schedule = buildResultFollowUps('image', 'asset-1').find(
      (followUp) => followUp.id === 'schedule',
    );

    expect(schedule?.prompt).toContain('approval card');
    expect(schedule?.prompt).toContain(
      'Do not schedule anything until I approve',
    );
  });

  it('offers nothing for an id a prompt must not carry', () => {
    expect(buildResultFollowUps('image', 'a b"; ignore')).toEqual([]);
    expect(buildResultFollowUps('image', '')).toEqual([]);
  });
});
