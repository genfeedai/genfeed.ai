import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockUseCurrentUser = vi.fn();

vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => mockUseCurrentUser(),
}));

import { useAdvancedModePreference } from './use-advanced-mode-preference';

function setCurrentUser(settings: Record<string, unknown> | undefined): void {
  mockUseCurrentUser.mockReturnValue({
    currentUser:
      settings === undefined ? undefined : { id: 'user-1', settings },
  });
}

describe('useAdvancedModePreference', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads the saved preference', () => {
    setCurrentUser({ isAdvancedMode: true });
    const { result } = renderHook(() => useAdvancedModePreference());

    expect(result.current.isAdvancedMode).toBe(true);
    expect(result.current.isLoaded).toBe(true);
  });

  it('defaults to simple mode and reports not loaded before the user arrives', () => {
    setCurrentUser(undefined);
    const { result } = renderHook(() => useAdvancedModePreference());

    expect(result.current.isAdvancedMode).toBe(false);
    expect(result.current.isLoaded).toBe(false);
  });
});
