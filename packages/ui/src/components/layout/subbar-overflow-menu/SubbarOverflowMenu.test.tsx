import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SubbarOverflowMenu from '@ui/layout/subbar-overflow-menu/SubbarOverflowMenu';
import {
  type PageCommand,
  PageCommandsContext,
} from '@ui/primitives/page-commands.context';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    key === 'moreActions' ? 'More actions' : key,
}));

describe('SubbarOverflowMenu', () => {
  it('renders nothing when the page has no secondary actions', () => {
    const { container } = render(<SubbarOverflowMenu actions={[]} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('lists the secondary actions and runs the one the user picks', async () => {
    const user = userEvent.setup();
    const onDownload = vi.fn();
    render(
      <SubbarOverflowMenu
        actions={[
          { id: 'download', label: 'Download CSV', onSelect: onDownload },
          { id: 'import', label: 'Import', onSelect: vi.fn() },
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(
      await screen.findByRole('menuitem', { name: 'Import' }),
    ).toBeVisible();
    await user.click(screen.getByRole('menuitem', { name: 'Download CSV' }));

    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('puts destructive actions last, below the others', async () => {
    const user = userEvent.setup();
    render(
      <SubbarOverflowMenu
        actions={[
          {
            id: 'delete',
            isDestructive: true,
            label: 'Delete all',
            onSelect: vi.fn(),
          },
          { id: 'export', label: 'Export', onSelect: vi.fn() },
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    const items = await screen.findAllByRole('menuitem');

    expect(items.map((item) => item.textContent)).toEqual([
      'Export',
      'Delete all',
    ]);
  });

  describe('command palette', () => {
    function renderInShell(
      actions: Parameters<typeof SubbarOverflowMenu>[0]['actions'],
    ) {
      const registered: PageCommand[][] = [];
      const unregister = vi.fn();
      const view = render(
        <PageCommandsContext.Provider
          value={{
            register: (commands) => {
              registered.push(commands);
              return unregister;
            },
          }}
        >
          <SubbarOverflowMenu actions={actions} />
        </PageCommandsContext.Provider>,
      );

      return { ...view, registered, unregister };
    }

    it('offers its actions to the palette while it is mounted', () => {
      const onUpload = vi.fn();
      const { registered, unmount, unregister } = renderInShell([
        { id: 'upload', label: 'Upload', onSelect: onUpload },
        { href: '/library/review', id: 'review', label: 'Review' },
      ]);

      expect(registered[0]?.map(({ href, label }) => [label, href])).toEqual([
        ['Upload', undefined],
        ['Review', '/library/review'],
      ]);

      registered[0]?.[0]?.run?.();
      expect(onUpload).toHaveBeenCalledTimes(1);

      unmount();
      expect(unregister).toHaveBeenCalledTimes(1);
    });

    it('keeps disabled and destructive actions out of the palette', () => {
      const { registered } = renderInShell([
        {
          id: 'read',
          isDisabled: true,
          label: 'Mark all read',
          onSelect: vi.fn(),
        },
        {
          id: 'delete',
          isDestructive: true,
          label: 'Delete all',
          onSelect: vi.fn(),
        },
        { id: 'export', label: 'Export', onSelect: vi.fn() },
      ]);

      expect(registered[0]?.map((command) => command.label)).toEqual([
        'Export',
      ]);
    });

    it('takes an action back once it is disabled', () => {
      const { registered, rerender, unregister } = renderInShell([
        { id: 'read', label: 'Mark all read', onSelect: vi.fn() },
      ]);

      rerender(
        <PageCommandsContext.Provider
          value={{
            register: (commands) => {
              registered.push(commands);
              return unregister;
            },
          }}
        >
          <SubbarOverflowMenu
            actions={[
              {
                id: 'read',
                isDisabled: true,
                label: 'Mark all read',
                onSelect: vi.fn(),
              },
            ]}
          />
        </PageCommandsContext.Provider>,
      );

      expect(unregister).toHaveBeenCalled();
      expect(registered).toHaveLength(1);
    });
  });
});
