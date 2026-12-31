import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AdMultiplierPrice from '@/features/ad-multiplier/AdMultiplierPrice';
import type { AdMultiplierPriceProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

type Version = NonNullable<AdMultiplierPriceProps['quote']>['versions'][number];

function show(versions: Version[]) {
  render(
    <AdMultiplierPrice
      error={null}
      isLoading={false}
      quote={{
        inputHash: 'a'.repeat(64),
        model: null,
        total: versions.reduce((sum, { credits }) => sum + credits, 0),
        versions,
      }}
      versionCount={versions.length}
      voiceSuppliers={[]}
    />,
  );
}

const language: Version = {
  billingMode: 'platform',
  credits: 58,
  kind: 'translation',
  language: 'es',
  lookId: 'original',
};
const edit: Version = {
  billingMode: 'platform',
  credits: 95,
  kind: 'edit',
  language: null,
  lookId: 'original',
};

describe('AdMultiplierPrice', () => {
  it('shows the sum behind the price of one language', () => {
    show([language]);

    expect(screen.getByText('1 version, 58 credits at most')).toBeVisible();
    expect(
      screen.getByText(
        '1 language version × 58. A version that fails costs nothing.',
      ),
    ).toBeVisible();
  });

  it('adds up avatars, languages and an edit of the original', () => {
    show([
      { ...edit, credits: 284, lookId: 'maya' },
      { ...edit, credits: 284, lookId: 'jonas' },
      edit,
      language,
    ]);

    expect(screen.getByText('4 versions, 721 credits at most')).toBeVisible();
    expect(
      screen.getByText(
        /^2 new avatars × 284 \+ 1 edit of the original × 95 \+ 1 language version × 58\./,
      ),
    ).toBeVisible();
  });
});
