import { CredentialPlatform } from '@genfeedai/contracts';
import type { IFacebookLiveVideo } from '@genfeedai/contracts/interfaces';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DialogWindow } from '@ui/primitives/dialog';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FacebookLiveDialog from '@/features/brands/components/integrations/FacebookLiveDialog';
import { useLeaveConfirmation } from '@/features/settings/modal/use-leave-confirmation';

const openConfirm = vi.hoisted(() => vi.fn());
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm }) }),
);

const startLive = vi.fn();
const endLive = vi.fn();
const copyToClipboard = vi.hoisted(() => vi.fn(async () => true));

vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: { getInstance: () => ({ copyToClipboard }) },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ getToken: async () => 'token' }),
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: async () => 'token',
}));

vi.mock('@services/external/services.service', () => ({
  ServicesService: class {
    postEndFacebookLive = endLive;
    postStartFacebookLive = startLive;
  },
}));

const connection = {
  credentialId: 'cred-1',
  name: 'Launch Page',
  platform: CredentialPlatform.FACEBOOK,
};

const started: IFacebookLiveVideo = {
  liveVideoId: 'live-1',
  permalinkUrl: 'https://www.facebook.com/page-1/videos/live-1',
  postId: 'post-1',
  state: 'live',
  streamKey: 'KEY-1',
  streamUrl: 'rtmps://live-api-s.facebook.com:443/rtmp',
};

function renderDialog() {
  return render(
    <FacebookLiveDialog connection={connection} onOpenChange={vi.fn()} open />,
  );
}

/** The Settings window's page area, with a Go live button that opens this one. */
function SettingsPage() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <DialogWindow backLabel="Back">
      <button onClick={() => setIsOpen(true)} type="button">
        Go live
      </button>
      <FacebookLiveDialog
        connection={connection}
        onOpenChange={setIsOpen}
        open={isOpen}
      />
    </DialogWindow>
  );
}

/** The Settings menu, which stays usable next to an open dialog. */
function SettingsMenu({ onLeave }: { onLeave: () => void }) {
  const confirmLeave = useLeaveConfirmation();
  return (
    <button onClick={() => confirmLeave(onLeave)} type="button">
      Members
    </button>
  );
}

const otherConnection = {
  credentialId: 'cred-2',
  name: 'Second Page',
  platform: CredentialPlatform.FACEBOOK,
};

/** Two Pages that share one dialog, as the Connectors table does. */
function TwoPages() {
  const [target, setTarget] = useState<typeof connection | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      {[connection, otherConnection].map((page) => (
        <button
          key={page.credentialId}
          onClick={() => {
            setTarget(page);
            setIsOpen(true);
          }}
          type="button"
        >
          {`Go live on ${page.name}`}
        </button>
      ))}
      <FacebookLiveDialog
        connection={target}
        onOpenChange={setIsOpen}
        open={isOpen}
      />
    </>
  );
}

