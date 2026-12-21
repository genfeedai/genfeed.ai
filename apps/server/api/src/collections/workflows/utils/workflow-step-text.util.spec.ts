import { resolveStepText } from '@api/collections/workflows/utils/workflow-step-text.util';
import { describe, expect, it } from 'vitest';

type Graph = Parameters<typeof resolveStepText>[0];

const graph = (
  config: object,
  {
    source,
    inputVariables = [],
  }: { inputVariables?: object[]; source?: object } = {},
) =>
  ({
    edges: source
      ? [{ id: 'e', source: 'from', target: 'speech', targetHandle: 'text' }]
      : [],
    inputVariables,
    nodes: [
      ...(source ? [{ id: 'from', ...source }] : []),
      { data: { config }, id: 'speech', type: 'genfeedAction' },
    ],
  }) as unknown as Graph;
const read = (workflow: Graph, inputValues = {}) =>
  resolveStepText(workflow, 'speech', 'text', inputValues);
const inputNode = (config: object) => ({
  data: { config },
  type: 'workflowInput',
});

describe('resolveStepText', () => {
  it('reads the typed setting, with a direct setting over a parameter', () => {
    expect(read(graph({ parameters: { text: 'typed' } }))).toBe('typed');
    expect(read(graph({ parameters: { text: 'typed' }, text: 'set' }))).toBe(
      'set',
    );
  });

  it('reads a connected workflow input by name, then its default', () => {
    const workflow = graph(
      { text: 'typed' },
      { source: inputNode({ defaultValue: 'default', inputName: 'line' }) },
    );
    expect(read(workflow, { line: 'given' })).toBe('given');
    expect(read(workflow)).toBe('default');
  });

  it('falls back to the typed setting when the input has no value', () => {
    expect(read(graph({ text: 'typed' }, { source: inputNode({}) }))).toBe(
      'typed',
    );
  });

  it('is unknown when an earlier step writes the text', () => {
    const source = {
      data: { config: { actionId: 'llm' } },
      type: 'genfeedAction',
    };
    expect(read(graph({ text: 'typed' }, { source }))).toBeUndefined();
  });

  it('reads a step variable from the run, then its default', () => {
    const workflow = graph(
      { inputVariableKeys: ['text'], parameters: { text: 'typed' } },
      { inputVariables: [{ defaultValue: 'default', key: 'text' }] },
    );
    expect(read(workflow, { text: 'given' })).toBe('given');
    expect(read(workflow)).toBe('default');
  });

  it('treats blank text as unknown', () => {
    expect(read(graph({ text: '  ' }))).toBeUndefined();
  });
});
