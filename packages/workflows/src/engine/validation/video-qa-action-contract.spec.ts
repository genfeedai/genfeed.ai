import { getActionDefinition } from '@genfeedai/actions';
import { describe, expect, it } from 'vitest';
import { buildVideoQaReport } from '../executors/saas/video-qa-report';
import { compileActionContract } from './action-contract';

const provenance = {
  nodeId: 'video-qa',
  runId: 'run-1',
  workflowId: 'video-review',
  workflowVersionId: 'version-1',
};

function compile() {
  const definition = getActionDefinition('videoQa');
  if (!definition) throw new Error('Missing videoQa action');
  return compileActionContract('videoQa', {
    inputSchema: { ...definition.inputSchema },
    outputSchema: { ...definition.outputSchema },
  });
}

const report = buildVideoQaReport({
  contract: { loudnessTargetLufs: -16, loudnessToleranceLufs: 2 },
  inspection: {
    contactSheetUrl: null,
    decodeOk: true,
    detectLog: '',
    loudnessLog: null,
    probeJson: JSON.stringify({
      format: { duration: '5' },
      streams: [{ codec_type: 'video', width: 720, height: 1280 }],
    }),
  },
});
const output = { ...report, continuityQa: null, report, video: null };

describe('video QA workflow output contract', () => {
  it('accepts the measured signal evidence produced by the report builder', () => {
    expect(() => compile().validateOutput(output, provenance)).not.toThrow();
  });

  it('rejects undeclared signal evidence at both output locations', () => {
    const invalidReport = {
      ...report,
      signalAnalysis: { ...report.signalAnalysis, inventedSignal: true },
    };
    for (const invalid of [
      { ...output, signalAnalysis: invalidReport.signalAnalysis },
      { ...output, report: invalidReport },
    ]) {
      expect(() => compile().validateOutput(invalid, provenance)).toThrow(
        'must NOT have additional properties',
      );
    }
  });

  it('rejects an invented editorial rhythm verdict', () => {
    expect(() =>
      compile().validateOutput(
        {
          ...output,
          signalAnalysis: { ...report.signalAnalysis, rhythmVerdict: 'good' },
        },
        provenance,
      ),
    ).toThrow();
  });
});
