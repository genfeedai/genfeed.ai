import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  describe('when the bar is wider than its place', () => {
    const LINKS = ['a', 'b', 'c', 'd', 'e'].map((value) => ({
      href: `/${value}`,
      label: value,
      value,
    }));

    /** A 200px bar at x=0 whose options are 100px wide each. */
    function mockLayout(scrollWidth: number) {
      const isOption = (node: Element) =>
        node.matches('a, [role="radio"], button');
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(
        200,
      );
      vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(
        scrollWidth,
      );
      vi.spyOn(
        HTMLElement.prototype,
        'getBoundingClientRect',
      ).mockImplementation(function rect(this: HTMLElement) {
        if (!isOption(this)) {
          return new DOMRect(0, 0, 200, 32);
        }
        const list = this.parentElement as HTMLElement;
        const index = [...list.children].filter(isOption).indexOf(this);
        return new DOMRect(index * 100 - list.scrollLeft, 0, 100, 32);
      });
    }

    afterEach(() => vi.restoreAllMocks());

    it('opens with the active link in view and part of the next one', () => {
      mockLayout(500);
      render(
        <SegmentedControl
          ariaLabel="Views"
          options={LINKS}
          type="link"
          value="d"
        />,
      );

      // "d" ends at 400px: 200px past the bar, plus 24px of "e".
      expect(screen.getByRole('navigation').scrollLeft).toBe(224);
    });

    it('brings an earlier option back into view when it becomes active', () => {
      mockLayout(500);
      const { rerender } = render(
        <SegmentedControl
          ariaLabel="Views"
          options={LINKS}
          type="link"
          value="d"
        />,
      );
      rerender(
        <SegmentedControl
          ariaLabel="Views"
          options={LINKS}
          type="link"
          value="b"
        />,
      );

      // "b" starts at 100px, with 24px of "a" before it.
      expect(screen.getByRole('navigation').scrollLeft).toBe(76);
    });

    it('stays put when the active option already shows', () => {
      mockLayout(500);
      render(
        <SegmentedControl
          ariaLabel="Views"
          options={LINKS}
          type="link"
          value="b"
        />,
      );

      expect(screen.getByRole('navigation').scrollLeft).toBe(0);
    });

    it('does the same for options that are not links', () => {
      mockLayout(300);
      render(
        <SegmentedControl
          ariaLabel="Timeframe"
          onValueChange={vi.fn()}
          options={[
            { label: '24h', value: 'h24' },
            { label: '72h', value: 'h72' },
            { label: '7d', value: 'd7' },
          ]}
          value="d7"
        />,
      );

      expect(
        screen.getByRole('radio', { name: '7d' }).parentElement?.scrollLeft,
      ).toBe(124);
    });
  });
});
