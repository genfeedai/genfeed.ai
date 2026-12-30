import { describe, expect, it } from 'vitest';
import { PERSONAL_SETTINGS_ANCHOR } from './personal-settings-anchor';

describe('PERSONAL_SETTINGS_ANCHOR', () => {
  it('keeps the personal settings card ids as string literals', () => {
    expect(PERSONAL_SETTINGS_ANCHOR).toEqual({
      APPEARANCE: 'appearance',
      DEVICES: 'devices',
      EMAIL_NOTIFICATIONS: 'email-notifications',
      LANGUAGE: 'language',
      MODEL_PICKER: 'model-picker',
      PHONE_SIGN_IN: 'phone-sign-in',
      SETUP_CHECKLIST: 'setup-checklist',
    });
  });
});
