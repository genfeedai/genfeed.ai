import { IngredientCategory, ModalEnum } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import {
  closeModal,
  openModal,
} from '@genfeedai/helpers/ui/modal/modal.helper';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import IngredientDetailBody from '@/features/ingredients/detail/ingredient-detail-body';
import common from '../../../../messages/en/common.json';
import ui from '../../../../messages/en/ui.json';
import '@testing-library/jest-dom/vitest';

const mocks = vi.hoisted(() => ({ postTextOverlay: vi.fn() }));

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useIsAppAvailable: () => true,
}));
vi.mock('@/features/ingredients/detail-video/IngredientDetailVideo', () => ({
  default: ({
    onAddTextOverlay,
    video,
  }: {
    onAddTextOverlay: (video: unknown) => void;
    video: unknown;
  }) => (
    <button type="button" onClick={() => onAddTextOverlay(video)}>
      Open overlay action
    </button>
  ),
}));
vi.mock('@/features/ingredients/detail-image/IngredientDetailImage', () => ({
  default: () => <div>Image detail</div>,
}));
vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    postTextOverlay: mocks.postTextOverlay,
  }),
}));

type BodyProps = ComponentProps<typeof IngredientDetailBody>;

function renderBody(category: IngredientCategory) {
  const onReload = vi.fn(async () => undefined);
  const props = {
    childIngredients: [],
    credentials: [],
    handlers: {
      // What the real action does once it has checked the asset is a video.
      handleAddTextOverlay: () => openModal(ModalEnum.TEXT_OVERLAY),
    },
    ingredient: { category, id: 'asset-1' } as IIngredient,
    isTrimModalOpen: false,
    isUpdating: false,
    loadingStates: {},
    onReload,
  } as unknown as BodyProps;
  render(
    <NextIntlClientProvider locale="en" messages={{ common, ui }}>
      <IngredientDetailBody {...props} />
    </NextIntlClientProvider>,
  );
  return { onReload };
}

describe('IngredientDetailBody text overlay', () => {
  beforeEach(() => {
    mocks.postTextOverlay.mockReset().mockResolvedValue({ id: 'asset-2' });
  });

  afterEach(() => {
    act(() => {
      closeModal(ModalEnum.TEXT_OVERLAY);
    });
  });

  it('opens the window from the video action and sends the text', async () => {
    const { onReload } = renderBody(IngredientCategory.VIDEO);
    fireEvent.click(
      screen.getByRole('button', { name: 'Open overlay action' }),
    );

    const input = await screen.findByPlaceholderText(
      ui.modalTextOverlay.enterTextToOverlayOn,
    );
    fireEvent.change(input, { target: { value: ' Summer sale ' } });
    fireEvent.click(
      screen.getByRole('button', { name: ui.modalTextOverlay.addText }),
    );

    await waitFor(() => expect(onReload).toHaveBeenCalledOnce());
    expect(mocks.postTextOverlay).toHaveBeenCalledWith('asset-1', {
      position: 'center',
      text: 'Summer sale',
    });
  });

  it('has no text overlay window on an image', async () => {
    renderBody(IngredientCategory.IMAGE);
    act(() => openModal(ModalEnum.TEXT_OVERLAY));

    expect(await screen.findByText('Image detail')).toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText(ui.modalTextOverlay.enterTextToOverlayOn),
    ).not.toBeInTheDocument();
  });
});
