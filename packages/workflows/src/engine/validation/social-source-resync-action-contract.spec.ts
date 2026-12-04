import { ALL_ACTIONS } from '@genfeedai/actions';
import { describe, expect, it } from 'vitest';
import {
  type ActionContractJsonSchema,
  type ActionContractProvenance,
  compileActionContract,
} from './action-contract';

const ACTION_ID = 'social-source.own-account-resync.run';

const PROVENANCE: ActionContractProvenance = {
  nodeId: 'resync',
  runId: 'run-1',
  workflowId: 'own-account-resync',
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

describe('own-account resync action output contract', () => {
  it('accepts a normal resync result with no failure field', () => {
    expect(() =>
      compile().validateOutput(
        {
          importedCount: 12,
          provider: 'apify',
          rejectedCount: 1,
          sourceId: 'source-1',
        },
        PROVENANCE,
      ),
    ).not.toThrow();
  });

  it('accepts the handled skip result with its failure reason', () => {
    expect(() =>
      compile().validateOutput(
        {
          failure: 'No connected credential for this account',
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
