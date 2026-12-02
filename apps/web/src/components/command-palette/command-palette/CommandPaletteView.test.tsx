import type { ICommand } from '@genfeedai/contracts/interfaces/ui/command-palette.interface';
import { render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CommandPaletteView } from '@/components/command-palette/command-palette/CommandPaletteView';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/modals/modal/Modal', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock(
  '@/components/command-palette/command-palette-item/CommandPaletteItem',
  () => ({
    CommandPaletteItem: ({ command }: { command: ICommand }) => (
      <div data-testid="command-item">{command.label}</div>
    ),
  }),
);

const commands: ICommand[] = [
  {
    action: () => undefined,
    category: 'navigation',
    description: 'Navigate to dashboard',
    id: 'cmd-1',
    label: 'Open Dashboard',
  },
  {
    action: () => undefined,
    category: 'content',
    description: 'Start a new post',
    id: 'cmd-2',
    label: 'Create Post',
  },
];

describe('CommandPaletteView', () => {
  it('renders commands and footer count', () => {
    render(
      <CommandPaletteView
        id="palette"
        commands={commands}
        totalCount={2}
        selectedIndex={0}
        query=""
        maxResults={5}
        placeholder="Search commands"
        noResultsMessage="Nothing"
        inputRef={createRef<HTMLInputElement>()}
        onClose={() => undefined}
        onQueryChange={() => undefined}
        onSelectCommand={() => undefined}
      />,
    );

    expect(screen.getByPlaceholderText('Search commands')).toBeInTheDocument();
    expect(screen.getByText('Open Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Create Post')).toBeInTheDocument();
    expect(screen.getByText('Commands')).toBeInTheDocument();
    expect(screen.getByText('2 of 2 commands')).toBeInTheDocument();
  });

  it('renders empty state when no commands are available', () => {
    render(
      <CommandPaletteView
        id="palette"
        commands={[]}
        totalCount={0}
        selectedIndex={0}
        query="query"
        noResultsMessage="No matches"
        inputRef={createRef<HTMLInputElement>()}
        onClose={() => undefined}
        onQueryChange={() => undefined}
        onSelectCommand={() => undefined}
      />,
    );

    expect(screen.getByText('No matches')).toBeInTheDocument();
  });

  describe('page commands', () => {
    const pageCommand: ICommand = {
      action: () => undefined,
      category: 'page',
      id: 'page-upload',
      label: 'Upload',
    };

    function renderView(list: ICommand[], query = '') {
      return render(
        <CommandPaletteView
          id="palette"
          commands={list}
          totalCount={list.length}
          selectedIndex={0}
          query={query}
          inputRef={createRef<HTMLInputElement>()}
          onClose={() => undefined}
          onQueryChange={() => undefined}
          onSelectCommand={() => undefined}
        />,
      );
    }

    it('puts the page commands under their own heading, above the rest', () => {
      renderView([pageCommand, ...commands]);

      const text = document.body.textContent ?? '';

      expect(screen.getByText('On this page')).toBeInTheDocument();
      expect(text.indexOf('On this page')).toBeLessThan(text.indexOf('Upload'));
      expect(text.indexOf('Upload')).toBeLessThan(text.indexOf('Commands'));
      expect(text.indexOf('Commands')).toBeLessThan(
        text.indexOf('Open Dashboard'),
      );
    });

    it('keeps both headings while a query filters the list', () => {
      renderView([pageCommand, commands[0]], 'o');

      expect(screen.getByText('On this page')).toBeInTheDocument();
      expect(screen.getByText('Commands')).toBeInTheDocument();
    });

    it('shows no page heading when the page offers nothing', () => {
      renderView(commands);

      expect(screen.queryByText('On this page')).not.toBeInTheDocument();
    });

    it('lists page commands even when they fill the whole list', () => {
      renderView([pageCommand]);

      expect(screen.getByText('On this page')).toBeInTheDocument();
      expect(screen.queryByText('Commands')).not.toBeInTheDocument();
    });
  });
});
