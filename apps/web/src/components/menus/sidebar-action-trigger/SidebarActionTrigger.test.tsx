import { render, screen } from '@testing-library/react';
import { Plus } from 'lucide-react';

import { describe, expect, it, vi } from 'vitest';
import { SIDEBAR_ROW_CLASS } from '@/components/menus/item/sidebar-row.constant';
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
    expect(button).toHaveClass(SIDEBAR_ROW_CLASS);
    expect(button.firstElementChild).toHaveClass('gap-3');
    expect(button.firstElementChild?.firstElementChild).toHaveClass('size-5');
  });
});
