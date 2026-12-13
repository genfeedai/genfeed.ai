import { useAssetSelection } from '@genfeedai/contexts/ui/asset-selection.context';
import { AssetSelectionProvider } from '@genfeedai/contexts/ui/asset-selection-context';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: 'brand-1', organizationId: 'org-1' }),
}));

const first = { id: 'asset-1' } as IIngredient;
const second = { id: 'asset-2' } as IIngredient;

function wrapper({ children }: { readonly children: ReactNode }) {
  return <AssetSelectionProvider>{children}</AssetSelectionProvider>;
}

describe('asset selection context', () => {
  it('deselects the asset it names', () => {
    const { result } = renderHook(useAssetSelection, { wrapper });

    act(() => result.current.setSelectedAsset(first));
    act(() => result.current.deselectAsset('asset-1'));

    expect(result.current.selectedIngredient).toBeNull();
  });

  it('keeps a newer selection when an earlier asset is deselected', () => {
    const { result } = renderHook(useAssetSelection, { wrapper });

    act(() => result.current.setSelectedAsset(second));
    act(() => result.current.deselectAsset('asset-1'));

    expect(result.current.selectedIngredient).toBe(second);
  });
});
