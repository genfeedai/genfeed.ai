import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogHeaderClose,
  DialogTitle,
  DialogTrigger,
  DialogWindow,
  DialogWindowBridge,
} from './dialog';

describe('Dialog scrolling', () => {
  it('keeps the header and footer outside the default body scroll region', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Long setup</DialogTitle>
            <DialogDescription>Follow these steps.</DialogDescription>
          </DialogHeader>
          <DialogBody>Setup content</DialogBody>
          <DialogFooter>
            <DialogClose>Finish</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    const region = screen
      .getByText('Setup content')
      .closest('[data-modal-scroll-region]');
    expect(region).toHaveClass('min-h-0', 'overflow-y-auto');
    expect(screen.getByRole('dialog')).toHaveClass('max-h-[90dvh]');
    expect(screen.getByRole('dialog')).not.toHaveClass('overflow-y-auto');
    expect(region).not.toContainElement(
      screen.getByRole('heading', { name: 'Long setup' }),
    );
    expect(region).not.toContainElement(
      screen.getByRole('button', { name: 'Finish' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('allows an explicit body scroll opt-out for content that owns its scrolling', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Custom pane</DialogTitle>
          </DialogHeader>
          <DialogBody scrollable={false}>Custom scroll pane</DialogBody>
        </DialogContent>
      </Dialog>,
    );
    expect(
      screen
        .getByText('Custom scroll pane')
        .closest('[data-modal-scroll-region]'),
    ).toBeNull();
  });

  it('applies the size preset to the content width', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent size="xl">
          <DialogTitle>Wide</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    expect(screen.getByRole('dialog')).toHaveClass('max-w-4xl');
  });

  it('fixes the window size and lets its body own the scroll', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent size="window">
          <DialogTitle>Settings</DialogTitle>
          <DialogBody scrollable={false}>Window body</DialogBody>
        </DialogContent>
      </Dialog>,
    );
    expect(screen.getByRole('dialog')).toHaveClass(
      'h-[min(760px,88dvh)]',
      'max-w-[min(1120px,calc(100vw-2rem))]',
    );
    expect(
      screen.getByText('Window body').closest('[data-modal-scroll-region]'),
    ).not.toBeNull();
  });

  it('docks a left panel to the viewport edge without a size cap', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent placement="left" size="xl">
          <DialogTitle>Navigation</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const panel = screen.getByRole('dialog');
    expect(panel).toHaveClass('gen-dialog-panel-left', 'left-0', 'h-full');
    expect(panel).not.toHaveClass('max-w-4xl', 'top-1/2');
  });

  it('closes on Escape and returns focus to the trigger', async () => {
    render(
      <Dialog>
        <DialogTrigger>Open menu</DialogTrigger>
        <DialogContent placement="left">
          <DialogTitle>Navigation</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const trigger = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();
  });
});

