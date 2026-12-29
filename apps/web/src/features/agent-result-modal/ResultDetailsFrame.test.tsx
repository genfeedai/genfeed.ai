// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { ContextSidebarHeaderSlot } from '@contexts/ui/context-sidebar-context';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

import { Dialog } from '@ui/primitives/dialog';
import ResultDetailsFrame from './ResultDetailsFrame';

describe('ResultDetailsFrame', () => {
  it("puts a panel's own controls in a toolbar under the header, not in it", () => {
    render(
      <Dialog open>
        <ResultDetailsFrame onClose={vi.fn()} page={null} title="Result">
          <ContextSidebarHeaderSlot>
            <button type="button">Panel action</button>
          </ContextSidebarHeaderSlot>
        </ResultDetailsFrame>
      </Dialog>,
    );

    const close = screen.getByRole('button', { name: 'Close' });
    const header = close.parentElement;
    const toolbar = screen.getByTestId('agent-result-modal-toolbar');

    expect(header?.querySelectorAll('button')).toHaveLength(1);
    expect(header).not.toContainElement(toolbar);
    expect(header?.nextElementSibling).toBe(toolbar);
  });
});
