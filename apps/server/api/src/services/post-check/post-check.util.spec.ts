import {
  atPosition,
  bannedWordsFinding,
  findChannelFaults,
  findFileFaults,
  postMediaKind,
} from '@api/services/post-check/post-check.util';
import type { VideoQaReport } from '@genfeedai/contracts/types';
import { describe, expect, it } from 'vitest';

function look(report: Partial<VideoQaReport> = {}, detectLog = '') {
  return {
    inspection: { detectLog } as never,
    report: {
      blackSegments: [],
      decodeOk: true,
      durationSeconds: 10,
      freezeSegments: [],
      height: 1920,
      streams: [{ codecType: 'video' }, { codecType: 'audio' }],
      width: 1080,
      ...report,
    } as VideoQaReport,
  };
}

const codes = (findings: Array<{ code: string }>) =>
  findings.map(({ code }) => code);

describe('what the post check says about a file', () => {
  it('finds nothing wrong with a normal video', () => {
    expect(findFileFaults('video', look())).toEqual([]);
  });

  it('says only that a broken file does not open', () => {
    expect(
      findFileFaults(
        'video',
        look({ blackSegments: [{ end: 10, start: 0 }], decodeOk: false }),
      ),
    ).toEqual([
      { code: 'does_not_open', message: 'The video does not open correctly.' },
    ]);
  });

  it('names a black stretch of two seconds or more, not a fade', () => {
    expect(
      findFileFaults('video', look({ blackSegments: [{ end: 1, start: 0 }] })),
    ).toEqual([]);
    expect(
      findFileFaults('video', look({ blackSegments: [{ end: 7, start: 3 }] })),
    ).toEqual([
      { code: 'black', message: 'The video is black from 0:03 to 0:07.' },
    ]);
  });

  it('calls a video silent only when it has a sound track with no sound', () => {
    const signalAnalysis = {
      silenceSegments: [{ end: 10, start: 0 }],
    } as VideoQaReport['signalAnalysis'];
    expect(codes(findFileFaults('video', look({ signalAnalysis })))).toEqual([
      'silent',
    ]);
    const streams = [{ codecType: 'video' }] as VideoQaReport['streams'];
    expect(findFileFaults('video', look({ signalAnalysis, streams }))).toEqual(
      [],
    );
  });

  it('does not also call a fully black video frozen', () => {
    const whole = [{ end: 10, start: 0 }];
    expect(
      codes(
        findFileFaults(
          'video',
          look({ blackSegments: whole, freezeSegments: whole }),
        ),
      ),
    ).toEqual(['black']);
    expect(
      codes(findFileFaults('video', look({ freezeSegments: whole }))),
    ).toEqual(['frozen']);
  });
});

describe('what the post check says about a channel', () => {
  const size = (width: number, height: number, durationSeconds = 10) => ({
    durationSeconds,
    height,
    width,
  });

  it('flags a wide video on TikTok and not a tall one', () => {
    const channel = { platform: 'tiktok' };
    expect(findChannelFaults('video', size(1080, 1920), channel)).toEqual([]);
    const [finding] = findChannelFaults('video', size(1920, 1080), channel);
    expect(finding.code).toBe('shape');
    expect(finding.message).toContain('1920x1080');
    expect(finding.message).toContain('TikTok');
  });

  it('does not hold a Story to the shapes of the feed', () => {
    expect(
      codes(
        findChannelFaults('image', size(300, 1920), {
          placement: 'story',
          platform: 'instagram',
        }),
      ),
    ).not.toContain('shape');
  });

  it('flags a video longer than the channel takes', () => {
    expect(
      codes(
        findChannelFaults('video', size(1080, 1920, 100_000), {
          platform: 'tiktok',
        }),
      ),
    ).toEqual(['length']);
  });

  it('says nothing about a channel it knows no rules for', () => {
    expect(
      findChannelFaults('video', size(1, 1000), { platform: 'nowhere' }),
    ).toEqual([]);
  });
});

describe('how findings read', () => {
  it('quotes the words the brand does not allow', () => {
    expect(bannedWordsFinding([])).toEqual([]);
    expect(bannedWordsFinding(['cheap', 'game changer'])[0].message).toBe(
      'The text uses words your brand does not allow: "cheap", "game changer".',
    );
  });

  it('says which file is meant only when there are several', () => {
    const finding = { code: 'blank' as const, message: 'Flat.' };
    expect(atPosition([finding], 1, 1)[0].message).toBe('Flat.');
    expect(atPosition([finding], 2, 3)[0].message).toBe('File 2 of 3: Flat.');
  });

  it('looks at pictures and videos only', () => {
    expect(postMediaKind('VIDEO')).toBe('video');
    expect(postMediaKind('IMAGE')).toBe('image');
    expect(postMediaKind('MUSIC')).toBeUndefined();
  });
});
