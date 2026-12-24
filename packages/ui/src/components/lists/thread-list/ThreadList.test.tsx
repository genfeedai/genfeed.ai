import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatThreadTime } from './group-by-recency';
import {
  ThreadListRecencySections,
  ThreadListRow,
  ThreadListSection,
  ThreadListSubtitle,
} from './ThreadList';

// The real merge decides which opacity a row rests at.
vi.unmock('@genfeedai/helpers/formatting/cn/cn.util');

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('ThreadListSection', () => {
  it('shows its title and count and folds its rows away on click', async () => {
    const user = userEvent.setup();
    render(
      <ThreadListSection itemCount={2} title="Today">
        <li>First thread</li>
        <li>Second thread</li>
      </ThreadListSection>,
    );

    const toggle = screen.getByRole('button', { name: /Today/ });
    expect(toggle).toHaveTextContent('· 2');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('First thread')).toBeVisible();

    await user.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('First thread')).not.toBeVisible();
  });

  it('starts folded when asked and renders nothing with no rows', () => {
    const { container, rerender } = render(
      <ThreadListSection isDefaultCollapsed itemCount={1} title="Resolved">
        <li>Old thread</li>
      </ThreadListSection>,
    );

    expect(screen.getByRole('button', { name: /Resolved/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(
      screen.getByText('Old thread', { selector: 'li' }),
    ).not.toBeVisible();

    rerender(
      <ThreadListSection itemCount={0} title="Resolved">
        {null}
      </ThreadListSection>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('ThreadListRow', () => {
  it('links the whole row, with title, subtitle, date and a named status', () => {
    render(
      <ul>
        <ThreadListRow
          href="/acme/turbo/p1"
          status="attention"
          statusLabel="Needs you"
          subtitle={<ThreadListSubtitle parts={['Ideas', '3 items']} />}
          time="Oct 21"
          title="Spring launch"
        />
      </ul>,
    );

    const link = screen.getByRole('link', { name: /Spring launch/ });
    expect(link).toHaveAttribute('href', '/acme/turbo/p1');
    expect(within(link).getByText('Ideas')).toBeVisible();
    expect(within(link).getByText('3 items')).toBeVisible();
    expect(within(link).getByText('Oct 21')).toBeVisible();
    expect(within(link).getByRole('img', { name: 'Needs you' })).toBeVisible();
  });

  it('gives the status and the subtitle a line each beside a large picture', () => {
    render(
      <ul>
        <ThreadListRow
          href="/acme/turbo/p1"
          leading={<span>Picture</span>}
          pictureSize="lg"
          status="attention"
          statusLabel="Needs you"
          subtitle="Which hook opens the reel?"
          time="Oct 21"
          title="Spring launch"
        />
      </ul>,
    );

    const link = screen.getByRole('link', { name: /Spring launch/ });
    expect(link).not.toHaveTextContent('·');
    // The date shares the title's line, so the other lines get the full width.
    expect(screen.getByText('Oct 21').parentElement).toBe(
      screen.getByText('Spring launch').parentElement,
    );
    expect(screen.getByText('Needs you')).toBeVisible();
    expect(screen.getByText('Which hook opens the reel?')).toBeVisible();
  });

  it('keeps the actions menu beside the link and runs an action without opening the thread', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ul>
        <ThreadListRow
          actions={[{ id: 'delete', label: 'Delete', onSelect }]}
          actionsLabel="Actions for Spring launch"
          href="/acme/turbo/p1"
          title="Spring launch"
        />
      </ul>,
    );

    const trigger = screen.getByRole('button', {
      name: 'Actions for Spring launch',
    });
    expect(screen.getByRole('link')).not.toContainElement(trigger);

    await user.click(trigger);
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));

    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('reaches the actions menu by keyboard after the link', async () => {
    const user = userEvent.setup();
    render(
      <ul>
        <ThreadListRow
          actions={[{ id: 'delete', label: 'Delete', onSelect: vi.fn() }]}
          actionsLabel="Actions for Spring launch"
          href="/acme/turbo/p1"
          time="2h"
          title="Spring launch"
        />
      </ul>,
    );

    await user.tab();
    expect(screen.getByRole('link')).toHaveFocus();

    await user.tab();
    expect(
      screen.getByRole('button', { name: 'Actions for Spring launch' }),
    ).toHaveFocus();
  });

  it('gives the title the width of the menu where the menu covers the time', () => {
    const row = (time?: string) => (
      <ul>
        <ThreadListRow
          actions={[{ id: 'delete', label: 'Delete', onSelect: vi.fn() }]}
          actionsLabel="Actions for Spring launch"
          href="/acme/turbo/p1"
          time={time}
          title="Spring launch"
        />
      </ul>
    );
    const { rerender } = render(row('2h'));

    // Touch has no hover, so the menu keeps its own space there.
    expect(screen.getByRole('link')).toHaveClass(
      'pr-10',
      '[@media(hover:hover)]:pr-2',
    );

    // Without a time there is nothing to cover: the title must not run under it.
    rerender(row());
    expect(screen.getByRole('link')).not.toHaveClass(
      '[@media(hover:hover)]:pr-2',
    );
  });

  it('names the status under the title when the row has a picture', () => {
    render(
      <ul>
        <ThreadListRow
          href="/acme/clipper/p1"
          leading={<img alt="Source video" src="/thumb.jpg" />}
          status="done"
          statusLabel="Completed"
          subtitle="12 clips"
          title="Launch clips"
        />
      </ul>,
    );

    const link = screen.getByRole('link', { name: /Launch clips/ });
    expect(within(link).getByText('Completed')).toBeVisible();
    expect(link).toHaveTextContent('Launch clipsCompleted · 12 clips');
    // The picture is the only image left: the status is written, not drawn twice.
    expect(within(link).getAllByRole('img')).toEqual([
      within(link).getByRole('img', { name: 'Source video' }),
    ]);
  });

  it.each([
    { line: 'Parked last week', subtitle: 'Parked last week' },
    { line: 'Idle', subtitle: undefined },
  ])(
    'names an idle status only when there is nothing else to say ($line)',
    ({ line, subtitle }) => {
      render(
        <ul>
          <ThreadListRow
            href="/acme/~/agent/t1"
            leading={<img alt="" src="/thumb.jpg" />}
            status="idle"
            statusLabel="Idle"
            subtitle={subtitle}
            title="Old idea"
          />
        </ul>,
      );

      expect(screen.getByRole('link').textContent).toBe(`Old idea${line}`);
    },
  );

  it('keeps the time and the picture on touch, where nothing hovers', () => {
    render(
      <ul>
        <ThreadListRow
          actions={[{ id: 'pin', label: 'Pin', onSelect: vi.fn() }]}
          actionsLabel="Actions"
          href="/acme/~/agent/t1"
          leading={<img alt="Cover" src="/thumb.jpg" />}
          selection={{
            isSelected: false,
            isSelecting: false,
            label: 'Select Weekly recap',
            onToggle: vi.fn(),
          }}
          status="done"
          statusLabel="Done"
          time="2h"
          title="Weekly recap"
        />
      </ul>,
    );

    const time = screen.getByText('2h');
    const picture = screen.getByRole('img', { name: 'Cover' }).parentElement;
    for (const resting of [time, picture]) {
      expect(resting).toHaveClass('opacity-100');
      expect(resting).not.toHaveClass('opacity-0');
      expect(resting).not.toHaveClass('[@media(hover:none)]:hidden');
      expect(resting).toHaveClass(
        '[@media(hover:hover)]:group-hover:opacity-0',
      );
    }
    expect(
      screen.getByRole('checkbox', { name: 'Select Weekly recap' }),
    ).toHaveClass('[@media(hover:none)]:hidden');
  });

  it('puts the checkbox in the place of the picture while selecting', () => {
    render(
      <ul>
        <ThreadListRow
          href="/acme/~/agent/t1"
          leading={<img alt="Cover" src="/thumb.jpg" />}
          selection={{
            isSelected: false,
            isSelecting: true,
            label: 'Select Weekly recap',
            onToggle: vi.fn(),
          }}
          title="Weekly recap"
        />
      </ul>,
    );

    expect(
      screen.getByRole('img', { name: 'Cover' }).parentElement,
    ).toHaveClass('opacity-0');
    const checkbox = screen.getByRole('checkbox', {
      name: 'Select Weekly recap',
    });
    expect(checkbox).toHaveClass('opacity-100');
    expect(checkbox).not.toHaveClass('[@media(hover:none)]:hidden');
  });

  it('opens in place on a plain click and keeps the link for a new tab', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ul>
        <ThreadListRow
          href="/acme/~/agent/t1"
          onSelect={onSelect}
          status="running"
          statusLabel="Running"
          title="Weekly recap"
        />
      </ul>,
    );

    const link = screen.getByRole('link', { name: /Weekly recap/ });
    expect(link).toHaveAttribute('href', '/acme/~/agent/t1');
    expect(within(link).getByRole('img', { name: 'Running' })).toBeVisible();

    await user.click(link);

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).not.toBe('/acme/~/agent/t1');
  });

  it('has no menu when there are no actions', () => {
    render(
      <ul>
        <ThreadListRow href="/a" title="Plain thread" />
      </ul>,
    );

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('marks only the open thread as the current page', () => {
    render(
      <ul>
        <ThreadListRow href="/a" isCurrent title="Open thread" />
        <ThreadListRow href="/b" title="Other thread" />
      </ul>,
    );

    expect(screen.getByRole('link', { name: 'Open thread' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(
      screen.getByRole('link', { name: 'Other thread' }),
    ).not.toHaveAttribute('aria-current');
  });
});

describe('ThreadListRow without a link', () => {
  it('opens in place from the pointer, Enter and Space', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ul>
        <ThreadListRow
          ariaLabel="Open conversation with maya"
          isCurrent
          onSelect={onSelect}
          title="maya"
        />
      </ul>,
    );

    expect(screen.queryByRole('link')).toBeNull();
    const row = screen.getByRole('button', {
      name: 'Open conversation with maya',
    });
    expect(row).toHaveAttribute('aria-pressed', 'true');

    await user.click(row);
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onSelect).toHaveBeenCalledTimes(3);
  });

  it('does not open or take focus while disabled', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ul>
        <ThreadListRow isDisabled onSelect={onSelect} title="maya" />
      </ul>,
    );

    const row = screen.getByRole('button', { name: /maya/ });
    expect(row).toBeDisabled();
    await user.click(row);
    await user.tab();
    expect(row).not.toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('shows the marker, the badge and the facts beside a large picture', () => {
    render(
      <ul>
        <ThreadListRow
          badge={<span>3</span>}
          leading={<span>Picture</span>}
          marker={<span>Dot</span>}
          meta={<span>Comment</span>}
          onSelect={vi.fn()}
          pictureSize="lg"
          status={null}
          subtitle="Do you ship to Canada?"
          title="maya"
        />
      </ul>,
    );

    expect(screen.getByRole('button')).toHaveTextContent(
      'PictureDotmayaDo you ship to Canada?3Comment',
    );
  });
});

describe('ThreadListRow intent', () => {
  it.each([
    { kind: 'link', target: { href: '/t/1' } },
    { kind: 'button', target: { onSelect: () => undefined } },
  ])(
    'tells the page when hover or focus reaches and leaves a $kind',
    async ({ target }) => {
      const user = userEvent.setup();
      const intents: boolean[] = [];
      render(
        <ul>
          <ThreadListRow
            {...target}
            onIntentChange={(hasIntent) => intents.push(hasIntent)}
            title="Plan"
          />
        </ul>,
      );
      const row = screen.getByText('Plan');

      await user.hover(row);
      await user.unhover(row);
      expect(intents).toEqual([true, false]);

      await user.tab();
      await user.tab();
      expect(intents).toEqual([true, false, true, false]);
    },
  );
});

describe('ThreadListSubtitle', () => {
  it('joins only the parts that render, with no stray separators', () => {
    const { container } = render(
      <p>
        <ThreadListSubtitle parts={[false, 'Ideas', null, '', '3 items']} />
      </p>,
    );

    expect(container.textContent).toBe('Ideas · 3 items');
  });
});

describe('ThreadListRecencySections', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('regroups and relabels rows at local midnight without a remount', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 23, 58));
    const updatedAt = new Date(2026, 10, 5, 9, 30);
    render(
      <ThreadListRecencySections
        getDate={() => updatedAt}
        getKey={(item: { id: string }) => item.id}
        items={[{ id: 'p1' }]}
        renderRow={(item, now) => (
          <li>
            {item.id} {formatThreadTime(updatedAt, 'en-GB', now)}
          </li>
        )}
      />,
    );

    expect(screen.getByRole('button', { name: /Today/ })).toBeVisible();
    expect(screen.getByText('p1 09:30')).toBeVisible();

    act(() => {
      vi.advanceTimersByTime(3 * 60 * 1000);
    });

    expect(screen.queryByRole('button', { name: /Today/ })).toBeNull();
    expect(
      screen.getByRole('button', { name: /Previous 7 days/ }),
    ).toBeVisible();
    expect(screen.getByText('p1 5 Nov')).toBeVisible();
  });
});