describe('FacebookLiveDialog', () => {
  beforeEach(() => {
    openConfirm.mockReset();
    startLive.mockReset();
    endLive.mockReset();
  });

  it('starts a live video and shows the address and key for the encoder', async () => {
    startLive.mockResolvedValue(started);
    renderDialog();

    fireEvent.change(screen.getByLabelText(/Title/), {
      target: { value: 'Launch day' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start live video' }));

    expect(
      await screen.findByDisplayValue(started.streamUrl ?? ''),
    ).toBeVisible();
    expect(screen.getByLabelText('Stream key')).toHaveValue('KEY-1');
    expect(screen.getByLabelText('Stream key')).toHaveAccessibleDescription(
      /Shown once/,
    );
    expect(screen.getByRole('note')).toHaveTextContent(
      'Paste both into your streaming software',
    );
    expect(startLive).toHaveBeenCalledWith('cred-1', { title: 'Launch day' });

    fireEvent.click(screen.getByRole('button', { name: 'Copy stream key' }));
    expect(
      await screen.findByRole('button', { name: 'Copied' }),
    ).toBeInTheDocument();
    expect(copyToClipboard).toHaveBeenCalledWith('KEY-1');
  });

  it('asks before the Settings menu leaves a live video, from Start until it ended', async () => {
    let start = (_live: IFacebookLiveVideo) => {};
    startLive.mockReturnValue(
      new Promise<IFacebookLiveVideo>((resolve) => {
        start = resolve;
      }),
    );
    endLive.mockResolvedValue({ postId: 'post-1', state: 'ended' });
    const onLeave = vi.fn();
    render(
      <div aria-label="Settings" role="dialog">
        <SettingsMenu onLeave={onLeave} />
        <SettingsPage />
      </div>,
    );
    const leave = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Members' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go live' }));
    leave();
    expect(onLeave).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText(/Title/), {
      target: { value: 'Launch' },
    });
    fireEvent.submit(screen.getByLabelText(/Title/));
    leave();
    await act(async () => start(started));
    leave();
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(openConfirm).toHaveBeenCalledTimes(2);
    expect(openConfirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ label: 'Leave this live video?' }),
    );

    fireEvent.click(screen.getByRole('button', { name: /^End/ }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^End/ })).toBeNull(),
    );
    leave();
    expect(onLeave).toHaveBeenCalledTimes(2);
  });

  it('ends the live video and drops the key from the screen', async () => {
    startLive.mockResolvedValue(started);
    endLive.mockResolvedValue({
      endedAt: '2026-11-23T14:00:00.000Z',
      liveVideoId: 'live-1',
      permalinkUrl: started.permalinkUrl,
      postId: 'post-1',
      state: 'ended',
    });
    renderDialog();
    fireEvent.change(screen.getByLabelText(/Title/), {
      target: { value: 'Launch day' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start live video' }));
    await screen.findByDisplayValue('KEY-1');

    fireEvent.click(screen.getByRole('button', { name: 'End live video' }));

    await waitFor(() =>
      expect(screen.queryByDisplayValue('KEY-1')).not.toBeInTheDocument(),
    );
    expect(endLive).toHaveBeenCalledWith('cred-1', 'post-1');
    expect(
      screen.getByRole('link', { name: 'View the video on Facebook' }),
    ).toHaveAttribute('href', started.permalinkUrl);
    expect(screen.getByRole('status')).toHaveTextContent(
      'The live video has ended',
    );
  });

  it('tells the user when the live video could not start', async () => {
    startLive.mockRejectedValue(new Error('refused'));
    renderDialog();
    fireEvent.change(screen.getByLabelText(/Title/), {
      target: { value: 'Launch day' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start live video' }));

    expect(
      await screen.findByText(/Could not start the live video/),
    ).toBeVisible();
  });

  it('takes over the Settings window and hands focus back on Back', async () => {
    const user = userEvent.setup();
    render(<SettingsPage />);

    const goLive = screen.getByRole('button', { name: 'Go live' });
    await user.click(goLive);

    expect(
      await screen.findByRole('region', { name: 'Go live on Facebook' }),
    ).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    await waitFor(() => expect(goLive).toHaveFocus());
  });

  it("keeps a start answered after dismissal off another Page's dialog", async () => {
    const user = userEvent.setup();
    let answer: (video: IFacebookLiveVideo) => void = () => undefined;
    startLive.mockImplementationOnce(
      () =>
        new Promise<IFacebookLiveVideo>((resolve) => {
          answer = resolve;
        }),
    );
    render(<TwoPages />);

    await user.click(
      screen.getByRole('button', { name: 'Go live on Launch Page' }),
    );
    await user.type(screen.getByLabelText(/Title/), 'Launch day');
    await user.click(screen.getByRole('button', { name: 'Start live video' }));
    await waitFor(() => expect(startLive).toHaveBeenCalledTimes(1));
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );

    await user.click(
      screen.getByRole('button', { name: 'Go live on Second Page' }),
    );
    await screen.findByRole('dialog', { name: 'Go live on Facebook' });
    await act(async () => {
      answer(started);
    });

    expect(screen.getByLabelText(/Title/)).toHaveValue('');
    expect(screen.queryByDisplayValue('KEY-1')).not.toBeInTheDocument();
  });
});
