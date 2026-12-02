import { describe, expect, it } from 'vitest';
import { buildSettingsMenuItems } from './settings-menu-items.config';
import { translateSettingsMenuItems } from './settings-menu-labels';

const FRENCH: Record<string, string> = {
  about: 'À propos',
  account: 'Compte',
  help: 'Aide',
  notifications: 'Notifications',
  personal: 'Personnel',
  progress: 'Progression',
};

describe('translateSettingsMenuItems', () => {
  it('shows the personal pages in the viewer language and keeps their routes', () => {
    const items = buildSettingsMenuItems({ scope: 'personal' });

    const translated = translateSettingsMenuItems(
      items,
      'personal',
      (key) => FRENCH[key] ?? key,
    );

    expect(translated.map((item) => item.label)).toEqual([
      'Personnel',
      'Notifications',
      'Progression',
      'Aide',
      'À propos',
    ]);
    expect(translated.map((item) => item.group)).toEqual(
      items.map(() => 'Compte'),
    );
    expect(translated.map((item) => item.href)).toEqual(
      items.map((item) => item.href),
    );
  });

  it('leaves the organization pages as written', () => {
    const items = buildSettingsMenuItems({ scope: 'organization' });

    const translated = translateSettingsMenuItems(
      items,
      'organization',
      () => 'untranslated',
    );

    expect(translated.map((item) => item.label)).toEqual(
      items.map((item) => item.label),
    );
  });
});