describe('ThreadListRow selection', () => {
  it('has no checkbox unless the page makes the row selectable', () => {
    render(
      <ul>
        <ThreadListRow href="/t/1" title="Plain" />
      </ul>,
    );

    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('reports a Shift-click as a range pick and shows the row as selected', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <ul>
        <ThreadListRow
          href="/t/1"
          selection={{
            isSelected: false,
            isSelecting: false,
            label: 'Select Plan',
            onToggle,
          }}
          title="Plan"
        />
      </ul>,
    );

    const checkbox = screen.getByRole('checkbox', { name: 'Select Plan' });
    expect(checkbox).toHaveAttribute('aria-checked', 'false');

    await user.click(checkbox);
    expect(onToggle).toHaveBeenLastCalledWith({ isRange: false });

    await user.keyboard('{Shift>}');
    await user.click(checkbox);
    await user.keyboard('{/Shift}');
    expect(onToggle).toHaveBeenLastCalledWith({ isRange: true });

    rerender(
      <ul>
        <ThreadListRow
          href="/t/1"
          selection={{
            isSelected: true,
            isSelecting: true,
            label: 'Select Plan',
            onToggle,
          }}
          title="Plan"
        />
      </ul>,
    );
    expect(
      screen.getByRole('checkbox', { name: 'Select Plan' }),
    ).toHaveAttribute('aria-checked', 'true');
  });
});

describe('ThreadListSection trailing count', () => {
  it('puts the count after the name, with no separator', () => {
    render(
      <ThreadListSection hasTrailingCount itemCount={3} title="Resolved">
        <li>First thread</li>
      </ThreadListSection>,
    );

    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(
      /^Resolved3$/,
    );
  });
});

describe('ThreadListSection select-all', () => {
  it('shows a select-all that is partly ticked while some rows are picked', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    render(
      <ThreadListSection
        itemCount={2}
        selection={{
          isAllSelected: false,
          isSomeSelected: true,
          label: 'Select all in Today',
          onToggle,
        }}
        title="Today"
      >
        <li>First thread</li>
      </ThreadListSection>,
    );

    const checkbox = screen.getByRole('checkbox', {
      name: 'Select all in Today',
    });
    expect(checkbox).toHaveAttribute('aria-checked', 'mixed');

    await user.click(checkbox);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
