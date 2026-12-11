import {
  BORDER_MIN_SHARE,
  buildGenerationJudgeVerdict,
  END_FRAME_MIN_SIMILARITY,
  readBorders,
} from '@api/services/generation-judge/generation-judge-verdict.util';
import { buildVideoQaReport } from '@genfeedai/workflows/video-qa';
import { describe, expect, it } from 'vitest';

const PROBE = JSON.stringify({
  format: { duration: '5.0' },
  streams: [
    {
      avg_frame_rate: '24/1',
      codec_name: 'h264',
      codec_type: 'video',
      height: 1280,
      width: 720,
    },
  ],
});
const CONTRACT = { loudnessTargetLufs: -14, loudnessToleranceLufs: 2 };
const AT = '2026-12-10T12:00:00.000Z';

function verdict(inspection: {
  decodeOk?: boolean;
  detectLog?: string;
  endFrameSsim?: number | null;
}) {
  const full = {
    contactSheetUrl: null,
    decodeOk: inspection.decodeOk ?? true,
    detectLog: inspection.detectLog ?? '',
    endFrameSsim: inspection.endFrameSsim ?? null,
    loudnessLog: null,
    probeJson: PROBE,
  };
  return buildGenerationJudgeVerdict(
    full,
    buildVideoQaReport({ contract: CONTRACT, inspection: full }),
    AT,
  );
}

describe('buildGenerationJudgeVerdict', () => {
  it('passes a clean clip with every check named', () => {
    const result = verdict({
      detectLog: '[Parsed_cropdetect_2 @ 0x1] crop=720:1280:0:0',
    });

    expect(result.state).toBe('passed');
    expect(result.checks.map((check) => check.code)).toEqual([
      'decode',
      'black_frames',
      'freeze',
      'borders',
    ]);
    expect(result.checkedAt).toBe(AT);
  });

  it('fails a frozen stretch and says when it starts', () => {
    const result = verdict({
      detectLog: [
        '[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 3.5',
        '[freezedetect @ 0x1] lavfi.freezedetect.freeze_duration: 1.5',
        '[freezedetect @ 0x1] lavfi.freezedetect.freeze_end: 5',
      ].join('\n'),
    });
    const freeze = result.checks.find((check) => check.code === 'freeze');

    expect(result.state).toBe('failed');
    expect(freeze?.passed).toBe(false);
    expect(freeze?.timestamp).toBe(3.5);
  });

  it('fails bars or gutters and gives their size', () => {
    const result = verdict({
      detectLog: 'crop=720:1080:0:100\ncrop=720:1080:0:100',
    });
    const borders = result.checks.find((check) => check.code === 'borders');

    expect(borders?.passed).toBe(false);
    expect(borders?.message).toContain('100 px top, 100 px bottom');
  });

  it('reports how closely the last frame lands on the requested end frame', () => {
    const near = verdict({ endFrameSsim: 0.8123 });
    const far = verdict({ endFrameSsim: 0.21 });
    const nearCheck = near.checks.find((check) => check.code === 'end_frame');
    const farCheck = far.checks.find((check) => check.code === 'end_frame');

    expect(nearCheck).toMatchObject({
      passed: true,
      score: 0.812,
      threshold: END_FRAME_MIN_SIMILARITY,
    });
    expect(farCheck?.passed).toBe(false);
    expect(far.state).toBe('failed');
  });

  it('leaves out the end-frame check when no end frame was requested', () => {
    const result = verdict({});
    expect(result.checks.some((check) => check.code === 'end_frame')).toBe(
      false,
    );
  });

  it('reports an unavailable border check rather than a clean clip', () => {
    const result = verdict({});
    expect(result.state).toBe('unavailable');
    expect(
      result.checks.find((check) => check.code === 'borders')?.passed,
    ).toBeNull();
  });

  it('reports a requested end frame whose measurement failed', () => {
    const inspection = {
      decodeOk: true,
      detectLog: 'crop=720:1280:0:0',
      probeJson: PROBE,
      isEndFrameRequired: true,
    };
    const report = buildVideoQaReport({
      contract: CONTRACT,
      inspection: { ...inspection, loudnessLog: null, contactSheetUrl: null },
    });
    const result = buildGenerationJudgeVerdict(inspection, report, AT);
    expect(result.state).toBe('unavailable');
    expect(
      result.checks.find((check) => check.code === 'end_frame')?.passed,
    ).toBeNull();
  });

  it('surfaces an off-target audio loudness finding', () => {
    const inspection = {
      decodeOk: true,
      detectLog: 'crop=720:1280:0:0',
      probeJson: JSON.stringify({
        ...JSON.parse(PROBE),
        streams: [...JSON.parse(PROBE).streams, { codec_type: 'audio' }],
      }),
      loudnessLog: 'I: -30 LUFS',
      contactSheetUrl: null,
    };
    const report = buildVideoQaReport({ contract: CONTRACT, inspection });
    const result = buildGenerationJudgeVerdict(inspection, report, AT);
    expect(result.state).toBe('failed');
    expect(
      result.checks.find((check) => check.code === 'loudness'),
    ).toMatchObject({ passed: false, score: -30 });
  });

  it('fails a clip that does not decode', () => {
    const result = verdict({ decodeOk: false });
    expect(result.checks[0]).toMatchObject({ code: 'decode', passed: false });
  });
});

describe('readBorders', () => {
  it('reads the last crop line as bars on each side', () => {
    expect(readBorders('crop=700:1280:10:0', 720, 1280)).toEqual({
      bottom: 0,
      left: 10,
      right: 10,
      top: 0,
    });
  });

  it('ignores a thin edge under the reported share', () => {
    const edge = Math.floor(1280 * BORDER_MIN_SHARE) - 2;
    const result = verdict({
      detectLog: `crop=720:${1280 - edge}:0:${edge}`,
    });
    expect(
      result.checks.find((check) => check.code === 'borders')?.passed,
    ).toBe(true);
  });

  it('returns null without a crop line or a size', () => {
    expect(readBorders('', 720, 1280)).toBeNull();
    expect(readBorders('crop=1:1:0:0', null, 1280)).toBeNull();
  });
});
