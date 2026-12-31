import { ModalEnum } from '@genfeedai/contracts';
import { logger } from '@genfeedai/services/core/logger.service';
import { isModalOpen, openModal } from '@helpers/ui/modal/modal.helper';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type CrudModalOptions,
  useCrudModal,
} from '@/hooks/ui/use-crud-modal/use-crud-modal';

type Row = { id: string; name: string; [key: string]: unknown };
type Fields = { description?: string; isActive?: boolean; name: string };

/** The records the API holds, and the error messages the person was shown. */
const world = vi.hoisted(() => ({
  errors: [] as string[],
  isApiDown: false,
  rows: [] as Row[],
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => {
  const assertUp = () => {
    if (world.isApiDown) throw new Error('API down');
  };
  const service = {
    delete: async (id: string) => {
      assertUp();
      world.rows = world.rows.filter((row) => row.id !== id);
    },
    patch: async (id: string, data: object) => {
      assertUp();
      world.rows = world.rows.map((row) =>
        row.id === id ? { ...row, ...data } : row,
      );
      return world.rows.find((row) => row.id === id);
    },
    post: async (data: object) => {
      assertUp();
      const row = { ...data, id: `new-${world.rows.length + 1}` } as Row;
      world.rows.push(row);
      return row;
    },
  };
  const getService = async () => service;
  return { useAuthedService: () => getService };
});
vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));
vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (message: string) => world.errors.push(message),
    }),
  },
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/brands' }));

const schema: StandardSchemaV1<Fields, Fields> = {
  '~standard': {
    validate: (value) => ({ value: value as Fields }),
    vendor: 'test',
    version: 1,
  },
};
const existing: Row = { id: 'brand-1', name: 'Acme' };

function openCrudModal(overrides: Partial<CrudModalOptions<Row, Fields>> = {}) {
  /** How the host page was told the modal ended. */
  const outcomes: string[] = [];
  const options: CrudModalOptions<Row, Fields> = {
    defaultValues: { name: '' },
    entity: null,
    modalId: ModalEnum.BRAND,
    onClose: () => outcomes.push('cancelled'),
    onConfirm: (isRefreshing) =>
      outcomes.push(isRefreshing ? 'saved, refresh' : 'saved'),
    schema,
    serviceFactory: vi.fn(),
    ...overrides,
  };
  openModal(options.modalId);
  const view = renderHook(
    ({ entity }: { entity: Row | null }) =>
      useCrudModal<Row, Fields>({ ...options, entity }),
    { initialProps: { entity: options.entity } },
  );
  return {
    ...view,
    outcomes,
    submit: () =>
      act(async () => {
        await view.result.current.onSubmit({ preventDefault: () => {} });
      }),
    type: (name: string) =>
      act(() => view.result.current.form.setValue('name', name)),
  };
}

