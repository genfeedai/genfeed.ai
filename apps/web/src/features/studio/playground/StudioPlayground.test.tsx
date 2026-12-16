import { act, render, screen } from '@testing-library/react';
import { startTransition, useLayoutEffect, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StudioPlayground from './StudioPlayground';

const shown = vi.hoisted(() => [] as string[]);

vi.mock('./StudioPlaygroundWorkspace', () => ({
  default: function Workspace() {
    useLayoutEffect(() => {
      shown.push('workspace');
    }, []);
    return <div>Workspace</div>;
  },
}));

vi.mock('./components/StudioPlaygroundSkeleton', () => ({
  default: function Placeholder() {
    useLayoutEffect(() => {
      shown.push('placeholder');
    }, []);
    return <div>Placeholder</div>;
  },
}));

/** Opens the playground the way the router does: inside a transition. */
function Navigation() {
  const [isOpen, setIsOpen] = useState(false);

  return isOpen ? (
    <StudioPlayground />
  ) : (
    <button
      type="button"
      onClick={() => startTransition(() => setIsOpen(true))}
    >
      Open
    </button>
  );
}

describe('StudioPlayground', () => {
  beforeEach(() => {
    shown.length = 0;
  });

  it('shows the placeholder before the workspace when a navigation opens it', async () => {
    render(<Navigation />);

    await act(async () => {
      screen.getByRole('button', { name: 'Open' }).click();
    });

    expect(shown).toEqual(['placeholder', 'workspace']);
    expect(screen.getByText('Workspace')).toBeInTheDocument();
    expect(screen.queryByText('Placeholder')).not.toBeInTheDocument();
  });
});
