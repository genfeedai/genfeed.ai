import { render, screen } from '@testing-library/react';
import { Plus } from 'lucide-react';

import { describe, expect, it, vi } from 'vitest';
import SidebarActionTrigger from './SidebarActionTrigger';

describe('SidebarActionTrigger', () => {
  it('renders a compact row with its icon and label', () => {
    render(
      <SidebarActionTrigger
        icon={<Plus className="size-4" />}
        label="New Task"
        onClick={vi.fn()}
      />,
    );

    const button = screen.getByRole('button', { name: 'New Task' });

    expect(button).toBeInTheDocument();
    expect(screen.getByText('New Task')).toHaveClass('min-w-0', 'flex-1');
    expect(button).toHaveClass(
      'h-control-sm',
      'gap-2',
      'px-2.5',
      'py-1',
      'rounded',
      'hover:bg-foreground/5',
      'focus-visible:bg-accent',
    );
    expect(button.firstElementChild).toHaveClass('size-4');
    expect(button.firstElementChild).not.toHaveClass('size-5');
  });
});
