import {
  closeModal,
  isModalOpen,
  openModal,
} from '@helpers/ui/modal/modal.helper';
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCommandPaletteDialog } from '@/hooks/ui/use-command-palette-dialog/use-command-palette-dialog';

const MODAL_ID = 'command-palette';

describe('useCommandPaletteDialog', () => {
  afterEach(() => {
    closeModal(MODAL_ID);
  });

  it('opens the modal when isOpen is true and reports it afterwards', () => {
    const onAfterOpen = vi.fn();

    renderHook(() =>
      useCommandPaletteDialog({
        isOpen: true,
        modalId: MODAL_ID,
        onAfterOpen,
      }),
    );

    expect(isModalOpen(MODAL_ID)).toBe(true);
    expect(onAfterOpen).toHaveBeenCalledTimes(1);
  });

  it('closes a modal that is open when isOpen is false', () => {
    openModal(MODAL_ID);

    renderHook(() =>
      useCommandPaletteDialog({ isOpen: false, modalId: MODAL_ID }),
    );

    expect(isModalOpen(MODAL_ID)).toBe(false);
  });

  it('keeps an already open modal open without announcing it again', () => {
    openModal(MODAL_ID);
    const onAfterOpen = vi.fn();

    renderHook(() =>
      useCommandPaletteDialog({
        isOpen: true,
        modalId: MODAL_ID,
        onAfterOpen,
      }),
    );

    expect(isModalOpen(MODAL_ID)).toBe(true);
    expect(onAfterOpen).not.toHaveBeenCalled();
  });

  it('leaves a closed modal closed when isOpen is false', () => {
    renderHook(() =>
      useCommandPaletteDialog({ isOpen: false, modalId: MODAL_ID }),
    );

    expect(isModalOpen(MODAL_ID)).toBe(false);
  });

  it('follows isOpen across re-renders', () => {
    const { rerender } = renderHook(
      ({ isOpen }: { isOpen: boolean }) =>
        useCommandPaletteDialog({ isOpen, modalId: MODAL_ID }),
      { initialProps: { isOpen: true } },
    );
    expect(isModalOpen(MODAL_ID)).toBe(true);

    rerender({ isOpen: false });
    expect(isModalOpen(MODAL_ID)).toBe(false);

    rerender({ isOpen: true });
    expect(isModalOpen(MODAL_ID)).toBe(true);
  });

  it('closes the modal on unmount when it is open', () => {
    const { unmount } = renderHook(() =>
      useCommandPaletteDialog({ isOpen: true, modalId: MODAL_ID }),
    );
    expect(isModalOpen(MODAL_ID)).toBe(true);

    unmount();

    expect(isModalOpen(MODAL_ID)).toBe(false);
  });
});
