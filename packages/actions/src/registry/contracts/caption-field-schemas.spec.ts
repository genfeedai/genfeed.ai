import { describe, expect, it } from 'vitest';
import { getActionDefinition } from '../action-registry';
import { CAPTION_FIELD_SCHEMAS } from './caption-field-schemas';

describe('effect-captions inputs', () => {
  it('declares each caption setting with the type the editor saves', () => {
    const properties =
      getActionDefinition('effect-captions')?.inputSchema.properties;

    expect(properties).toMatchObject({
      backgroundOpacity: { type: 'number' },
      bottomAnchorRatio: { type: 'number' },
      fontSize: CAPTION_FIELD_SCHEMAS.fontSize,
      maxWordsPerGroup: { type: 'integer' },
    });
  });
});
