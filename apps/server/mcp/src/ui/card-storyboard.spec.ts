import { buildCardStoryboard, storyboardLines } from '@mcp/ui/card-storyboard';

const run = {
  format: '9:16',
  shots: [
    {
      action: 'She releases the plane. Her hand stays in view.',
      cuts: [],
      durationSeconds: 5,
      id: 'shot-1',
      ordinal: 1,
      stillAssetId: 'still-1',
      stillState: 'fresh',
    },
    {
      action: 'The plane dives.',
      cuts: [
        { endSeconds: 7, framing: 'Wide dive', startSeconds: 0 },
        {
          camera: 'Tilt',
          endSeconds: 15,
          framing: 'Torn wing',
          startSeconds: 7,
        },
      ],
      durationSeconds: 15,
      final: { assetId: 'clip-2', isCurrent: true, state: 'ready' },
      id: 'shot-2',
      ordinal: 2,
      stillState: 'missing',
    },
  ],
};

describe('buildCardStoryboard', () => {
  it('times one frame per shot and per cut of a clip', () => {
    const board = buildCardStoryboard(run);

    expect(board?.totalSeconds).toBe(20);
    expect(board?.isPortrait).toBe(true);
    expect(board?.frames.map(({ label, time }) => [time, label])).toEqual([
      ['00–05s', 'She releases the plane'],
      ['05–12s', 'Wide dive'],
      ['12–20s', 'Torn wing'],
    ]);
    expect(board?.frames.map(({ media }) => media)).toEqual([
      { assetId: 'still-1', kind: 'image' },
      { assetId: 'clip-2', atSeconds: 0, kind: 'video' },
      { assetId: 'clip-2', atSeconds: 7, kind: 'video' },
    ]);
  });

  it('keeps frames with no picture and stops timing at an unknown length', () => {
    const board = buildCardStoryboard({
      shots: [
        { action: 'One', durationSeconds: null, id: 'a', ordinal: 1 },
        {
          action: 'Two',
          durationSeconds: 3,
          id: 'b',
          ordinal: 2,
          stillAssetId: 'old',
          stillState: 'stale',
        },
      ],
    });

    expect(board?.totalSeconds).toBeUndefined();
    expect(board?.frames.map(({ time }) => time)).toEqual(['', '']);
    expect(board?.frames.map(({ media }) => media)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('writes the frames out for clients without cards', () => {
    const board = buildCardStoryboard(run);

    expect(board && storyboardLines(board).join('\n')).toContain(
      '3. 12–20s · Torn wing\n   Camera: Tilt\n   The plane dives.',
    );
  });

  it('has nothing to show without shots', () => {
    expect(buildCardStoryboard({ quote: { total: 4 } })).toBeUndefined();
  });
});
