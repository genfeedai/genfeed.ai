import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import SelectionActionsBar from '@/features/ingredients/components/ingredients/list/selection-actions-bar/SelectionActionsBar';
import type { SelectionActionsBarProps } from '@/props/content/ingredient.props';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

/** The handlers every selection bar needs; each test overrides what it checks. */
const requiredProps = {
  onBulkDelete: vi.fn(),
  onClear: vi.fn(),
} satisfies Partial<SelectionActionsBarProps>;

describe('SelectionActionsBar', () => {
  it('renders the selection count', () => {
    render(<SelectionActionsBar {...requiredProps} count={1} />);

    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('shows campaign publish action when enabled', () => {
    render(
      <SelectionActionsBar
        {...requiredProps}
        count={3}
        canPublishCampaign
        onPublishCampaign={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Publish Carousel' }),
    ).toBeEnabled();
  });

  it('disables campaign publish action until at least two assets are selected', () => {
    render(
      <SelectionActionsBar
        {...requiredProps}
        count={1}
        canPublishCampaign
        onPublishCampaign={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Publish Carousel' }),
    ).toBeDisabled();
  });

  it('triggers campaign publish handler', () => {
    const onPublishCampaign = vi.fn();

    render(
      <SelectionActionsBar
        {...requiredProps}
        count={2}
        canPublishCampaign
        onPublishCampaign={onPublishCampaign}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Publish Carousel' }));

    expect(onPublishCampaign).toHaveBeenCalledTimes(1);
  });

  it('anchors the selection count and Clear control on the left', () => {
    render(<SelectionActionsBar {...requiredProps} count={3} />);

    const buttons = screen.getAllByRole('button');

    expect(screen.getByText('3 selected')).toBeInTheDocument();
    expect(buttons[0]).toHaveAccessibleName('Clear selection');
  });

  it('triggers the clear handler', () => {
    const onClear = vi.fn();

    render(
      <SelectionActionsBar {...requiredProps} count={3} onClear={onClear} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));

    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('groups constructive actions together and keeps Delete last, never between them', () => {
    render(
      <SelectionActionsBar
        {...requiredProps}
        count={3}
        canMerge
        canPublishCampaign
        onDownload={vi.fn()}
        onMerge={vi.fn()}
        onPublishCampaign={vi.fn()}
      />,
    );

    const buttonNames = screen
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') || button.textContent);

    const deleteIndex = buttonNames.findIndex((name) =>
      name?.includes('Delete selection'),
    );

    expect(deleteIndex).toBe(buttonNames.length - 1);
  });

  it('renders the bulk tag control among the constructive actions, before Delete', () => {
    render(
      <SelectionActionsBar
        {...requiredProps}
        count={3}
        onBulkDelete={vi.fn()}
        onClear={vi.fn()}
        onDownload={vi.fn()}
        tagAction={<button type="button">Tag</button>}
      />,
    );

    const names = screen
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') || button.textContent);

    expect(names).toContain('Tag');
    expect(names.indexOf('Tag')).toBeLessThan(
      names.findIndex((name) => name?.includes('Delete selection')),
    );
  });

  it('renders no tag control when none is supplied', () => {
    render(
      <SelectionActionsBar
        {...requiredProps}
        count={3}
        onBulkDelete={vi.fn()}
        onClear={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Tag' }),
    ).not.toBeInTheDocument();
  });

  it('does not render Download when no handler is supplied', () => {
    render(<SelectionActionsBar {...requiredProps} count={3} />);

    expect(
      screen.queryByRole('button', { name: /download/i }),
    ).not.toBeInTheDocument();
  });

  it('renders Download and triggers its handler when supplied', () => {
    const onDownload = vi.fn();

    render(
      <SelectionActionsBar
        {...requiredProps}
        count={3}
        onDownload={onDownload}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /download/i }));

    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('always renders a Delete action for the current selection', () => {
    render(<SelectionActionsBar {...requiredProps} count={3} />);

    expect(
      screen.getByRole('button', { name: 'Delete selection' }),
    ).toBeInTheDocument();
  });

  it('offers Restore in place of Delete for a Trash selection', () => {
    const onBulkRestore = vi.fn();
    render(
      <SelectionActionsBar
        {...requiredProps}
        count={3}
        onBulkRestore={onBulkRestore}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /restore/i }));

    expect(onBulkRestore).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole('button', { name: 'Delete selection' }),
    ).not.toBeInTheDocument();
  });
});
