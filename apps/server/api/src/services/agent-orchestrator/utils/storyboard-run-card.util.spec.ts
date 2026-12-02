import { storyboardRunCard } from '@api/services/agent-orchestrator/utils/storyboard-run-card.util';
import { describe, expect, it } from 'vitest';

const RUN = {
  isPlanApproved: false,
  revision: 3,
  runId: 'run-1',
  state: 'storyboard',
  title: 'Spring launch',
};

describe('storyboardRunCard', () => {
  it('shows the slides of a slideshow plan and offers to approve it', () => {
    expect(
      storyboardRunCard({
        ...RUN,
        longForm: null,
        slideshow: {
          caption: 'Three reasons',
          format: '4:5',
          slides: [
            { description: 'Hook', id: 'slide-1' },
            { description: 'Proof', id: 'slide-2' },
          ],
        },
      }),
    ).toEqual({
      app: 'storyboard',
      ctas: [
        {
          action: 'send_prompt',
          label: 'Approve the plan',
          payload: { prompt: 'Approve the plan of storyboard run-1.' },
        },
      ],
      facts: ['2 slides'],
      id: 'studio-project-storyboard-run-1',
      openHref: '/storyboard/run-1',
      previewAspect: 'portrait',
      previews: [
        { caption: 'Hook', id: 'slide-1' },
        { caption: 'Proof', id: 'slide-2' },
      ],
      projectId: 'run-1',
      projectState: 'draft',
      title: 'Spring launch',
      type: 'studio_project_card',
    });
  });

  it('shows the segments of a long-form run with their total length', () => {
    expect(
      storyboardRunCard({
        ...RUN,
        isPlanApproved: true,
        longForm: {
          segments: [
            {
              estimatedSeconds: 40,
              id: 'segment-1',
              narration: 'Why now',
              sectionLabel: 'Intro',
            },
            { estimatedSeconds: 50, id: 'segment-2', narration: 'The demo' },
          ],
        },
        slideshow: null,
        state: 'generating',
      }),
    ).toMatchObject({
      ctas: [{ label: 'Check progress' }],
      facts: ['2 segments', '1:30'],
      previewAspect: 'landscape',
      previews: [
        { caption: 'Intro', durationSeconds: 40, id: 'segment-1' },
        { caption: 'The demo', durationSeconds: 50, id: 'segment-2' },
      ],
      projectState: 'running',
    });
  });

  it('shows the shots of a realistic video', () => {
    expect(
      storyboardRunCard({
        ...RUN,
        format: '9:16',
        shots: [
          { action: 'Pour the coffee', durationSeconds: 4, id: 'shot-1' },
          { action: 'Smile', durationSeconds: 3, id: 'shot-2' },
        ],
        state: 'ready',
      }),
    ).toMatchObject({
      facts: ['2 shots', '0:07'],
      previewAspect: 'portrait',
      projectState: 'completed',
    });
  });

  it.each([
    [undefined],
    [{ quote: { credits: 40 } }],
    [{ executionState: 'draft', postId: 'post-1' }],
    [{ ...RUN, slideshow: null, state: 'unknown' }],
  ])('makes no card for a result with no run summary (%j)', (data) => {
    expect(storyboardRunCard(data)).toBeNull();
  });
});
