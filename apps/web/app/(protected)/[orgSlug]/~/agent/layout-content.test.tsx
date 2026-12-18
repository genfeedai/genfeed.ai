import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import ChatLayout from './layout-content';

vi.mock('./AgentConversationRouteHost', () => ({
  default: ({ children }: { children: ReactNode }) => (
    <div data-testid="conversation-host">{children}</div>
  ),
}));

describe('organization Agent layout', () => {
  it('opens the conversation without waiting for organization settings', () => {
    render(
      <ChatLayout>
        <span>Thread page</span>
      </ChatLayout>,
    );

    expect(screen.getByTestId('conversation-host')).toContainElement(
      screen.getByText('Thread page'),
    );
  });
});
