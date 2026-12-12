import { queryClientWrapper } from '@app-tests/query-client.harness';
import type { ReactElement } from 'react';

// @vitest-environment jsdom
('use client');

import { PersonaAvailabilityMode } from '@genfeedai/contracts';
import {
  fireEvent,
  render as renderInDom,
  screen,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CharacterCreateDialog from './character-create-dialog';

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

/** Each spec gets its own query cache, like a fresh page load. */
function render(ui: ReactElement) {
  return renderInDom(ui, { wrapper: queryClientWrapper() });
}

vi.mock('next/image', () => ({
  default: ({
    alt,
    src,
    ...props
  }: {
    alt: string;
    src: string;
    'data-testid'?: string;
  }) => (
    <span data-src={src} data-testid={props['data-testid']}>
      {alt}
    </span>
  ),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  const translate = translateFromCatalog('common.settings.characters');
  return {
    useTranslations: () => translate,
  };
});

function buildProps(
  overrides: Partial<React.ComponentProps<typeof CharacterCreateDialog>> = {},
): React.ComponentProps<typeof CharacterCreateDialog> {
  return {
    approve: {
      availability: { brandIds: [], mode: PersonaAvailabilityMode.ALL_BRANDS },
      handle: '',
      label: '',
      setAvailability: vi.fn(),
      setHandle: vi.fn(),
      setLabel: vi.fn(),
    },
    brandId: 'brand-1',
    brands: [],
    canManageSharing: false,
    candidate: null,
    create: {
      description: '',
      isNonHumanoid: false,
      seed: '',
      setDescription: vi.fn(),
      setIsNonHumanoid: vi.fn(),
      setSeed: vi.fn(),
    },
    createCharacter: vi.fn(),
    discardCandidate: vi.fn(),
    approveCandidate: vi.fn(),
    generateSheet: vi.fn(),
    isCreating: false,
    isGenerating: false,
    isOpen: true,
    onOpenChange: vi.fn(),
    step: 'describe',
    ...overrides,
  };
}

describe('CharacterCreateDialog', () => {
  it('disables generate while description is empty', () => {
    render(<CharacterCreateDialog {...buildProps()} />);
    expect(screen.getByTestId('generate-sheet')).toBeDisabled();
  });

  it('labels every field with a visible label', () => {
    const { rerender } = render(<CharacterCreateDialog {...buildProps()} />);
    expect(
      screen.getByText('Description', { selector: 'label' }),
    ).toBeVisible();
    expect(
      screen.getByText('Seed (optional)', { selector: 'label' }),
    ).toBeVisible();

    rerender(
      <CharacterCreateDialog
        {...buildProps({
          candidate: { id: 'img-1', url: 'https://cdn.test/img-1.jpg' },
          step: 'approve',
        })}
      />,
    );
    expect(screen.getByText('Name', { selector: 'label' })).toBeVisible();
    expect(screen.getByText('Handle', { selector: 'label' })).toBeVisible();
  });

  it('calls generateSheet when the generate button is clicked', () => {
    const generateSheet = vi.fn();
    render(
      <CharacterCreateDialog
        {...buildProps({
          create: {
            description: 'a tall woman',
            isNonHumanoid: false,
            seed: '',
            setDescription: vi.fn(),
            setIsNonHumanoid: vi.fn(),
            setSeed: vi.fn(),
          },
          generateSheet,
        })}
      />,
    );

    fireEvent.click(screen.getByTestId('generate-sheet'));
    expect(generateSheet).toHaveBeenCalledTimes(1);
  });

  it('renders the candidate step actions', () => {
    render(
      <CharacterCreateDialog
        {...buildProps({
          candidate: { id: 'img-1', url: 'https://cdn.test/img-1.jpg' },
          step: 'candidate',
        })}
      />,
    );

    expect(screen.getByTestId('candidate-image')).toBeInTheDocument();
    expect(screen.getByTestId('regenerate-sheet')).toBeInTheDocument();
    expect(screen.getByTestId('discard-sheet')).toBeInTheDocument();
    expect(screen.getByTestId('approve-sheet')).toBeInTheDocument();
  });

  it('submits the approve step with name and handle', () => {
    const createCharacter = vi.fn();
    render(
      <CharacterCreateDialog
        {...buildProps({
          candidate: { id: 'img-1', url: 'https://cdn.test/img-1.jpg' },
          createCharacter,
          step: 'approve',
        })}
      />,
    );

    fireEvent.click(screen.getByTestId('create-character'));
    expect(createCharacter).toHaveBeenCalledTimes(1);
  });
});
