// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { FileText, ImageIcon, User } from 'lucide-react';
import { useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { preloadButtonTooltip } from './button-tooltip';
import { ClosableTabs } from './closable-tabs';

const ITEMS = [
  { icon: <User />, id: 'details', label: 'Maya Rivers' },
  { icon: <ImageIcon />, id: 'assets', label: 'Assets' },
  { icon: <FileText />, id: 'post', label: 'Post' },
];

function Harness({ onAdd = vi.fn() }: { onAdd?: () => void }) {
  const [items, setItems] = useState(ITEMS);
  const [activeId, setActiveId] = useState<string | null>('details');

  return (
    <ClosableTabs
      activeId={activeId}
      addLabel="Open a Tab"
      ariaLabel="Side panel tabs"
      closeLabel={(label) => `Close ${label}`}
      idPrefix="panel"
      items={items}
      onAdd={onAdd}
      onClose={(id) => {
        const rest = items.filter((item) => item.id !== id);
        setItems(rest);
        setActiveId(rest[0]?.id ?? null);
      }}
      onSelect={setActiveId}
    />
  );
}

describe('ClosableTabs', () => {
  beforeAll(preloadButtonTooltip);

  it('shows the label and close button on the active tab only', () => {
    render(<Harness />);

    expect(screen.getByText('Maya Rivers')).toBeVisible();
    expect(screen.queryByText('Assets')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Assets' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(screen.getAllByRole('button', { name: /^Close/ })).toHaveLength(1);

    fireEvent.click(screen.getByRole('tab', { name: 'Assets' }));

    expect(screen.getByText('Assets')).toBeVisible();
    expect(screen.queryByText('Maya Rivers')).toBeNull();
    expect(screen.getByRole('button', { name: 'Close Assets' })).toBeVisible();
  });

  it('names an icon-only tab in a tooltip', async () => {
    render(<Harness />);

    const first = screen.getByRole('tab', { name: 'Maya Rivers' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Assets');
  });

  it('keeps the close button outside the tab list it belongs beside', () => {
    render(<Harness />);

    const tabs = screen.getAllByRole('tab');
    expect(screen.getByRole('tablist')).toHaveAttribute(
      'aria-owns',
      tabs.map((tab) => tab.id).join(' '),
    );
    expect(screen.getByRole('tablist')).toBeEmptyDOMElement();
  });

  it('moves focus with the arrow keys without changing the tab in front', () => {
    render(<Harness />);
    const first = screen.getByRole('tab', { name: 'Maya Rivers' });
    first.focus();

    fireEvent.keyDown(first, { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Post' })).toHaveFocus();
    expect(first).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Post' })).toHaveFocus();
  });

  it('hands focus to the next tab on close, then to the add button', () => {
    render(<Harness />);
    const close = screen.getByRole('button', { name: 'Close Maya Rivers' });
    close.focus();
    fireEvent.click(close);

    const assets = screen.getByRole('tab', { name: 'Assets' });
    expect(assets).toHaveFocus();

    fireEvent.keyDown(assets, { key: 'Delete' });
    const post = screen.getByRole('tab', { name: 'Post' });
    expect(post).toHaveFocus();

    fireEvent.keyDown(post, { key: 'Delete' });
    expect(screen.getByRole('button', { name: 'Open a Tab' })).toHaveFocus();
  });

  it('names what a view tab closes and divides the group from the rest', () => {
    const onClose = vi.fn();
    render(
      <ClosableTabs
        activeId="schedule"
        addLabel="Open a Tab"
        ariaLabel="Side panel tabs"
        closeLabel={(label) => `Close ${label}`}
        idPrefix="panel"
        items={[
          {
            closeName: 'Launch post',
            hasDividerAfter: true,
            icon: <FileText />,
            id: 'schedule',
            label: 'Schedule',
          },
          { icon: <User />, id: 'chat', label: 'Chat' },
        ]}
        onAdd={vi.fn()}
        onClose={onClose}
        onSelect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close Launch post' }));

    expect(onClose).toHaveBeenCalledWith('schedule');
    expect(screen.getAllByTestId('closable-tabs-divider')).toHaveLength(1);
  });
});
