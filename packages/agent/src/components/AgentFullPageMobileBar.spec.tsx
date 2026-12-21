import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AgentFullPageMobileBar } from './AgentFullPageMobileBar';

const actions = {
  onOpenOutputs: vi.fn(),
  onOpenSetup: vi.fn(),
  onOpenThreads: vi.fn(),
};

describe('AgentFullPageMobileBar', () => {
  it('draws no empty strip when there is nothing to open', () => {
    const { container } = render(
      <AgentFullPageMobileBar
        {...actions}
        hasThreadOutputs={false}
        showSetupPanel={false}
        showThreadSidebar={false}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a button for each panel there is', () => {
    render(
      <AgentFullPageMobileBar
        {...actions}
        hasThreadOutputs
        showSetupPanel={false}
        showThreadSidebar={false}
      />,
    );
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Outputs' })).toBeVisible();
  });
});
