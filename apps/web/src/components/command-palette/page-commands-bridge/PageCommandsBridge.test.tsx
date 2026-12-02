import { CommandPaletteProvider } from '@genfeedai/contexts/features/command-palette.provider';
import { CommandPaletteService } from '@genfeedai/services/core/command-palette.service';
import { render } from '@testing-library/react';
import { usePageCommands } from '@ui/primitives/page-commands.context';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PageCommandsBridge } from '@/components/command-palette/page-commands-bridge/PageCommandsBridge';

const router = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

function Page({ onUpload }: { onUpload: () => void }) {
  usePageCommands([
    { id: 'upload', label: 'Upload', run: onUpload },
    { href: '/acme/main/library/review', id: 'review', label: 'Review' },
  ]);

  return null;
}

function renderPage(onUpload = vi.fn()) {
  return render(
    <CommandPaletteProvider>
      <PageCommandsBridge>
        <Page onUpload={onUpload} />
      </PageCommandsBridge>
    </CommandPaletteProvider>,
  );
}

function labels(): string[] {
  return CommandPaletteService.getAllCommands().map((command) => command.label);
}

describe('PageCommandsBridge', () => {
  beforeEach(() => {
    CommandPaletteService.clearCommands();
    router.push.mockClear();
  });

  it('lists the page commands ahead of the others while the page is mounted', () => {
    CommandPaletteService.registerCommands([
      { action: vi.fn(), category: 'actions', id: 'refresh', label: 'Refresh' },
    ]);
    const { unmount } = renderPage();

    expect(labels()).toEqual(['Upload', 'Review', 'Refresh']);

    unmount();

    expect(labels()).toEqual(['Refresh']);
  });

  it('runs the page handler for an action', async () => {
    const onUpload = vi.fn();
    renderPage(onUpload);

    const upload = CommandPaletteService.getAllCommands().find(
      (command) => command.label === 'Upload',
    );
    await upload?.action();

    expect(onUpload).toHaveBeenCalledTimes(1);
  });

  it('navigates with the router for a link action', async () => {
    renderPage();

    const review = CommandPaletteService.getAllCommands().find(
      (command) => command.label === 'Review',
    );
    await review?.action();

    expect(router.push).toHaveBeenCalledWith('/acme/main/library/review');
  });
});
