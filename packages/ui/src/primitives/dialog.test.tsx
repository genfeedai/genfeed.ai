import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  it('docks a right panel to the viewport edge without a size cap', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent placement="right" size="xl">
          <DialogTitle>Inspector</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const panel = screen.getByRole('dialog');
    expect(panel).toHaveClass('gen-dialog-panel-right', 'right-0', 'h-full');
    expect(panel).not.toHaveClass('max-w-4xl', 'top-1/2');
  });

  it.each([
    ['left', 'gen-dialog-panel-left', 'left-0'],
    ['top', 'gen-dialog-panel-top', 'top-0'],
  ] as const)(
    'docks a %s panel to the viewport edge',
    (placement, animationClass, edgeClass) => {
      render(
        <Dialog defaultOpen>
          <DialogContent placement={placement}>
            <DialogTitle>Navigation</DialogTitle>
          </DialogContent>
        </Dialog>,
      );
      const panel = screen.getByRole('dialog');
      expect(panel).toHaveClass(animationClass, edgeClass);
      expect(panel).not.toHaveClass('top-1/2');
    },
  );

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

describe('Dialog in place (DialogInlineProvider)', () => {
  function Rotate({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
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
          <DialogContent>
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

  it('renders a section of the page, named by its title, with no modal', () => {
    render(<Rotate onOpenChange={vi.fn()} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const section = screen.getByRole('region', { name: 'Rotate key' });
    expect(section).toHaveTextContent('The old key stops working.');
    expect(section.parentElement).toContainElement(
      screen.getByText('Page content'),
    );
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('closes through onOpenChange from its close control', () => {
    const onOpenChange = vi.fn();
    render(<Rotate onOpenChange={onOpenChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('region', { name: 'Rotate key' })).toBeNull();
  });
});
