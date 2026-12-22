import { render, screen } from '@testing-library/react';
import { Plus } from 'lucide-react';

import { describe, expect, it, vi } from 'vitest';
import SidebarActionTrigger from './SidebarActionTrigger';

describe('SidebarActionTrigger', () => {
  it('lines up with the page rows below it', () => {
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
    // The box of a page's row, so the icons and names below it line up.
    expect(button).toHaveClass('h-8', 'gap-3', 'px-2.5', 'rounded');
    expect(button.firstElementChild).toHaveClass('size-5');
  });
});
