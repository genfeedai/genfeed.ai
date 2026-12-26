import { AGENT_ARTIFACT_SERIALIZER_BY_KIND } from '@genfeedai/contracts/interfaces';
import {
  buildContextualRemixHref,
  encodeContextualRemixSource,
} from '@genfeedai/utils/url/contextual-remix-url.util';
import { describe, expect, it } from 'vitest';
import { buildLibraryArtifactReference } from './library-remix-reference';

const context = {
  brandId: 'brand-1',
  organizationId: 'org-1',
};

describe('Library Remix references', () => {
  it('builds the existing canonical typed reference without redefining identity', () => {
    const reference = buildLibraryArtifactReference({
      ...context,
      kind: 'ingredient',
      recordId: 'ingredient_1',
      recordVersion: '7',
    });

    expect(reference).toEqual({
      ...context,
      kind: 'ingredient',
      recordId: 'ingredient_1',
      recordVersion: '7',
      serializer: AGENT_ARTIFACT_SERIALIZER_BY_KIND.ingredient,
    });
    expect(reference && encodeContextualRemixSource(reference)).toBe(
      'ingredient:ingredient_1',
    );
  });

  it.each(['', 'ingredient:1', '../../forged', 'undefined', 'null'])(
    'rejects malformed record id %s',
    (recordId) => {
      expect(
        buildLibraryArtifactReference({
          ...context,
          kind: 'ingredient',
          recordId,
        }),
      ).toBeNull();
    },
  );

  it('rejects a malformed source version pin', () => {
    expect(
      buildLibraryArtifactReference({
        ...context,
        kind: 'ingredient',
        recordId: 'ingredient-1',
        recordVersion: '../../latest',
      }),
    ).toBeNull();
  });

  it.each([{ brandId: ' ' }, { organizationId: '' }])(
    'requires both parts of the effective scope',
    (missing) => {
      expect(
        buildLibraryArtifactReference({
          ...context,
          ...missing,
          kind: 'asset',
          recordId: 'asset-1',
        }),
      ).toBeNull();
    },
  );

  it('scopes an unversioned asset to the effective context', () => {
    expect(
      buildLibraryArtifactReference({
        ...context,
        kind: 'asset',
        recordId: 'asset-1',
      }),
    ).toEqual({
      ...context,
      kind: 'asset',
      recordId: 'asset-1',
      serializer: AGENT_ARTIFACT_SERIALIZER_BY_KIND.asset,
    });
  });

  it('consumes overlay intent while preserving thread and unrelated route state', () => {
    const reference = buildLibraryArtifactReference({
      ...context,
      kind: 'ingredient',
      recordId: 'ingredient-1',
      recordVersion: '7',
    });

    expect(
      reference &&
        buildContextualRemixHref(
          '/acme/moonrise/publishing/remix?thread=thread-1&overlay=library-picker&folder=recent',
          reference,
        ),
    ).toBe(
      '/acme/moonrise/publishing/remix?thread=thread-1&folder=recent&sourceArtifact=ingredient%3Aingredient-1&sourceVersion=7',
    );
  });
});
