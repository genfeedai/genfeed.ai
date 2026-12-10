import { describe, expect, it, vi } from 'vitest';
import { WorkspaceTaskQualityService } from './workspace-task-quality.service';

const input = {
  outputType: 'post',
  request: 'Write a founder post',
  summaries: ['A concrete founder story.'],
};
const valid = {
  dimensions: [{ label: 'clarity', score: 0.9 }],
  gate: 'pass',
  score: 0.9,
  suggestedFixes: [],
};
function setup(value: unknown, offline = false) {
  const dispatcher = {
    completeStructured: vi.fn(async (request) => {
      if (offline) throw new Error('offline');
      return request.schema.parse(value);
    }),
  };
  return new WorkspaceTaskQualityService(
    dispatcher as never,
    { warn: vi.fn() } as never,
  );
}
describe('workspace quality evidence', () => {
  it('records an evaluated result from a valid structured judgment', async () => {
    expect(await setup(valid).assess(input, 'org')).toMatchObject({
      assessmentState: 'evaluated',
      score: 0.9,
      gate: 'pass',
    });
  });
  it.each([
    null,
    {},
    { ...valid, score: 'great' },
    { ...valid, dimensions: [] },
    { ...valid, score: 2 },
  ])('does not fabricate quality from invalid evidence %j', async (value) => {
    expect(await setup(value).assess(input, 'org')).toMatchObject({
      assessmentState: 'unavailable',
      score: null,
      dimensions: [],
      gate: 'needs_revision',
    });
  });
  it('does not score long text highly when the judge is offline', async () => {
    const result = await setup(null, true).assess(
      { ...input, summaries: ['x'.repeat(5000)], platforms: ['x'] },
      'org',
    );
    expect(result.score).toBeNull();
    expect(result.summary).toContain('unavailable');
  });
});
