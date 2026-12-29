import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useCameraPermissions } from 'expo-camera';
import { useFocusEffect } from 'expo-router';
import React from 'react';
import { AppState } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import Scan from '@/app/(public)/scan';
import { useMobileAuth } from '@/contexts/auth-context';
import { AuthRequestError, mobileAuthService } from '@/services/auth.service';

const camera = vi.hoisted(() => ({ sees: '' }));

vi.mock('expo-auth-session', () => ({ AuthRequest: vi.fn() }));
vi.mock('expo-camera', () => ({
  // A tap stands for the camera reading what is in front of it.
  CameraView: ({
    onBarcodeScanned,
  }: {
    onBarcodeScanned: (result: { data: string }) => void;
  }) =>
    React.createElement('button', {
      'aria-label': 'Camera',
      onClick: () => onBarcodeScanned({ data: camera.sees }),
      type: 'button',
    }),
  useCameraPermissions: vi.fn(),
}));

const CLAIM = { number: 47, phoneSecret: 'secret', requestId: 'r1' };
const signInWithComputer = vi.fn();
const claimCode = vi.spyOn(mobileAuthService, 'claimComputerCode');

const readPermission = vi.fn();

function allowCamera(granted: boolean) {
  vi.mocked(useCameraPermissions).mockReturnValue([
    { canAskAgain: true, granted },
    vi.fn(),
    readPermission,
  ] as unknown as ReturnType<typeof useCameraPermissions>);
}

beforeEach(() => {
  camera.sees = `genfeed://login#${'a'.repeat(43)}`;
  allowCamera(true);
  readPermission.mockReset().mockResolvedValue(undefined);
  // The screen is in front for as long as it is mounted.
  vi.mocked(useFocusEffect).mockImplementation((effect) =>
    React.useEffect(effect, [effect]),
  );
  claimCode.mockReset().mockResolvedValue(CLAIM);
  signInWithComputer.mockReset().mockReturnValue(new Promise(() => {}));
  vi.mocked(useMobileAuth).mockReturnValue({
    ...useMobileAuth(),
    isLoaded: true,
    isSignedIn: false,
    signInWithComputer,
  });
});

it('shows the number to pick after one scan, however often the camera reports it', async () => {
  render(<Scan />);
  const view = screen.getByLabelText('Camera');
  fireEvent.click(view);
  fireEvent.click(view);
  expect(await screen.findByText('47')).toBeTruthy();
  expect(claimCode).toHaveBeenCalledTimes(1);
});

it('keeps scanning after another QR code', () => {
  camera.sees = 'https://example.com';
  render(<Scan />);
  fireEvent.click(screen.getByLabelText('Camera'));
  expect(screen.getByText(/not a Genfeed sign-in code/)).toBeTruthy();
  expect(screen.getByLabelText('Camera')).toBeTruthy();
  expect(claimCode).not.toHaveBeenCalled();
});

it('offers another scan when the code was already used', async () => {
  claimCode.mockRejectedValueOnce(new AuthRequestError('gone', 404));
  render(<Scan />);
  fireEvent.click(screen.getByLabelText('Camera'));
  expect(await screen.findByText(/already used/)).toBeTruthy();
  fireEvent.click(screen.getByText('Scan again'));
  fireEvent.click(screen.getByLabelText('Camera'));
  expect(await screen.findByText('47')).toBeTruthy();
});

it('takes the number away when the computer cancels', async () => {
  signInWithComputer.mockRejectedValueOnce(new AuthRequestError('gone', 404));
  render(<Scan />);
  fireEvent.click(screen.getByLabelText('Camera'));
  expect(await screen.findByText(/was cancelled/)).toBeTruthy();
  expect(screen.queryByText('47')).toBeNull();
});

it('stops waiting when the screen closes', async () => {
  const view = render(<Scan />);
  fireEvent.click(screen.getByLabelText('Camera'));
  await waitFor(() => expect(signInWithComputer).toHaveBeenCalled());
  const signal: AbortSignal = signInWithComputer.mock.calls[0][1];
  expect(signal.aborted).toBe(false);
  view.unmount();
  expect(signal.aborted).toBe(true);
});

it('asks for the camera before showing it', () => {
  allowCamera(false);
  render(<Scan />);
  expect(screen.queryByLabelText('Camera')).toBeNull();
  expect(screen.getByText('Continue')).toBeTruthy();
});

it.each([429, 503])(
  'does not call the code used up after a %i',
  async (status) => {
    claimCode.mockRejectedValueOnce(new AuthRequestError('later', status));
    render(<Scan />);
    fireEvent.click(screen.getByLabelText('Camera'));
    expect(await screen.findByText(/could not be reached/)).toBeTruthy();
    expect(screen.queryByText(/already used/)).toBeNull();
  },
);

it('reads the camera permission again when the person comes back', () => {
  allowCamera(false);
  vi.mocked(AppState.addEventListener).mockClear();
  render(<Scan />);
  const change = vi.mocked(AppState.addEventListener).mock.calls[0][1];
  change('background');
  expect(readPermission).not.toHaveBeenCalled();
  change('active');
  expect(readPermission).toHaveBeenCalledTimes(1);
});