function Rotate({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} type="button">
        Rotate
      </button>
      <input aria-label="Draft" />
      <Dialog
        onOpenChange={(next) => {
          onOpenChange?.(next);
          setOpen(next);
        }}
        open={open}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rotate key</DialogTitle>
            <DialogDescription>The old key stops working.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Confirm label="Really rotate?" opener="Continue" />
          </DialogBody>
          <DialogFooter>
            <DialogClose>Cancel</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Confirm({ label, opener }: { label: string; opener: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} type="button">
        {opener}
      </button>
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent>
          <DialogTitle>{label}</DialogTitle>
          <DialogClose>No</DialogClose>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** A window modal with a page, next to a dialog mounted at the app's root. */
function App({
  isRootOpen = false,
  isWindowOpen = true,
  onRootChange = () => undefined,
  onRotateChange,
  onWindowChange = () => undefined,
}: {
  isRootOpen?: boolean;
  isWindowOpen?: boolean;
  onRootChange?: (open: boolean) => void;
  onRotateChange?: (open: boolean) => void;
  onWindowChange?: (open: boolean) => void;
}) {
  return (
    <>
      <Dialog onOpenChange={onWindowChange} open={isWindowOpen}>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <DialogWindow backLabel="Back">
            <Rotate onOpenChange={onRotateChange} />
          </DialogWindow>
        </DialogContent>
      </Dialog>
      <DialogWindowBridge>
        <Dialog onOpenChange={onRootChange} open={isRootOpen}>
          <DialogContent>
            <DialogTitle>Delete brand</DialogTitle>
            <p>This cannot be undone.</p>
          </DialogContent>
        </Dialog>
      </DialogWindowBridge>
    </>
  );
}

describe('DialogWindow', () => {
  it('shows a dialog in place of the page, never beside it or as a second modal', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(screen.getByLabelText('Draft'), 'kept');
    await user.click(screen.getByRole('button', { name: 'Rotate' }));

    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const section = screen.getByRole('region', { name: 'Rotate key' });
    const page = screen.getByTestId('dialog-window-page');
    expect(page).not.toContainElement(section);
    expect(page).toHaveAttribute('inert');
    expect(page).toHaveClass('invisible');
    expect(section).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.queryByRole('region', { name: 'Rotate key' })).toBeNull();
    expect(page).not.toHaveAttribute('inert');
    expect(screen.getByLabelText('Draft')).toHaveValue('kept');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Rotate' })).toHaveFocus(),
    );
  });

  it('goes back one dialog at a time, by Back and by Escape, before the window closes', async () => {
    const user = userEvent.setup();
    const onRotateChange = vi.fn();
    const onWindowChange = vi.fn();
    render(
      <App onRotateChange={onRotateChange} onWindowChange={onWindowChange} />,
    );
    await user.click(screen.getByRole('button', { name: 'Rotate' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(
      screen.getByRole('region', { name: 'Really rotate?' }),
    ).toBeVisible();
    expect(screen.getByText('The old key stops working.')).not.toBeVisible();

    await user.keyboard('{Escape}');
    expect(screen.queryByText('Really rotate?')).toBeNull();
    expect(screen.getByRole('region', { name: 'Rotate key' })).toBeVisible();
    expect(onRotateChange).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    expect(screen.queryByText('Rotate key')).toBeNull();
    expect(onRotateChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(onWindowChange).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    expect(onWindowChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('hands focus back to the opener inside the dialog under it', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Rotate' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'No' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Continue' })).toHaveFocus(),
    );
  });

  it('lets a dialog keep itself open on Escape, as in a modal', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onWindowChange = vi.fn();
    render(
      <Dialog onOpenChange={onWindowChange} open>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <DialogWindow backLabel="Back">
            <Dialog onOpenChange={onOpenChange} open>
              <DialogContent
                onEscapeKeyDown={(event) => {
                  if (event.target instanceof HTMLInputElement) {
                    event.preventDefault();
                  }
                }}
              >
                <DialogTitle>Edit caption</DialogTitle>
                <input aria-label="Caption" />
              </DialogContent>
            </Dialog>
          </DialogWindow>
        </DialogContent>
      </Dialog>,
    );

    await user.click(await screen.findByLabelText('Caption'));
    await user.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('heading', { name: 'Edit caption' }));
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(onWindowChange).not.toHaveBeenCalled();
  });

  it('closes from a close control inside the dialog', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Rotate' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('region', { name: 'Rotate key' })).toBeNull();
  });

  it('takes in a dialog from the root of the app, and using it does not close the window', async () => {
    const user = userEvent.setup();
    const onRootChange = vi.fn();
    const onWindowChange = vi.fn();
    render(
      <App
        isRootOpen
        onRootChange={onRootChange}
        onWindowChange={onWindowChange}
      />,
    );

    const section = await screen.findByRole('region', { name: 'Delete brand' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'Settings' })).toContainElement(
      section,
    );

    // Radix listens for outside clicks a tick after it opens.
    await user.hover(screen.getByText('This cannot be undone.'));
    await user.click(screen.getByText('This cannot be undone.'));
    expect(onWindowChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(onRootChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(onWindowChange).not.toHaveBeenCalled();
  });

  it('leaves a root dialog a modal while no window is open', () => {
    const { rerender } = render(<App />);
    rerender(<App isRootOpen isWindowOpen={false} />);

    expect(screen.getByRole('dialog', { name: 'Delete brand' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });
});

function WithActions({ onOpenChange }: { onOpenChange: () => void }) {
  return (
    <Dialog onOpenChange={onOpenChange} open>
      <DialogContent showCloseButton={false}>
        <DialogHeader className="flex-row items-center" data-testid="header">
          <DialogTitle>Task</DialogTitle>
          <DialogHeaderClose />
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}

describe('DialogHeaderClose', () => {
  it('closes a modal from inside the header row', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<WithActions onOpenChange={onOpenChange} />);

    const close = screen.getByRole('button', { name: 'Close' });
    expect(screen.getByTestId('header')).toContainElement(close);
    expect(close).not.toHaveClass('absolute');
    await user.click(close);

    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('leaves closing to Back in a window', () => {
    render(
      <DialogWindow backLabel="Back">
        <WithActions onOpenChange={vi.fn()} />
      </DialogWindow>,
    );

    expect(screen.getByRole('button', { name: 'Back' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });
});
