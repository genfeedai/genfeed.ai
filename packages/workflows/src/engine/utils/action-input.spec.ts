import { describe, expect, it } from 'vitest';
import {
  buildActionExecutionInput,
  wrapSingleListInputs,
} from './action-input';

describe('buildActionExecutionInput', () => {
  it('removes engine metadata and unwraps payload', () => {
    expect(
      buildActionExecutionInput(
        {
          actionId: 'content.transform',
          inputVariableKeys: ['source'],
          payload: { payloadOnly: true, source: 'payload' },
        },
        new Map(),
      ),
    ).toEqual({ payloadOnly: true, source: 'payload' });
  });

  it('merges parameters, payload, config, then edge inputs by precedence', () => {
    expect(
      buildActionExecutionInput(
        {
          configOnly: true,
          parameters: { parameterOnly: true, source: 'parameters' },
          payload: { payloadOnly: true, source: 'payload' },
          source: 'config',
        },
        new Map<string, unknown>([
          ['edgeOnly', true],
          ['source', 'edge'],
        ]),
      ),
    ).toEqual({
      configOnly: true,
      edgeOnly: true,
      parameterOnly: true,
      payloadOnly: true,
      source: 'edge',
    });
  });

  it('accepts record inputs for server adapters', () => {
    expect(
      buildActionExecutionInput(
        { payload: { source: 'payload' } },
        { source: 'adapter' },
      ),
    ).toEqual({ source: 'adapter' });
  });

  it('omits undefined properties at the JSON action boundary', () => {
    expect(
      buildActionExecutionInput(
        {
          parameters: {
            aspectRatio: '1:1',
            duration: undefined,
            outputs: 1,
            resolution: undefined,
          },
        },
        new Map(),
      ),
    ).toStrictEqual({ aspectRatio: '1:1', outputs: 1 });
  });
});

describe('wrapSingleListInputs', () => {
  const schema = {
    properties: {
      prompt: { type: 'string' },
      references: { items: { type: 'string' }, type: 'array' },
    },
    type: 'object',
  };

  it('wraps one value on a list input and leaves every other input alone', () => {
    expect([
      ...wrapSingleListInputs(
        new Map([
          ['prompt', 'a mug'],
          ['references', 'image-1'],
          ['undeclared', 'x'],
        ]),
        schema,
      ),
    ]).toEqual([
      ['prompt', 'a mug'],
      ['references', ['image-1']],
      ['undeclared', 'x'],
    ]);
  });

  it.each([[['image-1', 'image-2']], [null], [undefined]])(
    'keeps %j on a list input as it is',
    (value) => {
      expect(
        wrapSingleListInputs(new Map([['references', value]]), schema).get(
          'references',
        ),
      ).toEqual(value);
    },
  );
});
