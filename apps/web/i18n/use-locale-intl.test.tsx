import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useLocaleIntl } from './use-locale-intl';

describe('useLocaleIntl', () => {
  it('keeps the translated page catalogs of a language pack', async () => {
    const { result } = renderHook(() => useLocaleIntl('fr'));

    await waitFor(() => expect(result.current).not.toBeNull());

    const pages = result.current?.messages.pages as {
      agentCampaigns: { contentQuota: { contentQuota: string } };
    };
    expect(pages.agentCampaigns.contentQuota.contentQuota).toBe(
      'Quota de contenu',
    );
  });
});
