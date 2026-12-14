import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import ModelBenchmarkComparisonSection from '@public/models/[slug]/model-benchmark-comparison';
import { buildModelBenchmarkSummary } from '@public/models/[slug]/model-benchmark-loader';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

const SAMPLE_MODEL: PublicModelDetail = {
  aspectRatios: ['16:9'],
  capabilities: ['text-to-video'],
  category: 'video',
  cost: 150,
  costPerUnit: 30,
  defaultDuration: 5,
  durations: [2, 45],
  hasAudioToggle: true,
  hasEndFrame: true,
  hasResolutionOptions: true,
  id: 'model-happywan',
  isDefault: false,
  isHighlighted: true,
  key: 'alibaba/happywan',
  label: 'HappyWan',
  marginMultiplier: 1.5,
  maxOutputs: 4,
  maxReferences: 50,
  minCost: 60,
  priceHistory: [],
  pricingType: 'per-second',
  provider: 'replicate',
  providers: [],
  qualityTier: 'high',
  recommendedFor: [],
  slug: 'alibaba-happywan',
  speedTier: 'medium',
  supportsFeatures: [],
};

const CONTESTANTS = [
  {
    addedAt: '2026-12-08T00:00:00.000Z',
    id: 'alibaba.happywan',
    isCompiled: false,
    label: 'HappyWan',
    mediums: ['video' as const],
    modelId: 'alibaba/happywan',
    provider: 'alibaba',
    retiredAt: null,
  },
  {
    addedAt: '2026-12-08T00:00:00.000Z',
    id: 'kwaivgi.kling-v3-pro',
    isCompiled: false,
    label: 'Kling 3.0 Pro',
    mediums: ['video' as const],
    modelId: 'kwaivgi/kling-v3-pro',
    provider: 'kwaivgi',
    retiredAt: null,
  },
];

const TASKS = [
  {
    id: 'native-audio-dialogue',
    isDraft: false,
    medium: 'video' as const,
    outputSpec: { aspectRatio: '16:9', count: 1, durationSeconds: 8 },
    prompt:
      'Close-up street interview in warm rain; presenter speaks clearly over distant traffic.',
    rationale: 'Tests synchronized speech and ambient audio separation.',
    referenceRoles: ['none'],
    rubric: ['Lip sync accuracy', 'Natural voice cadence'],
    title: 'Native audio dialogue',
    variants: [
      {
        id: 'v-coffee-shop',
        prompt:
          'Founder explains a product launch inside a sunlit espresso bar with clinking cups.',
      },
    ],
    version: 1,
  },
];

describe('buildModelBenchmarkSummary + ModelBenchmarkComparisonSection', () => {
  it('returns null for non-image/video categories', () => {
    const result = buildModelBenchmarkSummary({
      category: 'language',
      contestants: CONTESTANTS,
      matchesJsonl: '',
      modelKey: 'openai/gpt-6-luna',
      season: null,
      tasks: TASKS,
    });
    expect(result).toBeNull();
  });

  it('orients the subject model on the left, resolves variant prompt, and renders side-by-side comparison', () => {
    const matchesJsonl = JSON.stringify({
      a: {
        artifactUrl: 'https://cdn.genfeed.test/kling.mp4',
        contestantId: 'kwaivgi.kling-v3-pro',
        seed: 11,
        settings: { resolution: '1080p' },
      },
      b: {
        artifactUrl: 'https://cdn.genfeed.test/happywan.mp4',
        contestantId: 'alibaba.happywan',
        seed: 42,
        settings: { audio: true, resolution: '1080p' },
      },
      id: 'match-001',
      recordedAt: '2026-12-08T10:00:00.000Z',
      seasonId: 's2-video',
      state: 'recorded',
      taskId: 'native-audio-dialogue',
      variantId: 'v-coffee-shop',
      verdict: 'b',
      votes: [{ choice: 'b' }, { choice: 'b' }, { choice: 'a' }],
    });

    const summary = buildModelBenchmarkSummary({
      category: 'video',
      contestants: CONTESTANTS,
      matchesJsonl,
      modelKey: 'alibaba/happywan',
      season: {
        announcedAt: '2026-12-01T00:00:00.000Z',
        closedAt: null,
        contestantIds: ['alibaba.happywan', 'kwaivgi.kling-v3-pro'],
        id: 's2-video',
        ladder: [
          {
            contestantId: 'alibaba.happywan',
            losses: 1,
            matches: 4,
            rank: 1,
            rating: 1542,
            voids: 0,
            wins: 3,
          },
        ],
        matchCount: 4,
        medium: 'video',
        openedAt: '2026-12-02T00:00:00.000Z',
        state: 'open',
        taskIds: ['native-audio-dialogue'],
        title: 'Season Two Video',
        updatedAt: '2026-12-08T10:00:00.000Z',
      },
      tasks: TASKS,
    });

    expect(summary?.standing?.rank).toBe(1);
    expect(summary?.comparisons).toHaveLength(1);
    expect(summary?.comparisons[0]?.subject.contestantId).toBe(
      'alibaba.happywan',
    );
    expect(summary?.comparisons[0]?.verdict).toBe('subject');
    expect(summary?.comparisons[0]?.subjectVotes).toBe(2);
    expect(summary?.comparisons[0]?.opponentVotes).toBe(1);

    if (!summary) throw new Error('expected summary');
    render(
      <ModelBenchmarkComparisonSection
        benchmark={summary}
        model={SAMPLE_MODEL}
      />,
    );

    expect(
      screen.getByText(
        'Founder explains a product launch inside a sunlit espresso bar with clinking cups.',
      ),
    ).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Play video' })).toHaveLength(
      2,
    );
    expect(screen.getByText('Judge pick')).toBeTruthy();
    expect(screen.getByText(/2-1 votes/)).toBeTruthy();
    const opponentLink = screen.getByRole('link', { name: 'Kling 3.0 Pro' });
    expect(opponentLink.getAttribute('href')).toBe(
      '/models/kwaivgi-kling-v3-pro',
    );
    const shareLink = screen.getByRole('link', {
      name: /Share comparison on X/i,
    });
    expect(shareLink.getAttribute('href')).toContain(
      encodeURIComponent('https://genfeed.ai/models/alibaba-happywan'),
    );
  });

  it('shows truthful standardized benchmark prompt suite when no matches are recorded yet', () => {
    const summary = buildModelBenchmarkSummary({
      category: 'video',
      contestants: CONTESTANTS,
      matchesJsonl: '',
      modelKey: 'alibaba/happywan',
      season: null,
      tasks: TASKS,
    });

    if (!summary) throw new Error('expected summary');
    const { container } = render(
      <ModelBenchmarkComparisonSection
        benchmark={summary}
        model={SAMPLE_MODEL}
      />,
    );

    expect(screen.getByText('Same-prompt benchmark prompts')).toBeTruthy();
    expect(
      screen.getByText(
        'Close-up street interview in warm rain; presenter speaks clearly over distant traffic.',
      ),
    ).toBeTruthy();
    expect(screen.getByText(/No match recorded yet/)).toBeTruthy();
    expect(container.querySelector('select')).toBeNull();

    const trigger = screen.getByRole('combobox', {
      name: 'Select benchmark prompt',
    });
    fireEvent.click(trigger);
    expect(
      screen.getByRole('link', { name: /View full benchmark/i }),
    ).toBeTruthy();
  });
});
