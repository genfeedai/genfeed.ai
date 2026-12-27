import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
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
  DialogInlineProvider,
  DialogTitle,
  DialogTrigger,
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

function Rotate({
  onOpenChange,
  showCloseButton,
}: {
  onOpenChange: (open: boolean) => void;
  showCloseButton?: boolean;
}) {
  const [open, setOpen] = useState(true);
  return (
    <DialogInlineProvider>
      <p>Page content</p>
      <Dialog
        onOpenChange={(next) => {
          onOpenChange(next);
          setOpen(next);
        }}
        open={open}
      >
        <DialogContent showCloseButton={showCloseButton}>
          <DialogHeader>
            <DialogTitle>Rotate key</DialogTitle>
            <DialogDescription>The old key stops working.</DialogDescription>
          </DialogHeader>
          <DialogBody>Body</DialogBody>
          <DialogFooter>
            <DialogClose>Cancel</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DialogInlineProvider>
  );
}

describe('Dialog in place (DialogInlineProvider)', () => {
  it('renders a section of the page, named by its title, with no modal', () => {
    render(<Rotate onOpenChange={vi.fn()} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const section = screen.getByRole('region', { name: 'Rotate key' });
    expect(section).toHaveTextContent('The old key stops working.');
    expect(section.parentElement).toContainElement(
      screen.getByText('Page content'),
    );
  });

  it('closes once from the default close control, by keyboard too', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<Rotate onOpenChange={onOpenChange} />);

    const close = within(
      screen.getByRole('region', { name: 'Rotate key' }),
    ).getByRole('button', { name: 'Close' });
    close.focus();
    await user.keyboard('{Enter}');

    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('region', { name: 'Rotate key' })).toBeNull();
  });

  it('closes on Escape before the modal around it does', async () => {
    const user = userEvent.setup();
    const onInlineChange = vi.fn();
    const onModalChange = vi.fn();
    render(
      <Dialog onOpenChange={onModalChange} open>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <Rotate onOpenChange={onInlineChange} />
        </DialogContent>
      </Dialog>,
    );

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Rotate key' })).toBeNull();
    expect(onInlineChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(onModalChange).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    expect(onModalChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('leaves the default close control out when the caller opts out', () => {
    render(<Rotate onOpenChange={vi.fn()} showCloseButton={false} />);

    expect(screen.getByRole('region', { name: 'Rotate key' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('keeps an exempted dialog a modal that returns focus when dismissed', async () => {
    const user = userEvent.setup();
    const onPageClose = vi.fn();
    render(
      <DialogInlineProvider>
        <Dialog onOpenChange={onPageClose} open>
          <DialogContent>
            <DialogTitle>Account</DialogTitle>
            <DialogInlineProvider isInline={false}>
              <Dialog>
                <DialogTrigger>Go live</DialogTrigger>
                <DialogContent>
                  <DialogTitle>Facebook Live</DialogTitle>
                </DialogContent>
              </Dialog>
            </DialogInlineProvider>
          </DialogContent>
        </Dialog>
      </DialogInlineProvider>,
    );

    const trigger = screen.getByRole('button', { name: 'Go live' });
    await user.click(trigger);
    const live = await screen.findByRole('dialog', { name: 'Facebook Live' });

    await user.click(within(live).getByRole('button', { name: 'Close' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();
    expect(onPageClose).not.toHaveBeenCalled();
    expect(screen.getByRole('region', { name: 'Account' })).toBeVisible();
  });

  it('closes through onOpenChange from its close control', () => {
    const onOpenChange = vi.fn();
    render(<Rotate onOpenChange={onOpenChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('region', { name: 'Rotate key' })).toBeNull();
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
  it.each([
    ['a modal', false],
    ['a dialog shown in place', true],
  ])('closes %s from inside the header row', async (_name, isInline) => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <DialogInlineProvider isInline={isInline}>
        <WithActions onOpenChange={onOpenChange} />
      </DialogInlineProvider>,
    );

    const close = screen.getByRole('button', { name: 'Close' });
    expect(screen.getByTestId('header')).toContainElement(close);
    expect(close).not.toHaveClass('absolute');
    await user.click(close);

    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