describe('useCrudModal', () => {
  beforeEach(() => {
    vi.mocked(logger.error).mockClear();
    world.errors = [];
    world.isApiDown = false;
    world.rows = [{ ...existing }];
  });

  describe('creating', () => {
    it('stores what was typed, closes the modal and refreshes the page', async () => {
      const modal = openCrudModal();
      expect(modal.result.current.handleDelete).toBeUndefined();

      modal.type('Globex');
      await modal.submit();

      expect(world.rows).toEqual([existing, { id: 'new-2', name: 'Globex' }]);
      expect(isModalOpen(ModalEnum.BRAND)).toBe(false);
      expect(modal.outcomes).toEqual(['saved, refresh']);
      expect(modal.result.current.form.getValues()).toEqual({ name: '' });
      expect(modal.result.current.isSubmitting).toBe(false);
    });

    it('keeps the modal open with the typed text when saving fails', async () => {
      world.isApiDown = true;
      const modal = openCrudModal();

      modal.type('Globex');
      await modal.submit();

      expect(world.errors).toEqual(['Failed to create']);
      expect(isModalOpen(ModalEnum.BRAND)).toBe(true);
      expect(modal.outcomes).toEqual([]);
      expect(modal.result.current.form.getValues('name')).toBe('Globex');
      expect(modal.result.current.isSubmitting).toBe(false);
    });

    it('stores the transformed form when the modal transforms it', async () => {
      const modal = openCrudModal({
        transformSubmitData: ({ name }) => ({ name: name.toUpperCase() }),
      });

      modal.type('Globex');
      await modal.submit();

      expect(world.rows[1]).toEqual({ id: 'new-2', name: 'GLOBEX' });
    });
  });

  describe('editing', () => {
    it('fills the form from the record and updates that record', async () => {
      const modal = openCrudModal({ entity: existing });
      expect(modal.result.current.form.getValues()).toEqual({ name: 'Acme' });

      modal.type('Acme Inc');
      await modal.submit();

      expect(world.rows).toEqual([{ id: 'brand-1', name: 'Acme Inc' }]);
      expect(isModalOpen(ModalEnum.BRAND)).toBe(false);
      expect(modal.outcomes).toEqual(['saved, refresh']);
    });

    it('says the update failed and leaves the modal open', async () => {
      world.isApiDown = true;
      const modal = openCrudModal({ entity: existing });

      await modal.submit();

      expect(world.errors).toEqual(['Failed to update']);
      expect(isModalOpen(ModalEnum.BRAND)).toBe(true);
      expect(world.rows).toEqual([existing]);
    });

    it('keeps typed text when the same record is loaded again', () => {
      const modal = openCrudModal({ entity: existing });
      modal.type('Half typed');

      modal.rerender({ entity: { id: 'brand-1', name: 'Acme reloaded' } });

      expect(modal.result.current.form.getValues('name')).toBe('Half typed');
    });

    it('loads another record, and clears the form for a new one', () => {
      const modal = openCrudModal({ entity: existing });

      modal.rerender({ entity: { id: 'brand-2', name: 'Initech' } });
      expect(modal.result.current.form.getValues('name')).toBe('Initech');

      modal.rerender({ entity: null });
      expect(modal.result.current.form.getValues('name')).toBe('');
    });
  });

  it('leaves saving to a custom handler, which gets the record and the form', async () => {
    const modal = openCrudModal({
      customSubmitHandler: async (_service, entity, formData) => {
        world.rows = [
          { ...existing, name: `${entity?.name} -> ${formData.name}` },
        ];
        return existing;
      },
      entity: existing,
    });

    modal.type('Renamed');
    await modal.submit();

    expect(world.rows).toEqual([{ id: 'brand-1', name: 'Acme -> Renamed' }]);
    expect(modal.outcomes).toEqual(['saved, refresh']);
  });

  it('stays open without a second message when a custom handler already said what is missing', async () => {
    const modal = openCrudModal({
      customSubmitHandler: async () => {
        world.errors.push('Add an image or video');
        return null;
      },
    });

    modal.type('Globex');
    await modal.submit();

    expect(world.errors).toEqual(['Add an image or video']);
    expect(logger.error).not.toHaveBeenCalled();
    expect(isModalOpen(ModalEnum.BRAND)).toBe(true);
    expect(modal.outcomes).toEqual([]);
    expect(modal.result.current.form.getValues('name')).toBe('Globex');
    expect(modal.result.current.isSubmitting).toBe(false);
  });

  describe('deleting', () => {
    it('removes the record and refreshes the page', async () => {
      const modal = openCrudModal({ entity: existing });

      await act(async () => modal.result.current.handleDelete?.());

      expect(world.rows).toEqual([]);
      expect(isModalOpen(ModalEnum.BRAND)).toBe(false);
      expect(modal.outcomes).toEqual(['saved, refresh']);
    });

    it('says so when the record could not be deleted, without a refresh', async () => {
      world.isApiDown = true;
      const modal = openCrudModal({ entity: existing });

      await act(async () => modal.result.current.handleDelete?.());

      expect(world.errors).toEqual(['Failed to delete']);
      expect(world.rows).toEqual([existing]);
      expect(modal.outcomes).toEqual(['cancelled']);
    });
  });

  it('drops the typed text and closes only its own modal on cancel', () => {
    openModal(ModalEnum.BRAND);
    const modal = openCrudModal({
      defaultValues: { description: '', isActive: true, name: '' },
      modalId: ModalEnum.FOLDER,
    });
    modal.type('Never mind');

    act(() => modal.result.current.closeModal());

    expect(isModalOpen(ModalEnum.FOLDER)).toBe(false);
    expect(isModalOpen(ModalEnum.BRAND)).toBe(true);
    expect(modal.outcomes).toEqual(['cancelled']);
    expect(modal.result.current.form.getValues()).toEqual({
      description: '',
      isActive: true,
      name: '',
    });
  });
});
