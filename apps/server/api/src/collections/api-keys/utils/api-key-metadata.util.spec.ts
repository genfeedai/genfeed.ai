import {
  existingOperatorMetadata,
  withoutReservedMetadata,
} from '@api/collections/api-keys/utils/api-key-metadata.util';
import { describe, expect, it } from 'vitest';

describe('operator key metadata', () => {
  it('lets a caller supply neither the operator kind nor its access', () => {
    expect(
      withoutReservedMetadata({
        kind: 'operator',
        operatorAccess: 'write',
        purpose: 'ci',
      }),
    ).toEqual({ purpose: 'ci' });
  });

  it('carries an operator key kind and access onto an update', () => {
    expect(
      existingOperatorMetadata({
        kind: 'operator',
        mintedByUserId: 'user-1',
        operatorAccess: 'read',
      }),
    ).toEqual({ kind: 'operator', operatorAccess: 'read' });
  });

  it.each([
    ['an ordinary key', { purpose: 'ci' }],
    ['a partner key', { kind: 'partner' }],
    ['no metadata', null],
    ['array metadata', ['operator']],
  ])('carries nothing for %s', (_case, metadata) => {
    expect(existingOperatorMetadata(metadata)).toEqual({});
  });
});
