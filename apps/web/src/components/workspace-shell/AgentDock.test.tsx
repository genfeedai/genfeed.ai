import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { type ReactNode, useEffect, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import AgentDock, { AgentDockBodyOutlet, useAgentDockBody } from './AgentDock';

type HostProps = {
  readonly children?: ReactNode;
  /** The panel column on wide screens, the drawer on phones. */
  readonly host?: 'column' | 'drawer';
  readonly isOpen?: boolean;
  readonly onClose?: () => void;
  readonly scopeControls?: ReactNode;
};

/** The side panel, reduced to the place it gives the conversation. */
function Host({
  children = <StatefulConversation />,
  host = 'column',
  isOpen = true,
  onClose = () => undefined,
  scopeControls,
}: HostProps) {
  const body = useAgentDockBody();
  return (
    <>
      {body ? (
        <section aria-label={host} hidden={!isOpen} key={host}>
          <AgentDockBodyOutlet body={body} />
        </section>
      ) : null}
      <AgentDock
        body={body}
        isOpen={isOpen}
        onClose={onClose}
        scopeControls={scopeControls}
      >
        {children}
      </AgentDock>
    </>
  );
}

const COMPOSER = (
  <div contentEditable suppressContentEditableWarning>
    composer
  </div>
);

const lifecycle = { mounts: 0, unmounts: 0 };

// Stands in for the conversation: counts mounts and keeps local state, like an
// upload or a streaming run would.
function StatefulConversation() {
  const [draft, setDraft] = useState('');

  useEffect(() => {
    lifecycle.mounts += 1;
    return () => {
      lifecycle.unmounts += 1;
    };
  }, []);

  return (
    <button type="button" onClick={() => setDraft('half-written')}>
      Draft: {draft || 'empty'}
    </button>
  );
}

describe('AgentDock', () => {
  it('shows the conversation scope controls above the transcript', () => {
    render(
      <Host scopeControls={<span>Acme · Moonrise</span>}>
        <p>Conversation transcript</p>
      </Host>,
    );

    const scope = screen.getByTestId('agent-dock-scope');
    expect(scope).toHaveTextContent('Acme · Moonrise');
    expect(
      scope.compareDocumentPosition(
        screen.getByText('Conversation transcript'),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('closes on Escape inside the conversation and returns focus', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const onClose = vi.fn();
    const view = render(<Host onClose={onClose}>{COMPOSER}</Host>);

    const composer = screen.getByText('composer');
    composer.focus();
    fireEvent.keyDown(composer, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    // The side panel applies the close; focus follows it back out.
    view.rerender(
      <Host isOpen={false} onClose={onClose}>
        {COMPOSER}
      </Host>,
    );
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('moves focus into the composer when it opens', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] });
    try {
      render(<Host>{COMPOSER}</Host>);
      act(() => {
        vi.advanceTimersToNextFrame();
      });

      expect(document.activeElement).toBe(screen.getByText('composer'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('releases the field it was opened from while the composer is still loading', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] });
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    try {
      const view = render(<Host />);
      act(() => {
        vi.advanceTimersToNextFrame();
      });

      // The composer focuses itself on mount only when no field holds focus.
      expect(document.activeElement).toBe(document.body);

      view.rerender(<Host isOpen={false} />);
      expect(document.activeElement).toBe(field);
    } finally {
      field.remove();
      vi.useRealTimers();
    }
  });

  it('leaves focus in a field entered after opening while the composer is still loading', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] });
    const opener = document.createElement('input');
    const nextField = document.createElement('input');
    document.body.append(opener, nextField);
    opener.focus();
    try {
      render(<Host />);
      nextField.focus();
      act(() => {
        vi.advanceTimersToNextFrame();
      });

      expect(document.activeElement).toBe(nextField);
    } finally {
      opener.remove();
      nextField.remove();
      vi.useRealTimers();
    }
  });

  it('keeps the conversation mounted across a close and the breakpoint', () => {
    lifecycle.mounts = 0;
    lifecycle.unmounts = 0;
    const view = render(<Host host="drawer" />);

    fireEvent.click(screen.getByRole('button', { name: 'Draft: empty' }));
    // Close the drawer, then cross into the desktop layout and open there.
    view.rerender(<Host host="drawer" isOpen={false} />);
    view.rerender(<Host host="column" />);

    expect(lifecycle).toEqual({ mounts: 1, unmounts: 0 });
    expect(
      within(screen.getByRole('region', { name: 'column' })).getByRole(
        'button',
        { name: 'Draft: half-written' },
      ),
    ).toBeVisible();
  });

  it('returns focus when something outside the conversation closes it', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const view = render(<Host />);

    screen.getByRole('button', { name: 'Draft: empty' }).focus();
    view.rerender(<Host isOpen={false} />);

    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('keeps focus in the conversation when it moves across the breakpoint', () => {
    const view = render(<Host />);

    screen.getByRole('button', { name: 'Draft: empty' }).focus();
    view.rerender(<Host host="drawer" />);

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Draft: empty' }),
    );
  });
});
