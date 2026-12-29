import { describe, expect, it } from 'vitest';
import {
  applyCharacterMentionsToSubmit,
  characterMentionMissingReferenceNotice,
  dedupeCharacterReferenceIds,
  extractCharacterMentionTokens,
  findTypedCharacterMentions,
  serializeCharacterMentionDisplayName,
} from './character-mention.util';

describe('character-mention.util', () => {
  it('serializes a mention token to the display name', () => {
    expect(
      serializeCharacterMentionDisplayName({
        handle: 'anna',
        id: 'p1',
        label: 'Anna',
      }),
    ).toBe('Anna');
  });

  it('falls back to the handle when label is empty', () => {
    expect(
      serializeCharacterMentionDisplayName({
        handle: 'anna',
        id: 'p1',
        label: '  ',
      }),
    ).toBe('anna');
  });

  it('dedupes resolved reference ids against already-attached ones', () => {
    expect(
      dedupeCharacterReferenceIds(['img-1', 'img-2'], ['img-2', 'img-3']),
    ).toEqual(['img-1', 'img-2', 'img-3']);
  });

  it('extracts character mention tokens from a prompt document', () => {
    expect(
      extractCharacterMentionTokens({
        content: [
          {
            attrs: { handle: 'anna', id: 'p1', label: 'Anna' },
            type: 'characterMention',
          },
          { text: ' walking', type: 'text' },
        ],
        type: 'doc',
      }),
    ).toEqual([{ handle: 'anna', id: 'p1', label: 'Anna' }]);
  });

  it('serializes leftover @handle text and merges canonical reference ids', () => {
    const result = applyCharacterMentionsToSubmit({
      catalog: [
        {
          avatarIngredientId: 'img-anna',
          handle: 'anna',
          hasReferenceImage: true,
          id: 'p1',
          label: 'Anna',
        },
      ],
      document: {
        content: [
          {
            attrs: { handle: 'anna', id: 'p1', label: 'Anna' },
            type: 'characterMention',
          },
        ],
        type: 'doc',
      },
      existingReferenceIds: ['img-0'],
      text: '@anna walking',
    });

    expect(result.text).toBe('Anna walking');
    expect(result.referenceIds).toEqual(['img-0', 'img-anna']);
    expect(result.notices).toEqual([]);
  });

  it('sends every reference of a character in priority order', () => {
    const result = applyCharacterMentionsToSubmit({
      catalog: [
        {
          avatarIngredientId: 'img-front',
          handle: 'anna',
          hasReferenceImage: true,
          id: 'p1',
          label: 'Anna',
          referenceIngredientIds: ['img-front', 'img-side', 'img-back'],
        },
      ],
      document: {
        content: [
          {
            attrs: { handle: 'anna', id: 'p1', label: 'Anna' },
            type: 'characterMention',
          },
        ],
        type: 'doc',
      },
      existingReferenceIds: ['img-side'],
      text: '@anna walking',
    });

    // Existing references keep their place; duplicates are dropped.
    expect(result.referenceIds).toEqual(['img-side', 'img-front', 'img-back']);
  });

  it('omits no-image characters with a non-blocking notice', () => {
    const token = { handle: 'ghost', id: 'p2', label: 'Ghost' };
    const result = applyCharacterMentionsToSubmit({
      catalog: [
        {
          avatarIngredientId: null,
          handle: 'ghost',
          hasReferenceImage: false,
          id: 'p2',
          label: 'Ghost',
        },
      ],
      document: {
        content: [{ attrs: token, type: 'characterMention' }],
        type: 'doc',
      },
      existingReferenceIds: ['img-0'],
      text: 'Ghost walking',
    });

    expect(result.referenceIds).toEqual(['img-0']);
    expect(result.notices).toEqual([
      characterMentionMissingReferenceNotice(token),
    ]);
  });

  describe('typed @handles', () => {
    const catalog = [
      {
        avatarIngredientId: 'img-vincent',
        handle: 'vincent',
        hasReferenceImage: true,
        id: 'p1',
        label: 'Vincent',
        referenceIngredientIds: ['img-vincent'],
      },
    ];

    it('finds a typed handle without case and ignores unknown ones', () => {
      expect(
        findTypedCharacterMentions('Dance with @Vincent. And @nobody', catalog),
      ).toEqual([{ handle: 'vincent', id: 'p1', label: 'Vincent' }]);
    });

    it('skips a character that is already a chip', () => {
      expect(
        findTypedCharacterMentions('@vincent', catalog, [
          { handle: 'vincent', id: 'p1', label: 'Vincent' },
        ]),
      ).toEqual([]);
    });

    it('resolves a typed handle to its references and display name on submit', () => {
      const result = applyCharacterMentionsToSubmit({
        catalog,
        document: { content: [], type: 'doc' },
        existingReferenceIds: [],
        text: 'Create a dance featuring @vincent.',
      });

      expect(result.referenceIds).toEqual(['img-vincent']);
      expect(result.text).toBe('Create a dance featuring Vincent.');
      expect(result.notices).toEqual([]);
    });
  });

  describe('merged duplicates', () => {
    const catalog = [
      {
        handle: 'anna',
        hasReferenceImage: true,
        id: 'p1',
        label: 'Anna',
        mergedFrom: [{ handle: 'anna-2', id: 'p2' }],
        referenceIngredientIds: ['img-1', 'img-2'],
      },
    ];

    it('reads the old handle and an old chip as the kept character', () => {
      const result = applyCharacterMentionsToSubmit({
        catalog,
        document: {
          content: [
            {
              attrs: { handle: 'anna-2', id: 'p2', label: 'Anna' },
              type: 'characterMention',
            },
          ],
          type: 'doc',
        },
        existingReferenceIds: [],
        text: '@anna-2 meets @anna',
      });

      expect(result).toEqual({
        notices: [],
        referenceIds: ['img-1', 'img-2'],
        text: 'Anna meets Anna',
      });
    });

    it('names a typed old handle next to a chip of the kept character', () => {
      const result = applyCharacterMentionsToSubmit({
        catalog,
        document: {
          content: [
            {
              attrs: { handle: 'anna', id: 'p1', label: 'Anna' },
              type: 'characterMention',
            },
          ],
          type: 'doc',
        },
        existingReferenceIds: [],
        text: '@anna meets @anna-2.',
      });

      expect(result).toEqual({
        notices: [],
        referenceIds: ['img-1', 'img-2'],
        text: 'Anna meets Anna.',
      });
    });

    it('keeps an old chip and somebody new with its handle apart', () => {
      const result = applyCharacterMentionsToSubmit({
        catalog: [
          {
            handle: 'anna-2',
            hasReferenceImage: true,
            id: 'p3',
            label: 'Anna Two',
            referenceIngredientIds: ['img-3'],
          },
          ...catalog,
        ],
        document: {
          content: [
            {
              attrs: { handle: 'anna-2', id: 'p2', label: 'Old Anna' },
              type: 'characterMention',
            },
          ],
          type: 'doc',
        },
        existingReferenceIds: [],
        text: 'Old Anna meets @anna-2',
      });

      expect(result.text).toBe('Old Anna meets Anna Two');
      expect([...result.referenceIds].sort()).toEqual([
        'img-1',
        'img-2',
        'img-3',
      ]);
    });

    it('prefers a live character that took the old handle', () => {
      const result = applyCharacterMentionsToSubmit({
        catalog: [
          {
            handle: 'anna-2',
            hasReferenceImage: true,
            id: 'p3',
            label: 'Anna Two',
            referenceIngredientIds: ['img-3'],
          },
          ...catalog,
        ],
        document: { content: [], type: 'doc' },
        existingReferenceIds: [],
        text: 'Meet @anna-2',
      });

      expect(result.referenceIds).toEqual(['img-3']);
    });
  });

  describe('model limits', () => {
    const catalog = [
      { id: 'p1', label: 'Anna', pictures: 9 },
      { id: 'p2', label: 'Bob', pictures: 2 },
    ].map(({ id, label, pictures }) => ({
      handle: label.toLowerCase(),
      hasReferenceImage: true,
      id,
      label,
      referenceIngredientIds: Array.from(
        { length: pictures },
        (_, index) => `${label}-${index}`,
      ),
    }));
    const submit = (
      text: string,
      existingReferenceIds: string[],
      modelLimit?: { label: string; maxReferences: number },
    ) =>
      applyCharacterMentionsToSubmit({
        catalog,
        document: null,
        existingReferenceIds,
        modelLimit,
        text,
      });

    it('shares the slots so every character is sent, and names the cut', () => {
      const result = submit('@anna meets @bob', ['mine'], {
        label: 'Flux 2 Dev',
        maxReferences: 4,
      });

      expect(result.referenceIds).toEqual([
        'mine',
        'Anna-0',
        'Anna-1',
        'Bob-0',
      ]);
      expect(result.notices).toEqual([
        'Flux 2 Dev takes 4 reference images here, so 2 of 9 pictures of Anna were sent.',
        'Flux 2 Dev takes 4 reference images here, so 1 of 2 pictures of Bob was sent.',
      ]);
    });

    it('says when no picture of a character fits', () => {
      const result = submit('@anna', ['mine'], {
        label: 'Kling',
        maxReferences: 1,
      });

      expect(result.referenceIds).toEqual(['mine']);
      expect(result.notices).toEqual([
        'Kling takes 1 reference image here, so no picture of Anna was sent.',
      ]);
    });

    it('keeps within the ten images a request accepts when Auto picks', () => {
      const result = submit('@anna meets @bob', []);

      expect(result.referenceIds).toHaveLength(10);
      expect(result.referenceIds).toContain('Bob-1');
      expect(result.notices).toEqual([
        'A generation takes 10 reference images here, so 8 of 9 pictures of Anna were sent.',
      ]);
    });
  });
});
