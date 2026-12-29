import type { IFolder } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import FoldersSidebar from '@/components/folders/sidebar/FoldersSidebar';
import uiMessages from '../../../../messages/en/ui.json';

function renderWithIntl(ui: ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ ui: uiMessages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

vi.mock('@ui/drag-drop/zone-folder/DropZoneFolder', () => ({
  default: ({
    className,
    children,
    folder,
    isSelected,
  }: {
    className?: string;
    children?: ReactNode;
    folder: unknown;
    isSelected: boolean;
  }) => (
    <div
      className={className}
      data-testid={folder ? 'folder-item' : 'all-folder'}
      data-selected={isSelected}
    >
      {children ?? (folder ? (folder as { label: string }).label : 'All')}
    </div>
  ),
}));

describe('FoldersSidebar', () => {
  it('should render without crashing', () => {
    const { container } = renderWithIntl(
      <FoldersSidebar folders={[]} onSelectFolder={vi.fn()} />,
    );
    expect(container.firstChild).toBeInTheDocument();
  });

  it('should render the All folder zone', () => {
    renderWithIntl(<FoldersSidebar folders={[]} onSelectFolder={vi.fn()} />);
    expect(screen.getByTestId('all-folder')).toBeInTheDocument();
  });

  it('should render folder items', () => {
    const folders = [
      { id: '1', label: 'Folder 1' },
      { id: '2', label: 'Folder 2' },
    ] as IFolder[];
    renderWithIntl(
      <FoldersSidebar folders={folders} onSelectFolder={vi.fn()} />,
    );
    expect(screen.getAllByTestId('folder-item')).toHaveLength(2);
  });
});

describe('FoldersSidebar navigation tree', () => {
  const nestedFolders = [
    { id: '1', label: 'Campaigns' },
    { id: '2', label: 'Spring', parentId: '1' },
  ] as IFolder[];

  it('should keep a child folder closed until its parent is expanded', () => {
    renderWithIntl(
      <FoldersSidebar
        folders={nestedFolders}
        onSelectFolder={vi.fn()}
        variant="navigation"
      />,
    );

    expect(screen.getByText('Campaigns')).toBeInTheDocument();
    expect(screen.queryByText('Spring')).not.toBeInTheDocument();
  });

  it('should reveal children when the parent is expanded', () => {
    renderWithIntl(
      <FoldersSidebar
        folders={nestedFolders}
        onSelectFolder={vi.fn()}
        variant="navigation"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Expand Campaigns' }));

    expect(screen.getByText('Spring')).toBeInTheDocument();
  });

  it('should open the branch holding the selected folder', () => {
    renderWithIntl(
      <FoldersSidebar
        folders={nestedFolders}
        onSelectFolder={vi.fn()}
        selectedFolderId="2"
        variant="navigation"
      />,
    );

    expect(screen.getByText('Spring')).toBeInTheDocument();
  });

  it('should not offer a disclosure for a folder without children', () => {
    renderWithIntl(
      <FoldersSidebar
        folders={[{ id: '1', label: 'Campaigns' }] as IFolder[]}
        onSelectFolder={vi.fn()}
        variant="navigation"
      />,
    );

    expect(
      screen.queryByRole('button', { name: /Expand|Collapse/ }),
    ).not.toBeInTheDocument();
  });

  it('uses the canonical navigation row geometry without a root spacer', () => {
    renderWithIntl(
      <FoldersSidebar
        folders={[{ id: '1', label: 'Campaigns' }] as IFolder[]}
        onSelectFolder={vi.fn()}
        variant="navigation"
      />,
    );

    const allAssetsRow = screen.getByTestId('all-folder');
    const folderRow = screen.getByTestId('folder-item');
    const allAssetsContent = screen.getByText('All assets').parentElement;
    const folderContent = screen.getByText('Campaigns').parentElement;

    expect(allAssetsRow).toHaveClass('h-8', '!px-2.5', '!py-1.5');
    expect(folderRow).toHaveClass('h-8', '!px-2.5', '!py-1.5');
    expect(allAssetsContent).toHaveClass('gap-3');
    expect(folderContent).toHaveClass('gap-3');
    expect(allAssetsContent?.firstElementChild).toHaveClass('size-5');
    expect(folderContent?.firstElementChild).toHaveClass('size-5');
  });

  it('highlights the open folder, and no row while the page itself is open', () => {
    const props = {
      folders: [{ id: '1', label: 'Campaigns' }] as IFolder[],
      onSelectFolder: vi.fn(),
      variant: 'navigation' as const,
    };
    const { unmount } = renderWithIntl(
      <FoldersSidebar {...props} selectedFolderId={null} />,
    );
    expect(screen.getByTestId('all-folder')).toHaveAttribute(
      'data-selected',
      'false',
    );

    unmount();
    renderWithIntl(<FoldersSidebar {...props} selectedFolderId="1" />);
    expect(screen.getByTestId('folder-item')).toHaveAttribute(
      'data-selected',
      'true',
    );
    expect(screen.getByTestId('all-folder')).toHaveAttribute(
      'data-selected',
      'false',
    );
  });

  it('renames a folder from its row menu and closes the dialog on success', async () => {
    const user = userEvent.setup();
    const onRenameFolder = vi.fn().mockResolvedValue(undefined);
    const folder = { id: 'folder-1', label: 'PAdel' } as IFolder;

    renderWithIntl(
      <FoldersSidebar
        folders={[folder]}
        onRenameFolder={onRenameFolder}
        onSelectFolder={vi.fn()}
        variant="navigation"
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Actions for All assets' }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Actions for PAdel' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));

    const input = await screen.findByLabelText('Folder name');
    expect(input).toHaveValue('PAdel');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    expect(save).toHaveClass('normal-case');

    await user.clear(input);
    await user.type(input, '  Padel  ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(onRenameFolder).toHaveBeenCalledWith(folder, 'Padel');
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('keeps the rename dialog open when renaming fails', async () => {
    const user = userEvent.setup();
    const onRenameFolder = vi
      .fn()
      .mockRejectedValue(new Error('rename failed'));
    const folder = { id: 'folder-1', label: 'PAdel' } as IFolder;

    renderWithIntl(
      <FoldersSidebar
        folders={[folder]}
        onRenameFolder={onRenameFolder}
        onSelectFolder={vi.fn()}
        variant="navigation"
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Actions for PAdel' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));

    const input = await screen.findByLabelText('Folder name');
    await user.clear(input);
    await user.type(input, 'Padel');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(onRenameFolder).toHaveBeenCalledWith(folder, 'Padel');
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Folder name')).toHaveValue('Padel');
  });
});
