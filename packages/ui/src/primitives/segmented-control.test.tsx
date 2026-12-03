import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SegmentedControl } from './segmented-control';

const OPTIONS = [
  { label: '24h', value: 'h24' },
  { label: '72h', value: 'h72' },
  { isDisabled: true, label: '7d', value: 'd7' },
] as const;

function Harness({ isDeselectable = false }: { isDeselectable?: boolean }) {
  const [value, setValue] = useState<string | undefined>('h24');
  return isDeselectable ? (
    <SegmentedControl
      ariaLabel="Timeframe"
      isDeselectable
      onValueChange={setValue}
      options={OPTIONS}
      value={value}
    />
  ) : (
    <SegmentedControl
      ariaLabel="Timeframe"
      onValueChange={setValue}
      options={OPTIONS}
      value={value}
    />
  );
}

describe('SegmentedControl', () => {
  it('selects the pressed option and reports it', async () => {
    const onValueChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="Timeframe"
        onValueChange={onValueChange}
        options={OPTIONS}
        value="h24"
      />,
    );

    expect(screen.getByRole('radio', { name: '24h' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '72h' })).not.toBeChecked();

    await userEvent.click(screen.getByRole('radio', { name: '72h' }));
    expect(onValueChange).toHaveBeenCalledWith('h72');
  });

  it('keeps the current option when it is pressed again', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('radio', { name: '24h' }));
    expect(screen.getByRole('radio', { name: '24h' })).toBeChecked();
  });

  it('clears the option when deselecting is allowed', async () => {
    render(<Harness isDeselectable />);
    expect(screen.getByRole('button', { name: '24h' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: '24h' }));
    expect(screen.getByRole('button', { name: '24h' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('does not select a disabled option', () => {
    render(<Harness />);
    expect(screen.getByRole('radio', { name: '7d' })).toBeDisabled();
  });

  it('toggles each option independently in multiple mode', async () => {
    const onValueChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="Platforms"
        onValueChange={onValueChange}
        options={OPTIONS}
        type="multiple"
        value={['h24']}
      />,
    );

    expect(screen.getByRole('button', { name: '24h' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: '72h' }));
    expect(onValueChange).toHaveBeenCalledWith(['h24', 'h72']);
  });

  it('names an icon-only option by its aria label', () => {
    render(
      <SegmentedControl
        ariaLabel="Format"
        onValueChange={vi.fn()}
        options={[{ ariaLabel: 'JSON', icon: <svg />, value: 'json' }]}
        value="json"
      />,
    );
    expect(screen.getByRole('radio', { name: 'JSON' })).toBeChecked();
  });

  it('keeps the selected state on a single option that has a tooltip', () => {
    render(
      <SegmentedControl
        ariaLabel="Timeframe"
        onValueChange={vi.fn()}
        options={[
          { label: '24h', tooltip: 'Last day', value: 'h24' },
          { label: '72h', tooltip: 'Last three days', value: 'h72' },
        ]}
        value="h24"
      />,
    );

    expect(screen.getByRole('radio', { name: '24h' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '72h' })).not.toBeChecked();
  });

  it('keeps the selected state on tooltipped options in multiple mode', () => {
    render(
      <SegmentedControl
        ariaLabel="Platforms"
        onValueChange={vi.fn()}
        options={[
          { label: 'X', tooltip: 'Post to X', value: 'x' },
          { label: 'Bluesky', tooltip: 'Post to Bluesky', value: 'bluesky' },
        ]}
        type="multiple"
        value={['bluesky']}
      />,
    );

    expect(screen.getByRole('button', { name: 'Bluesky' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'X' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });
});

let mockPathname = '/workspace/inbox';
let mockSearch = '';

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useSearchParams: () => ({ toString: () => mockSearch }),
}));

const LINKS = [
  { href: '/workspace/inbox?view=unread', label: 'Unread', value: 'unread' },
  {
    badge: <span>5</span>,
    href: '/workspace/inbox?view=all',
    label: 'All',
    value: 'all',
  },
  {
    href: '/workspace/archive',
    isDisabled: true,
    label: 'Archive',
    value: 'archive',
  },
] as const;

describe('SegmentedControl as links', () => {
  it('marks the given option as the current page', () => {
    render(
      <SegmentedControl
        ariaLabel="Inbox"
        options={LINKS}
        type="link"
        value="all"
      />,
    );

    const nav = screen.getByRole('navigation', { name: 'Inbox' });
    expect(within(nav).getByRole('link', { name: 'All5' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Unread' })).toHaveAttribute(
      'href',
      '/workspace/inbox?view=unread',
    );
    expect(
      within(nav).getByRole('link', { name: 'Unread' }),
    ).not.toHaveAttribute('aria-current');
  });

  it('shows a disabled option as text, not a link', () => {
    render(
      <SegmentedControl
        ariaLabel="Inbox"
        options={LINKS}
        type="link"
        value="all"
      />,
    );

    expect(
      screen.queryByRole('link', { name: 'Archive' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Archive')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('reads the current option from the URL in route mode', () => {
    mockPathname = '/workspace/inbox';
    mockSearch = 'view=unread&taskId=1';
    render(<SegmentedControl ariaLabel="Inbox" options={LINKS} type="route" />);

    expect(screen.getByRole('link', { name: 'Unread' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'All5' })).not.toHaveAttribute(
      'aria-current',
    );
  });
});
