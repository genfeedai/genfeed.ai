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

it('counts an X draft past 280 as information, with no limit', () => {
  usePlatformStore.setState({ currentPlatform: 'twitter' });
  render(
    <ContentPreview
      message={{
        id: 'x',
        threadId: 'b',
        createdAt: '',
        role: 'assistant',
        content: 'x'.repeat(281),
      }}
    />,
  );
  expect(screen.getByText('281 characters')).toBeInTheDocument();
  expect(screen.queryByText('281/280')).toBeNull();
});
