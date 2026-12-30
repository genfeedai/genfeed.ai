import type { IBrandKitDraft } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrandOsSettingsCardProps } from '@/features/brands/props/brand-os-settings.props';
import BrandKitPage from './content';

const mocks = vi.hoisted(() => ({
  brand: null as {
    id: string;
    label: string;
    description: string;
    slug: string;
    text?: string;
  } | null,
  role: 'owner',
  isDirty: true,
  capture: vi.fn(),
  push: vi.fn(),
  search: '',
  upload: vi.fn(),
  revisionContent: {
    id: 'draft-1',
    brandId: 'brand-1',
    organizationId: 'org-1',
    status: 'ready',
    sourceType: 'manual',
    assetCandidates: [],
    diagnostics: [],
    evidence: [],
    fields: {
      description: {
        key: 'description',
        label: 'Description',
        group: 'profile',
        ownerPath: 'brand.description',
        applyActionDefault: 'accept',
        currentValue: 'Saved description',
        proposedValue: 'Proposed description',
        diagnostics: [],
        evidence: [],
      },
    },
    readiness: {
      status: 'complete',
      score: 100,
      requiredFields: [],
      missingFields: [],
      diagnostics: [],
    },
  } satisfies IBrandKitDraft,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
  usePathname: () => '/acme/acme/settings/brand-kit',
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: 'brand',
    href: (path: string) => `/acme/acme${path}`,
  }),
}));
vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => mocks.role,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));
vi.mock('@services/social/brands.service', () => ({
  BrandsService: { getInstance: vi.fn() },
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@/lib/analytics', () => ({
  captureBrandOsFunnelStage: mocks.capture,
}));
vi.mock('@/hooks/pages/use-brand-detail/use-brand-detail', () => ({
  useBrandDetail: () => ({
    brand: mocks.brand,
    brandId: 'brand-1',
    deletingRefId: null,
    handleOpenUploadModal: mocks.upload,
    handleRefreshBrand: vi.fn(),
    handleRequestDeleteReference: vi.fn(),
    hasBrandId: true,
    isLoading: false,
  }),
}));
vi.mock('@/features/brands/components/brand-kit/BrandOsSettingsCard', () => ({
  default: ({ renderWorkspace }: BrandOsSettingsCardProps) =>
    renderWorkspace?.({
      content: mocks.revisionContent,
      approvedContent: null,
      requiredTextContext: {
        fields: [{ characters: 110, field: 'promptGuidelines' }],
        maxCharacters: 6000,
        overflowCharacters: 0,
        requiredCharacters: 772,
      },
      isApproved: false,
      renderFields: (groups) => <p>Revision fields: {groups.join(', ')}</p>,
      review: <p>Approval and rules</p>,
      history: <p>Revision picker</p>,
      share: <p>Export and publish</p>,
      policy: <p>Publishing policy editor</p>,
      isDirty: mocks.isDirty,
      isLoading: false,
      isSaveDisabled: false,
      isReadOnly: false,
      error: null,
      onSave: vi.fn(),
      onVideoChange: vi.fn(),
      onFinishingChange: vi.fn(),
    }),
}));
vi.mock('@/features/brands/components/brand-kit/BrandKitReviewCard', () => ({
  default: (props: {
    loadClaimedBrandOsDraft?: boolean;
    onDraftCreated?: unknown;
  }) => (
    <p
      data-testid="scan"
      data-claimed={String(props.loadClaimedBrandOsDraft)}
      data-persist={String(Boolean(props.onDraftCreated))}
    >
      Scan workflow
    </p>
  ),
}));
vi.mock(
  '@/features/brands/components/sidebar/BrandDetailManualKitCard',
  () => ({
    default: () => <p>Manual draft workflow</p>,
  }),
);
vi.mock(
  '@/features/brands/components/brand-kit/writing-voice/BrandWritingVoiceEditor',
  () => ({
    default: ({ section }: { section: string }) => <p>Live {section} editor</p>,
  }),
);
vi.mock(
  '@/features/brands/components/sidebar/BrandDetailReferencesCard',
  () => ({
    default: () => <p>References</p>,
  }),
);
vi.mock('@ui/card/brand-completeness-card/BrandCompletenessCard', () => ({
  default: () => <p>Completeness</p>,
}));
vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    label,
    overflow,
    right,
  }: {
    children: ReactNode;
    label?: string;
    overflow?: ReactNode;
    right?: ReactNode;
  }) => (
    <main aria-label={label}>
      <div data-testid="subbar">
        {overflow}
        {right}
      </div>
      {children}
    </main>
  ),
}));
describe('Brand Kit workspace', () => {
  beforeEach(() => {
    mocks.brand = {
      id: 'brand-1',
      label: 'Acme',
      description: 'Acme',
      slug: 'acme',
    };
    mocks.role = 'owner';
    mocks.isDirty = true;
    mocks.search = '';
  });

  it('keeps its links in the Settings modal when it is open there', () => {
    mocks.isDirty = false;
    mocks.search = 'settings=brand%2Fbrand-kit';
    render(<BrandKitPage />);
    fireEvent.keyDown(
      within(screen.getByTestId('subbar')).getByRole('button', {
        name: 'Brand Kit actions',
      }),
      { key: 'Enter' },
    );
    expect(
      screen.getByRole('menuitem', { name: 'Content rules & examples' }),
    ).toHaveAttribute(
      'href',
      '/acme/acme/settings/brand-kit?settings=brand%2Fcontent-rules',
    );
    expect(
      screen.getByRole('menuitem', { name: 'Guided setup' }),
    ).toHaveAttribute(
      'href',
      '/acme/acme/settings/brand-kit?settings=brand%2Fbrand-kit%2Fsetup',
    );
  });

  it('keeps the page title when the brand is missing', () => {
    mocks.brand = null;
    render(<BrandKitPage />);
    expect(screen.getByRole('main', { name: 'Brand Kit' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Brand not found.' }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('scan')).not.toBeInTheDocument();
  });

  it('shows every section on one page, with no tabs and no duplicate page heading', () => {
    render(<BrandKitPage />);
    expect(
      screen.queryByRole('tab', { name: 'Overview' }),
    ).not.toBeInTheDocument();
    expect(
      screen
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual([
      'Identity',
      'Visual identity',
      'Writing voice',
      'Strategy',
      'Video',
      'Publishing',
    ]);
    expect(
      screen.queryByRole('heading', { name: 'Brand Kit' }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('brand-kit-local-preview')).toBeInTheDocument();
  });

  it('collapses and restores the preview rail', () => {
    render(<BrandKitPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide preview' }));
    expect(
      screen.queryByTestId('brand-kit-local-preview'),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show preview' }));
    expect(screen.getByTestId('brand-kit-local-preview')).toBeInTheDocument();
  });

  it('opens approval from Review changes only', () => {
    render(<BrandKitPage />);
    expect(screen.queryByText('Approval and rules')).not.toBeInTheDocument();
    fireEvent.click(
      within(screen.getByTestId('subbar')).getByRole('button', {
        name: 'Review changes',
      }),
    );
    expect(screen.getByText('Approval and rules')).toBeInTheDocument();
  });

  it('puts the publishing policy on the page, not in a dialog', () => {
    render(<BrandKitPage />);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Publishing' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Publishing policy editor')).toBeInTheDocument();
  });

  it.each([
    ['Version history', 'Revision picker'],
    ['Share & export', 'Export and publish'],
  ])('opens %s from the actions menu', async (item, body) => {
    render(<BrandKitPage />);
    expect(screen.queryByText(body)).not.toBeInTheDocument();
    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Brand Kit actions' }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: item }));
    expect(await screen.findByText(body)).toBeInTheDocument();
  });

  it('puts the page actions in the shared subbar', () => {
    render(<BrandKitPage />);
    const subbar = within(screen.getByTestId('subbar'));
    expect(
      subbar.getByRole('button', { name: 'Scan website' }),
    ).toBeInTheDocument();
    expect(
      subbar.getByRole('button', { name: 'Brand Kit actions' }),
    ).toBeInTheDocument();
    expect(
      subbar.getByRole('button', { name: 'Review changes' }),
    ).toBeInTheDocument();
  });

  it('keeps the scan close button in the header row, as the only one', () => {
    mocks.isDirty = false;
    render(<BrandKitPage />);
    fireEvent.click(
      within(screen.getByTestId('subbar')).getByRole('button', {
        name: 'Scan website',
      }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Scan website' });
    const close = within(dialog).getByRole('button', { name: 'Close' });
    const title = within(dialog).getByRole('heading', { name: 'Scan website' });
    const header = title.parentElement;
    expect(close.parentElement).toBe(header);
    expect(within(header as HTMLElement).getAllByRole('button')).toEqual([
      close,
    ]);
    fireEvent.click(close);
    expect(dialog).not.toBeInTheDocument();
  });

  it('retains captured drafts and read-only member scan access without revision write callbacks', () => {
    mocks.role = 'member';
    try {
      render(<BrandKitPage />);
      expect(screen.getByTestId('scan')).toHaveAttribute(
        'data-claimed',
        'true',
      );
      expect(screen.getByTestId('scan')).toHaveAttribute(
        'data-persist',
        'false',
      );
    } finally {
      mocks.role = 'owner';
    }
  });

  it('edits voice and strategy in their live editors and keeps the revision fields for visual and identity', () => {
    render(<BrandKitPage />);
    expect(screen.getByText('Live voice editor')).toBeInTheDocument();
    expect(screen.getByText('Live strategy editor')).toBeInTheDocument();
    expect(
      screen.getByText('Revision fields: profile, links'),
    ).toBeInTheDocument();
    expect(screen.getByText('Revision fields: visual')).toBeInTheDocument();
  });

  it('shows the text budget in Writing voice, counted from the saved revision', () => {
    render(<BrandKitPage />);
    const budget = screen.getByRole('region', { name: 'Text budget' });
    expect(budget).toHaveTextContent('772 of 6,000 characters');
    expect(budget).toHaveTextContent('Counted from the last saved draft');
  });

  it.each(['owner', 'admin'])(
    'lets an %s edit the stored brand guidelines',
    (role) => {
      mocks.role = role;
      mocks.brand = {
        id: 'brand-1',
        label: 'Acme',
        description: 'Acme',
        slug: 'acme',
        text: 'Write about paper boats.',
      };
      render(<BrandKitPage />);

      expect(
        screen.getByRole('textbox', { name: 'Brand guidelines' }),
      ).toHaveValue('Write about paper boats.');
    },
  );

  it('offers members no brand guidelines field', () => {
    mocks.role = 'member';
    render(<BrandKitPage />);

    expect(
      screen.queryByRole('textbox', { name: 'Brand guidelines' }),
    ).not.toBeInTheDocument();
  });

  it('keeps one save bar for the revision draft', () => {
    render(<BrandKitPage />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Unsaved revision changes',
    );
    expect(screen.getAllByRole('button', { name: 'Save draft' })).toHaveLength(
      1,
    );
  });
});
