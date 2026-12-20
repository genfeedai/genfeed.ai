import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

import OutreachCampaignsKPI from './OutreachCampaignsKPI';

function renderKpi(activeCampaignsCount: number, successRate: number) {
  render(
    <OutreachCampaignsKPI
      activeCampaignsCount={activeCampaignsCount}
      campaigns={[]}
      successRate={successRate}
      totalReplies={7}
    />,
  );
}

/** The metric value carries its tone on the paragraph around the number. */
function toneOf(value: string) {
  return screen.getByText(value).closest('p')?.className;
}

describe('OutreachCampaignsKPI', () => {
  it('leaves zero values in the plain text colour', () => {
    renderKpi(0, 0);

    const plain = toneOf('7');
    expect(toneOf('0%')).toBe(plain);
    for (const zero of screen.getAllByText('0')) {
      expect(zero.closest('p')?.className).toBe(plain);
    }
  });

  it('colours real results by how good they are', () => {
    renderKpi(3, 40);

    const plain = toneOf('7');
    const active = toneOf('3');
    expect(active).not.toBe(plain);
    expect(toneOf('40%')).not.toBe(plain);
    expect(toneOf('40%')).not.toBe(active);
  });
});
