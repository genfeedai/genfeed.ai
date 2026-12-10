import { describe, expect, it } from 'vitest';
import {
  getSettingsModalPageId,
  parseSettingsModalPageId,
} from './settings-modal.constant';

describe('settings modal page ids', () => {
  it('round-trips a scope and a page', () => {
    const id = getSettingsModalPageId('brand', 'brand-kit');
    expect(id).toBe('brand/brand-kit');
    expect(parseSettingsModalPageId(id)).toEqual({
      page: 'brand-kit',
      scope: 'brand',
    });
  });

  it('rejects anything that is not scope/page', () => {
    expect(parseSettingsModalPageId(null)).toBeNull();
    expect(parseSettingsModalPageId('general')).toBeNull();
    expect(parseSettingsModalPageId('team/general')).toBeNull();
    expect(parseSettingsModalPageId('brand/a/b')).toBeNull();
  });
});
