// @vitest-environment jsdom
import { queryClientWrapper } from '@app-tests/query-client.harness';
import { IngredientStatus } from '@genfeedai/contracts';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCharactersPage } from './use-characters-page';

const mocks = vi.hoisted(() => ({
  brand: {
    brandId: 'brand-1',
    brands: [{ id: 'brand-1', label: 'Personal brand' }],
    organizationId: 'org-1',
  },
  composeSheetPrompt: vi.fn(),
  createFromSheet: vi.fn(),
  postImage: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  const translate = translateFromCatalog('common.settings.characters');
  return {
    useTranslations: () => translate,
  };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => mocks.brand,
}));

vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => undefined,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({ subscribe: vi.fn(() => vi.fn()) }),
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    ingredientsEndpoint: 'https://cdn.test/ingredients',
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: vi.fn(),
      success: vi.fn(),
      warning: vi.fn(),
    }),
  },
}));

vi.mock('@services/core/socket-manager.service', () => ({
  createMediaHandler: vi.fn(),
}));

vi.mock('@services/content/personas.service', () => ({
  PersonasService: {
    getInstance: () => ({
      composeSheetPrompt: mocks.composeSheetPrompt,
      createFromSheet: mocks.createFromSheet,
    }),
  },
}));

vi.mock('@services/ingredients/images.service', () => ({
  ImagesService: {
    getInstance: () => ({
      post: mocks.postImage,
    }),
  },
}));

describe('useCharactersPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brand = {
      brandId: 'brand-1',
      brands: [{ id: 'brand-1', label: 'Personal brand' }],
      organizationId: 'org-1',
    };
    mocks.composeSheetPrompt.mockResolvedValue({
      prompt: 'CHARACTER REFERENCE SHEET PRESET v1.0.0',
    });
    mocks.postImage.mockResolvedValue({
      id: 'img-1',
      status: IngredientStatus.GENERATED,
      url: 'https://cdn.test/img-1.jpg',
    });
    mocks.createFromSheet.mockResolvedValue({
      handle: 'anna',
      id: 'p1',
      label: 'Anna',
    });
  });

  it('generates a sheet and moves to the candidate step', async () => {
    const { result } = renderHook(() => useCharactersPage(), {
      wrapper: queryClientWrapper(),
    });

    act(() => {
      result.current.create.setDescription('a tall woman');
    });

    await act(async () => {
      await result.current.generateSheet();
    });

    expect(mocks.composeSheetPrompt).toHaveBeenCalledWith({
      description: 'a tall woman',
      isNonHumanoid: false,
    });
    expect(result.current.step).toBe('candidate');
    expect(result.current.candidate?.id).toBe('img-1');
  });

  it('creates a character and resets the create form', async () => {
    const { result } = renderHook(() => useCharactersPage(), {
      wrapper: queryClientWrapper(),
    });

    act(() => {
      result.current.create.setDescription('a tall woman');
    });
    await act(async () => {
      await result.current.generateSheet();
    });

    act(() => {
      result.current.approveCandidate();
    });
    expect(result.current.step).toBe('approve');

    act(() => {
      result.current.approve.setLabel('Anna');
      result.current.approve.setHandle('anna');
    });

    await act(async () => {
      await result.current.createCharacter();
    });

    expect(mocks.createFromSheet).toHaveBeenCalledWith({
      assetId: 'img-1',
      handle: 'anna',
      label: 'Anna',
    });
    expect(result.current.step).toBe('describe');
    expect(result.current.isCreateDialogOpen).toBe(false);
  });

  it('closing the dialog discards the in-progress candidate', async () => {
    const { result } = renderHook(() => useCharactersPage(), {
      wrapper: queryClientWrapper(),
    });

    act(() => {
      result.current.openCreateDialog();
      result.current.create.setDescription('a tall woman');
    });

    await act(async () => {
      await result.current.generateSheet();
    });
    expect(result.current.step).toBe('candidate');

    act(() => {
      result.current.setIsCreateDialogOpen(false);
    });

    expect(result.current.step).toBe('describe');
    expect(result.current.candidate).toBeNull();
    expect(result.current.isCreateDialogOpen).toBe(false);
  });
});
