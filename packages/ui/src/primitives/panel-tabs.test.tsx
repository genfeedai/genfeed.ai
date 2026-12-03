import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PanelTabs } from './panel-tabs';

describe('PanelTabs', () => {
  it('keeps a hidden panel mounted and its footer visible across selection', () => {
    const items = [
      {
        content: <div>Asset preview</div>,
        id: 'context',
        isOpen: true,
        label: 'Context',
      },
      {
        content: <div>Transcript</div>,
        id: 'chat',
        isOpen: true,
        keepMounted: true,
        label: 'Chat',
      },
    ];
    const props = {
      ariaLabel: 'Panels',
      footer: <div>Prompt bar</div>,
      items,
      onTabChange: vi.fn(),
    };
    const view = render(<PanelTabs {...props} activeTab="context" />);
    const transcript = screen.getByText('Transcript');
    expect(transcript).not.toBeVisible();
    expect(screen.getByText('Prompt bar')).toBeVisible();
    view.rerender(<PanelTabs {...props} activeTab="chat" />);
    expect(screen.getByText('Transcript')).toBe(transcript);
    expect(transcript).toBeVisible();
    expect(screen.queryByText('Asset preview')).not.toBeInTheDocument();
  });

  it('switches panels with the keyboard', async () => {
    const onTabChange = vi.fn();
    render(
      <PanelTabs
        activeTab="context"
        ariaLabel="Panels"
        items={[
          { content: 'Preview', id: 'context', isOpen: true, label: 'Context' },
          { content: 'Library', id: 'files', isOpen: true, label: 'Files' },
        ]}
        onTabChange={onTabChange}
      />,
    );

    screen.getByRole('radio', { name: 'Context' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onTabChange).toHaveBeenCalledWith('files');
  });

  it('shows the empty state when no panel is active', () => {
    render(
      <PanelTabs
        activeTab={null}
        ariaLabel="Panels"
        emptyState={<p>Nothing open</p>}
        items={[]}
        onTabChange={vi.fn()}
      />,
    );

    expect(screen.getByText('Nothing open')).toBeVisible();
  });
});
