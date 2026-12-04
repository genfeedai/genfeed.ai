import { describe, expect, it } from 'vitest';
import { fillFromEnglish } from './message-tree';

describe('fillFromEnglish', () => {
  it('keeps a translated key and falls back to English for a missing one', () => {
    const english = {
      actions: { cancel: 'Cancel', save: 'Save' },
      title: 'Hi',
    };
    const localized = { actions: { save: 'Enregistrer' } };

    expect(fillFromEnglish(english, localized)).toEqual({
      actions: { cancel: 'Cancel', save: 'Enregistrer' },
      title: 'Hi',
    });
  });

  it('falls back to English for a whole branch the pack does not carry', () => {
    const english = { admin: { flags: { title: 'Flags' } } };

    expect(fillFromEnglish(english, {})).toEqual(english);
  });
});
