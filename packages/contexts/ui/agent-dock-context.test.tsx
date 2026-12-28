import {
  AgentDockProvider,
  useAgentDock,
} from '@genfeedai/contexts/ui/agent-dock-context';
import type { AgentDockContentReference } from '@props/ui/agent-dock.props';
import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const REFERENCE: AgentDockContentReference = {
  contentTitle: 'Spring launch still',
  contentType: 'image',
  id: 'ingredient-1',
  kind: 'ingredient',
};

let latestDock: ReturnType<typeof useAgentDock> = null;

function DockProbe() {
  latestDock = useAgentDock();
  return <p data-testid="dock">{latestDock?.isOpen ? 'open' : 'closed'}</p>;
}

function Host({ isAvailable = true }: { readonly isAvailable?: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <AgentDockProvider
      isAvailable={isAvailable}
      isOpen={isOpen}
      onClose={() => setIsOpen(false)}
      onOpen={() => setIsOpen(true)}
    >
      <DockProbe />
    </AgentDockProvider>
  );
}

function pressShortcut(init: KeyboardEventInit = { metaKey: true }) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'j',
    ...init,
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

describe('AgentDockProvider', () => {
  beforeEach(() => {
    latestDock = null;
  });

  it('opens and closes Chat on ⌘J and Ctrl+J', () => {
    render(<Host />);

    const event = pressShortcut({ metaKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByTestId('dock')).toHaveTextContent(/^open/);

    pressShortcut({ ctrlKey: true });
    expect(screen.getByTestId('dock')).toHaveTextContent(/^closed/);
  });

  it('leaves ⌘J alone where Chat is not offered, and ignores other chords', () => {
    const { rerender } = render(<Host isAvailable={false} />);

    const event = pressShortcut({ metaKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(screen.getByTestId('dock')).toHaveTextContent(/^closed/);

    rerender(<Host />);
    pressShortcut({ metaKey: true, shiftKey: true });
    pressShortcut({});
    expect(screen.getByTestId('dock')).toHaveTextContent(/^closed/);
  });

  it('attaches through the registered shell handler and opens Chat', () => {
    render(<Host />);
    const handler = vi.fn();

    let isAttached = false;
    act(() => {
      isAttached = latestDock?.attachContent(REFERENCE) ?? false;
    });
    expect(isAttached).toBe(false);
    expect(screen.getByTestId('dock')).toHaveTextContent(/^closed/);

    let unregister: () => void = () => undefined;
    act(() => {
      unregister = latestDock?.registerAttachHandler(handler) ?? unregister;
    });
    act(() => {
      isAttached = latestDock?.attachContent(REFERENCE) ?? false;
    });

    expect(isAttached).toBe(true);
    expect(handler).toHaveBeenCalledWith(REFERENCE);
    expect(screen.getByTestId('dock')).toHaveTextContent(/^open/);

    act(() => {
      unregister();
    });
    act(() => {
      isAttached = latestDock?.attachContent(REFERENCE) ?? false;
    });
    expect(isAttached).toBe(false);
  });
});
