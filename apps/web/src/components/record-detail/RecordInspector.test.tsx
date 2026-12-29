import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  RecordInspector,
  RecordInspectorHeader,
  RecordInspectorTabs,
} from './RecordInspector';

vi.mock('next-intl', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next-intl')>()),
  useTranslations: () => (key: string) => key,
}));

function tabs(isActivityOpen: boolean) {
  return (
    <RecordInspectorTabs
      ariaLabel="Run"
      items={[
        { content: 'Facts', id: 'details', isOpen: true, label: 'Details' },
        {
          content: 'Steps',
          id: 'activity',
          isOpen: isActivityOpen,
          label: 'Activity',
        },
      ]}
      testId="run"
    />
  );
}

describe('RecordInspector', () => {
  it('fades the record at both ends of its scroll area', () => {
    render(<RecordInspector testId="record">Facts</RecordInspector>);

    expect(screen.getByTestId('record')).toHaveClass(
      'overflow-y-auto',
      'scroll-fade-y',
    );
  });

  it('shows no menu when every group is empty', () => {
    render(<RecordInspectorHeader menuGroups={[[], []]} title="Run" />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('separates filled groups only and runs the chosen action', async () => {
    const onCancel = vi.fn();
    render(
      <RecordInspectorHeader
        menuGroups={[
          [],
          [{ id: 'cancel', label: 'Cancel', onSelect: onCancel }],
          [{ href: '/workflow', id: 'open', label: 'Open' }],
        ]}
        title="Run"
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'moreActions' }));

    expect(screen.getAllByRole('separator')).toHaveLength(1);
    expect(screen.getByRole('menuitem', { name: 'Open' })).toHaveAttribute(
      'href',
      '/workflow',
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('returns to the first tab when the selected one closes', () => {
    const { rerender } = render(tabs(true));
    fireEvent.click(screen.getByLabelText('Activity'));
    expect(screen.getByText('Steps')).toBeVisible();

    rerender(tabs(false));

    expect(screen.getByText('Facts')).toBeVisible();
  });
});
