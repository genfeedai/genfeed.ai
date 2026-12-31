import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
  useContextSidebar,
} from '@genfeedai/contexts/ui/context-sidebar-context';
import { IngredientCategory } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  deselectAsset: vi.fn(),
  pathname: '/acme/brand/library/assets',
  requestLightbox: vi.fn(),
  selectedIngredient: null as IIngredient | null,
  setSelectedAsset: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@genfeedai/contexts/ui/asset-selection.context', () => ({
  useAssetSelection: () => ({
    deselectAsset: mocks.deselectAsset,
    requestLightbox: mocks.requestLightbox,
    selectedIngredient: mocks.selectedIngredient,
    setSelectedAsset: mocks.setSelectedAsset,
  }),
}));

vi.mock('@/components/ingredients/inspector/IngredientInspectorRail', () => ({
  default: ({
    detailHref,
    ingredient,
    onDeleted,
    onOpenPreview,
  }: {
    detailHref?: string;
    ingredient: { id: string; metadataLabel: string };
    onDeleted?: (ingredient: { id: string }) => void;
    onOpenPreview?: () => void;
  }) => (
    <div>
      <span>Rail: {ingredient.metadataLabel}</span>
      <span data-testid="detail-href">{detailHref ?? 'none'}</span>
      <input
        aria-label="open-preview"
        disabled={!onOpenPreview}
        onClick={onOpenPreview}
        type="checkbox"
      />
      <input
        aria-label="asset-deleted"
        disabled={!onDeleted}
        onClick={() => onDeleted?.(ingredient)}
        type="checkbox"
      />
      <input
        aria-label="earlier-asset-deleted"
        disabled={!onDeleted}
        onClick={() => onDeleted?.({ id: 'asset-0' })}
        type="checkbox"
      />
    </div>
  ),
}));

// The panel loads the rail lazily; resolve it synchronously for the test.
vi.mock('next/dynamic', async () => {
  const { default: Rail } = await import(
    '@/components/ingredients/inspector/IngredientInspectorRail'
  );
  return { default: () => Rail };
});

import IngredientSidebarPanel from './IngredientSidebarPanel';

const ingredient = {
  category: IngredientCategory.IMAGE,
  id: 'asset-1',
  metadataLabel: 'Launch still',
} as IIngredient;

function CloseControl() {
  const contextSidebar = useContextSidebar();

  return (
    <>
      <button type="button" onClick={contextSidebar?.close}>
        Close sidebar
      </button>
      <button type="button" onClick={contextSidebar?.hide}>
        Hide sidebar
      </button>
    </>
  );
}

function renderPanel() {
  return render(
    <ContextSidebarProvider>
      <CloseControl />
      <ContextSidebarOutlet testId="context-sidebar-outlet" />
      <IngredientSidebarPanel />
    </ContextSidebarProvider>,
  );
}

describe('IngredientSidebarPanel', () => {
  beforeEach(() => {
    mocks.pathname = '/acme/brand/library/assets';
    mocks.deselectAsset.mockClear();
    mocks.requestLightbox.mockClear();
    window.history.replaceState(null, '', '/');
    mocks.selectedIngredient = null;
    mocks.setSelectedAsset.mockClear();
  });

  it('renders nothing into the sidebar without a selected ingredient', () => {
    renderPanel();

    expect(screen.getByTestId('context-sidebar-outlet')).toBeEmptyDOMElement();
  });

  it('renders the selected ingredient and clears the selection on close', async () => {
    mocks.selectedIngredient = ingredient;
    renderPanel();

    expect(await screen.findByText('Rail: Launch still')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close sidebar' }));
    expect(mocks.setSelectedAsset).toHaveBeenCalledWith(null);
  });

  it('closes once the inspected asset is moved to Trash', async () => {
    mocks.selectedIngredient = ingredient;
    window.history.replaceState(null, '', '/?selected=asset-1');
    renderPanel();

    const deleted = await screen.findByRole('checkbox', {
      name: 'asset-deleted',
    });
    expect(deleted).toBeEnabled();
    fireEvent.click(deleted);
    expect(mocks.deselectAsset).toHaveBeenCalledWith('asset-1');
    expect(window.location.search).toBe('');
  });

  it('keeps the newer selection when an earlier delete finishes', async () => {
    mocks.selectedIngredient = ingredient;
    window.history.replaceState(null, '', '/?selected=asset-1');
    renderPanel();

    fireEvent.click(
      await screen.findByRole('checkbox', { name: 'earlier-asset-deleted' }),
    );
    // The store clears only a selection that still holds the trashed asset.
    expect(mocks.deselectAsset).toHaveBeenCalledWith('asset-0');
    expect(mocks.setSelectedAsset).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?selected=asset-1');
  });

  it('offers the full-size preview only where a list answers the request', async () => {
    mocks.selectedIngredient = ingredient;
    const { unmount } = renderPanel();

    const preview = await screen.findByRole('checkbox', {
      name: 'open-preview',
    });
    expect(preview).toBeEnabled();
    fireEvent.click(preview);
    expect(mocks.requestLightbox).toHaveBeenCalledWith(ingredient);
    unmount();

    mocks.pathname = '/acme/brand/publishing/posts';
    renderPanel();
    expect(
      await screen.findByRole('checkbox', { name: 'open-preview' }),
    ).toBeDisabled();
  });

  it('links the admin ingredient to its admin page', async () => {
    mocks.pathname = '/admin/content/ingredients';
    mocks.selectedIngredient = ingredient;
    renderPanel();

    expect(await screen.findByTestId('detail-href')).toHaveTextContent(
      '/admin/content/ingredients/asset-1?type=image',
    );
  });

  it('has no page to link outside the admin', async () => {
    mocks.selectedIngredient = ingredient;
    renderPanel();

    expect(await screen.findByTestId('detail-href')).toHaveTextContent('none');
  });

  it.each([
    ['another Library page', '/acme/brand/library/overview', false],
    ['another page of the brand', '/acme/brand/publishing/posts', false],
    ['another brand', '/acme/other/library/assets', true],
    ['another organization', '/globex/brand/library/assets', true],
    ['the admin', '/admin/content/ingredients', true],
  ])('on %s, drops the selection: %s, %s', (_name, pathname, isDropped) => {
    mocks.selectedIngredient = ingredient;
    const { rerender } = renderPanel();
    expect(mocks.setSelectedAsset).not.toHaveBeenCalled();

    mocks.pathname = pathname;
    rerender(
      <ContextSidebarProvider>
        <CloseControl />
        <ContextSidebarOutlet testId="context-sidebar-outlet" />
        <IngredientSidebarPanel />
      </ContextSidebarProvider>,
    );

    expect(mocks.setSelectedAsset.mock.calls).toEqual(
      isDropped ? [[null]] : [],
    );
  });

  it('keeps the asset when the panel is hidden, but not in the address', async () => {
    window.history.replaceState(null, '', '/?selected=asset-1');
    mocks.selectedIngredient = ingredient;
    renderPanel();
    await screen.findByText('Rail: Launch still');

    fireEvent.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    expect(mocks.setSelectedAsset).not.toHaveBeenCalled();
    expect(window.location.search).toBe('');
  });
});
