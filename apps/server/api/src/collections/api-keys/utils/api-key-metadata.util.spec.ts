import {
  existingAgentSignupMetadata,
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

describe('unclaimed agent key metadata', () => {
  it('carries the kind that limits the key onto an update', () => {
    expect(
      existingAgentSignupMetadata({
        agentSignupId: 'signup-1',
        kind: 'agent-signup',
      }),
    ).toEqual({ kind: 'agent-signup' });
  });

  it.each([
    ['an ordinary key', { purpose: 'ci' }],
    ['an operator key', { kind: 'operator' }],
    ['no metadata', null],
  ])('carries nothing for %s', (_case, metadata) => {
    expect(existingAgentSignupMetadata(metadata)).toEqual({});
  });
});
