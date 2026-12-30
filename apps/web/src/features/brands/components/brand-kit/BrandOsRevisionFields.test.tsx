import '@testing-library/jest-dom/vitest';
import type { IBrandKitDraft } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import BrandOsRevisionFields from './BrandOsRevisionFields';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const draft = {
  assetCandidates: [],
  brandId: 'brand-1',
  fields: {
    description: {
      applyActionDefault: 'preserve',
      currentValue: 'We sell paper boats.',
      diagnostics: [],
      evidence: [],
      group: 'profile',
      key: 'description',
      label: 'Description',
      ownerPath: 'brand.description',
    },
  },
} as unknown as IBrandKitDraft;

function InlineProfileFields() {
  const [content, setContent] = useState(draft);
  return (
    <BrandOsRevisionFields
      content={content}
      groups={['profile']}
      isDisabled={false}
      variant="inline"
      onFieldChange={(key, change) =>
        setContent((current) => ({
          ...current,
          fields: {
            ...current.fields,
            [key]: { ...current.fields[key], ...change },
          },
        }))
      }
    />
  );
}

describe('BrandOsRevisionFields', () => {
  it('keeps a description empty after the user clears it', () => {
    render(<InlineProfileFields />);
    const description = screen.getByRole('textbox', { name: 'Description' });

    fireEvent.change(description, { target: { value: '' } });

    expect(description).toHaveValue('');
  });
});
