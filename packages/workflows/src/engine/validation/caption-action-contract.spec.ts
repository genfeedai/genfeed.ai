import { getActionDefinition } from '@genfeedai/actions';
import { describe, expect, it } from 'vitest';
import {
  type ActionContractJsonSchema,
  type ActionContractProvenance,
  compileActionContract,
} from './action-contract';

const PROVENANCE: ActionContractProvenance = {
  nodeId: 'captions',
  runId: 'run-1',
  workflowId: 'workflow-1',
  workflowVersionId: 'version-1',
};

function validate(input: Record<string, unknown>) {
  const definition = getActionDefinition('effect-captions');
  if (!definition) throw new Error('effect-captions is not registered');
  return () =>
    compileActionContract('effect-captions', {
      inputSchema: definition.inputSchema as ActionContractJsonSchema,
      outputSchema: definition.outputSchema as ActionContractJsonSchema,
    }).validateInput(input, PROVENANCE);
}

describe('effect-captions action contract', () => {
  it.each([
    ['maxWordsPerGroup', 3, '3'],
    ['bottomAnchorRatio', 0.8, '0.8'],
    ['backgroundOpacity', 0.96, '0.96'],
    ['fontSize', 'medium', 'huge'],
    ['fontSize', 64, 'huge'],
  ])('takes the %s the editor saves: %s', (field, saved, refused) => {
    expect(validate({ [field]: saved })).not.toThrow();
    expect(validate({ [field]: refused })).toThrow(field);
  });
});
