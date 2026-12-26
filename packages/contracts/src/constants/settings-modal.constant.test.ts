import { describe, expect, it } from 'vitest';
import {
  carryModalParams,
  getSettingsModalPageId,
  parseSettingsModalPageId,
  withModalParam,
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

  it('round-trips a page inside a page', () => {
    const id = getSettingsModalPageId('brand', 'agent', 'context');
    expect(id).toBe('brand/agent/context');
    expect(parseSettingsModalPageId(id)).toEqual({
      page: 'agent',
      scope: 'brand',
      subpage: 'context',
    });
  });

  it('rejects anything that is not scope/page or scope/page/subpage', () => {
    expect(parseSettingsModalPageId(null)).toBeNull();
    expect(parseSettingsModalPageId('general')).toBeNull();
    expect(parseSettingsModalPageId('team/general')).toBeNull();
    expect(parseSettingsModalPageId('brand/a/')).toBeNull();
    expect(parseSettingsModalPageId('brand/a/b/c')).toBeNull();
  });
});

describe('withModalParam', () => {
  it('appends the parameter to a path', () => {
    expect(
      withModalParam('/acme/~/workspace/overview', 'settings', 'brand/profile'),
    ).toBe('/acme/~/workspace/overview?settings=brand%2Fprofile');
    expect(withModalParam('/a?x=1', 'connectors', 'agents')).toBe(
      '/a?x=1&connectors=agents',
    );
  });
});

describe('carryModalParams', () => {
  it('keeps an open modal and nothing else', () => {
    expect(carryModalParams('/b/~/x', 'settings=brand%2Fprofile&q=1')).toBe(
      '/b/~/x?settings=brand%2Fprofile',
    );
    expect(carryModalParams('/b/~/x', 'connectors=agents')).toBe(
      '/b/~/x?connectors=agents',
    );
    expect(carryModalParams('/b/~/x', 'q=1')).toBe('/b/~/x');
  });
});
