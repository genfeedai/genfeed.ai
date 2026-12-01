import { CommandPaletteService } from '@genfeedai/services/core/command-palette.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDefaultCommandsRegistration } from '@/hooks/commands/use-default-commands-registration/use-default-commands-registration';

interface SelectedBrandStub {
  id: string;
  organization: { id: string; slug: string };
  slug: string;
}

const mockUseBrand = vi.hoisted(() =>
  vi.fn((): { selectedBrand: SelectedBrandStub | null } => ({
    selectedBrand: null,
  })),
);

const mockUseRoutedOrganization = vi.hoisted(() =>
  vi.fn((): { confirmedOrganizationSlug: string | null } => ({
    confirmedOrganizationSlug: null,
  })),
);

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: mockUseBrand,
}));

vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: mockUseRoutedOrganization,
  }),
);

const BRAND_SCOPED_COMMAND = 'gen-video';
const ORG_SCOPED_COMMAND = 'help-shortcuts';
const CONTEXT_FREE_COMMAND = 'help-docs';
const NEW_TASK_COMMAND = 'action-new-task';

const brandA: SelectedBrandStub = {
  id: 'brand-id',
  organization: { id: 'org-id', slug: 'test-org' },
  slug: 'test-brand',
};

function registeredIds(): string[] {
  return CommandPaletteService.getAllCommands().map((command) => command.id);
}

describe('useDefaultCommandsRegistration', () => {
  beforeEach(() => {
    CommandPaletteService.clearCommands();
    mockUseRoutedOrganization.mockReturnValue({
      confirmedOrganizationSlug: 'test-org',
    });
    mockUseBrand.mockReturnValue({ selectedBrand: brandA });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    CommandPaletteService.clearCommands();
  });

  it('registers the brand-scoped commands with the confirmed org and selected brand', () => {
    renderHook(() => useDefaultCommandsRegistration());

    expect(registeredIds()).toEqual(
      expect.arrayContaining([
        BRAND_SCOPED_COMMAND,
        ORG_SCOPED_COMMAND,
        CONTEXT_FREE_COMMAND,
        NEW_TASK_COMMAND,
      ]),
    );
  });

  it('opens the task composer from the New task command', () => {
    const onOpen = vi.fn();
    window.addEventListener('workspace:open-task-composer', onOpen);
    renderHook(() => useDefaultCommandsRegistration());

    CommandPaletteService.getAllCommands()
      .find((command) => command.id === NEW_TASK_COMMAND)
      ?.action();

    expect(onOpen).toHaveBeenCalledTimes(1);
    window.removeEventListener('workspace:open-task-composer', onOpen);
  });

  it('keeps only the context-free commands when the route is unscoped and no brand is selected', () => {
    mockUseRoutedOrganization.mockReturnValue({
      confirmedOrganizationSlug: null,
    });
    mockUseBrand.mockReturnValue({ selectedBrand: null });

    renderHook(() => useDefaultCommandsRegistration());

    const ids = registeredIds();
    expect(ids).toContain(CONTEXT_FREE_COMMAND);
    expect(ids).not.toContain(ORG_SCOPED_COMMAND);
    expect(ids).not.toContain(BRAND_SCOPED_COMMAND);
  });

  it('falls back to the selected brand organization when the route has no confirmed org (e.g. /settings/personal)', () => {
    mockUseRoutedOrganization.mockReturnValue({
      confirmedOrganizationSlug: null,
    });

    renderHook(() => useDefaultCommandsRegistration());

    expect(registeredIds()).toEqual(
      expect.arrayContaining([BRAND_SCOPED_COMMAND, ORG_SCOPED_COMMAND]),
    );
  });

  it('removes what it registered on unmount and leaves other commands alone', () => {
    CommandPaletteService.registerCommands([
      {
        action: () => undefined,
        category: 'navigation',
        id: 'someone-elses-command',
        label: 'Someone else',
      },
    ]);
    const { unmount } = renderHook(() => useDefaultCommandsRegistration());
    expect(registeredIds()).toContain(BRAND_SCOPED_COMMAND);

    unmount();

    expect(registeredIds()).toEqual(['someone-elses-command']);
  });

  it('registers each command once across a remount (re-navigation)', () => {
    const warn = vi.spyOn(logger, 'warn');

    const first = renderHook(() => useDefaultCommandsRegistration());
    const countAfterFirstMount = CommandPaletteService.getCommandCount();
    first.unmount();
    expect(CommandPaletteService.getCommandCount()).toBe(0);

    const second = renderHook(() => useDefaultCommandsRegistration());
    expect(CommandPaletteService.getCommandCount()).toBe(countAfterFirstMount);

    second.unmount();
    expect(CommandPaletteService.getCommandCount()).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('drops the brand-scoped commands when the brand is deselected', () => {
    const { rerender } = renderHook(() => useDefaultCommandsRegistration());
    expect(registeredIds()).toContain(BRAND_SCOPED_COMMAND);

    mockUseBrand.mockReturnValue({ selectedBrand: null });
    rerender();

    const ids = registeredIds();
    expect(ids).not.toContain(BRAND_SCOPED_COMMAND);
    expect(ids).toContain(ORG_SCOPED_COMMAND);
  });

  it('registers nothing and keeps the app running when registration fails', () => {
    vi.spyOn(CommandPaletteService, 'registerCommands').mockImplementation(
      () => {
        throw new Error('boom');
      },
    );
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    const { unmount } = renderHook(() => useDefaultCommandsRegistration());
    unmount();

    expect(CommandPaletteService.getCommandCount()).toBe(0);
    expect(warn).toHaveBeenCalledWith('Failed to initialize command palette', {
      error: expect.any(Error),
    });
  });
});
