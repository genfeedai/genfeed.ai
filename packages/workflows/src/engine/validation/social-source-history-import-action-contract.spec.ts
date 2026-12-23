import { ALL_ACTIONS } from '@genfeedai/actions';
import { describe, expect, it } from 'vitest';
import {
  type ActionContractJsonSchema,
  type ActionContractProvenance,
  compileActionContract,
} from './action-contract';

const ACTION_ID = 'social-source.history-import.run';

const PROVENANCE: ActionContractProvenance = {
  nodeId: 'run-history-import',
  runId: 'run-1',
  workflowId: 'history-import',
  workflowVersionId: 'v1',
};

function compile() {
  const action = ALL_ACTIONS.find((candidate) => candidate.id === ACTION_ID);
  if (!action) {
    throw new Error(`missing action: ${ACTION_ID}`);
  }
  return compileActionContract(ACTION_ID, {
    inputSchema: action.inputSchema as ActionContractJsonSchema,
    outputSchema: action.outputSchema as ActionContractJsonSchema,
  });
}

describe('history import action output contract', () => {
  it('accepts a completed import with no failure field', () => {
    expect(() =>
      compile().validateOutput(
        {
          importedCount: 12,
          provider: 'brand-oauth',
          rejectedCount: 1,
          sourceId: 'source-1',
        },
        PROVENANCE,
      ),
    ).not.toThrow();
  });

  it('accepts the handled result of an import the platform refused', () => {
    expect(() =>
      compile().validateOutput(
        {
          failure:
            'All source collectors failed for twitter/@creator: brand-oauth: quota or plan exhausted (402)',
          importedCount: 0,
          provider: null,
          rejectedCount: 0,
          sourceId: 'source-1',
        },
        PROVENANCE,
      ),
    ).not.toThrow();
  });

  it('rejects a result with an undeclared field or a non-string failure', () => {
    const contract = compile();
    const result = {
      importedCount: 0,
      provider: null,
      rejectedCount: 0,
      sourceId: 'source-1',
    };

    expect(() =>
      contract.validateOutput({ ...result, reason: 'x' }, PROVENANCE),
    ).toThrow();
    expect(() =>
      contract.validateOutput({ ...result, failure: 3 }, PROVENANCE),
    ).toThrow();
  });
});
