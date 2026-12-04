import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { resetLocaleStore } from './locale-store';
import { useLocaleIntl } from './use-locale-intl';

describe('useLocaleIntl', () => {
  afterEach(() => {
    resetLocaleStore();
  });

  it('loads only the shared namespaces in the base locale pack without eager page catalogs', async () => {
    const { result } = renderHook(() => useLocaleIntl('fr'));

    await waitFor(() => expect(result.current).not.toBeNull());

    expect(Object.keys(result.current?.messages ?? {}).sort()).toEqual([
      'agent',
      'common',
      'ui',
    ]);
    expect(result.current?.messages).not.toHaveProperty('pages');
    const common = result.current?.messages.common as {
      actions: { save: string };
    };
    expect(common.actions.save).toBe('Enregistrer');
  });
});
