import { motionProjectCard } from '@api/services/agent-orchestrator/utils/motion-project-card.util';
import { describe, expect, it } from 'vitest';

function project(revision: Record<string, unknown>) {
  return {
    currentRevision: 2,
    id: 'visual-1',
    label: 'Logo sting',
    revisions: [
      {
        number: 2,
        settings: { durationFrames: 150, fps: 30, height: 1080, width: 1920 },
        ...revision,
      },
      { number: 1, progress: 100, status: 'completed' },
    ],
  };
}

describe('motionProjectCard', () => {
  it('shows a render in progress with its progress and a check-in', () => {
    expect(
      motionProjectCard(project({ progress: 35, status: 'authoring' })),
    ).toEqual({
      app: 'motion',
      ctas: [
        {
          action: 'send_prompt',
          label: 'Check progress',
          payload: { prompt: 'How far along is Motion project visual-1?' },
        },
      ],
      facts: ['Revision 2', '0:05'],
      id: 'studio-project-motion-visual-1',
      openHref: '/motion/visual-1',
      progress: 35,
      projectId: 'visual-1',
      projectState: 'running',
      title: 'Logo sting',
      type: 'studio_project_card',
    });
  });

  it.each([
    ['completed', 'completed'],
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
  ])('reads a %s revision as %s, with no progress', (status, projectState) => {
    expect(motionProjectCard(project({ progress: 100, status }))).toMatchObject(
      { projectState },
    );
    expect(
      motionProjectCard(project({ progress: 100, status })),
    ).not.toHaveProperty('progress');
  });

  it('plays each finished output that reached the Library', () => {
    expect(
      motionProjectCard(
        project({
          outputs: [
            { format: 'mp4', ingredientId: 'video-1', url: 'https://cdn/a' },
            { format: 'png', ingredientId: 'still-1', url: 'https://cdn/b' },
            { format: 'mp4', url: 'https://cdn/c' },
          ],
          status: 'completed',
        }),
      )?.previews,
    ).toEqual([
      {
        durationSeconds: 5,
        id: 'output-0',
        media: { ingredientId: 'video-1', kind: 'video' },
      },
      { id: 'output-1', media: { ingredientId: 'still-1', kind: 'image' } },
    ]);
  });

  it.each([
    [undefined],
    [{ creditsPerSecond: 2, isAvailable: true }],
    [{ maximumCredits: 12 }],
  ])('makes no card for a read with no project (%j)', (data) => {
    expect(motionProjectCard(data)).toBeNull();
  });
});
