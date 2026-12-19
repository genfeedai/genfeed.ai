import '@testing-library/jest-dom/vitest';
import { WorkflowLifecycle } from '@genfeedai/contracts';
import { useUIStore, useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkflowEditorSectionTopbar } from './WorkflowEditorSectionTopbar';

vi.mock('@genfeedai/contexts/ui/sidebar-navigation-context', () => ({
  useSidebarNavigation: () => ({ hasCanonicalBreadcrumb: true }),
}));

const mocks = vi.hoisted(() => ({ notifyError: vi.fn() }));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.notifyError }),
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

function renderTopbar(
  overrides: Partial<ComponentProps<typeof WorkflowEditorSectionTopbar>> = {},
) {
  const props = {
    isRunning: false,
    isSaving: false,
    lifecycle: WorkflowLifecycle.DRAFT,
    onArchive: vi.fn(),
    onPublish: vi.fn(),
    onRename: vi.fn(),
    onRun: vi.fn(),
    onSchedule: vi.fn(),
    title: 'Launch workflow',
    ...overrides,
  };

  render(<WorkflowEditorSectionTopbar {...props} />);
  return props;
}

describe('WorkflowEditorSectionTopbar', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the name once, in one row, with Run last', () => {
    renderTopbar();

    expect(screen.getAllByText('Launch workflow')).toHaveLength(1);
    expect(
      screen.queryByTestId('section-topbar-leading'),
    ).not.toBeInTheDocument();
    const actionNames = within(screen.getByTestId('section-topbar-actions'))
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(actionNames).toEqual([
      'Workflow actions',
      'Schedule',
      'Publish',
      'Run',
    ]);
  });

  it('offers the file, shortcuts and archive actions in the "..." menu', async () => {
    const user = userEvent.setup();
    const props = renderTopbar();

    await user.click(screen.getByRole('button', { name: 'Workflow actions' }));
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Rename', 'Export', 'Import', 'Keyboard shortcuts', 'Archive']);

    await user.click(screen.getByRole('menuitem', { name: 'Archive' }));
    expect(props.onArchive).toHaveBeenCalledTimes(1);
  });

  it('opens the shortcuts help from the menu', async () => {
    const user = userEvent.setup();
    renderTopbar();

    await user.click(screen.getByRole('button', { name: 'Workflow actions' }));
    await user.click(screen.getByRole('menuitem', { name: /shortcuts/i }));

    expect(useUIStore.getState().activeModal).toBe('shortcutHelp');
  });

  it('tells the user when the imported file is not a workflow', async () => {
    const user = userEvent.setup();
    renderTopbar();
    await user.click(screen.getByRole('button', { name: 'Workflow actions' }));
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(
      function choose(this: HTMLInputElement) {
        Object.defineProperty(this, 'files', {
          value: [new File(['not a workflow'], 'notes.json')],
        });
        this.dispatchEvent(new Event('change'));
      },
    );

    await user.click(screen.getByRole('menuitem', { name: 'Import' }));

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        'This file could not be imported. Choose a workflow file exported from Genfeed.',
      ),
    );
  });

  it('renames the workflow from the menu and saves it', async () => {
    const user = userEvent.setup();
    useWorkflowStore.getState().setWorkflowName('Launch workflow');
    let savedName = '';
    renderTopbar({
      onRename: async () => {
        savedName = useWorkflowStore.getState().workflowName;
      },
    });

    await user.click(screen.getByRole('button', { name: 'Workflow actions' }));
    await user.click(screen.getByRole('menuitem', { name: /rename/i }));
    const input = screen.getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'Evening launch{Enter}');

    await waitFor(() => expect(savedName).toBe('Evening launch'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('supports keyboard activation for Publish and the actions menu', async () => {
    const user = userEvent.setup();
    const props = renderTopbar();
    const publish = screen.getByRole('button', { name: 'Publish' });
    const menu = screen.getByRole('button', { name: 'Workflow actions' });

    publish.focus();
    await user.keyboard('{Enter}');
    expect(props.onPublish).toHaveBeenCalledTimes(1);

    menu.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menuitem', { name: 'Archive' });
    await user.keyboard('{End}{Enter}');
    expect(props.onArchive).toHaveBeenCalledTimes(1);
  });

  it.each([
    [WorkflowLifecycle.PUBLISHED, 'This workflow is already published.'],
    [WorkflowLifecycle.ARCHIVED, 'Archived workflows cannot be published.'],
  ])(
    'keeps Publish visible with an explanation for %s workflows',
    (lifecycle, explanation) => {
      const props = renderTopbar({ lifecycle });
      const publish = screen.getByRole('button', { name: 'Publish' });

      expect(publish).toBeDisabled();
      expect(publish).toHaveAccessibleDescription(explanation);
      fireEvent.click(publish);
      expect(props.onPublish).not.toHaveBeenCalled();
    },
  );

  it('disables Run while a workflow is running and omits unavailable scheduling', () => {
    renderTopbar({
      isRunning: true,
      lifecycle: WorkflowLifecycle.PUBLISHED,
      onSchedule: undefined,
    });

    expect(screen.getByRole('button', { name: 'Running…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: 'Schedule' }),
    ).not.toBeInTheDocument();
  });

  it('disables Run and Publish with an explanation while unsaved and empty', () => {
    const props = renderTopbar({ isUnsavedEmpty: true });

    const run = screen.getByRole('button', { name: 'Run' });
    const publish = screen.getByRole('button', { name: 'Publish' });

    expect(run).toBeDisabled();
    expect(run).toHaveAccessibleDescription(
      'Add at least one node before running.',
    );
    expect(publish).toBeDisabled();
    expect(publish).toHaveAccessibleDescription(
      'Add at least one node before publishing.',
    );

    fireEvent.click(run);
    fireEvent.click(publish);
    expect(props.onRun).not.toHaveBeenCalled();
    expect(props.onPublish).not.toHaveBeenCalled();
  });

  it('leaves Run and Publish enabled when not unsaved-empty', () => {
    renderTopbar({ isUnsavedEmpty: false });

    expect(screen.getByRole('button', { name: 'Run' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'Publish' })).not.toBeDisabled();
  });
});
