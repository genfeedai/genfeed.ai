import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ContentPreview } from '~components/chat/ContentPreview';
import { usePlatformStore } from '~store/use-platform-store';

vi.mock('~hooks/use-chat', () => ({
  useChat: () => ({ sendMessage: vi.fn() }),
}));

it('shows the Threads character limit for generated copy', () => {
  usePlatformStore.setState({ currentPlatform: 'threads' });
  render(
    <ContentPreview
      message={{
        id: 'a',
        threadId: 'b',
        createdAt: '',
        role: 'assistant',
        content: 'Draft',
        metadata: { generatedContent: 'x'.repeat(501) },
      }}
    />,
  );
  expect(screen.getByText('501/500')).toBeInTheDocument();
});
