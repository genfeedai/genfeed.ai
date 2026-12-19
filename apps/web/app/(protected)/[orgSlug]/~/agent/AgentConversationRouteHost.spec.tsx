import { render } from '@testing-library/react';
import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentConversationRouteHost from './AgentConversationRouteHost';

const pathnameState = { current: '/test-org/~/agent' as string | null };
const mountSpy = vi.fn();
const unmountSpy = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => pathnameState.current,
}));

vi.mock('./AgentConversationWorkspace', () => ({
  AgentConversationWorkspace: ({
    kind,
    threadId,
  }: {
    kind: string;
    threadId?: string;
  }) => {
    useEffect(() => {
      mountSpy();
      return () => {
        unmountSpy();
      };
    }, []);
    return (
      <div data-testid="conversation">
        {kind}:{threadId ?? 'none'}
      </div>
    );
  },
}));

const tree = (
  <AgentConversationRouteHost>
    <div data-testid="route-page" />
  </AgentConversationRouteHost>
);

function renderHost(pathname: string | null) {
  pathnameState.current = pathname;
  return render(tree);
}

describe('AgentConversationRouteHost', () => {
  beforeEach(() => {
    mountSpy.mockClear();
    unmountSpy.mockClear();
  });

  it.each([
    ['/test-org/~/agent', 'assistant:none'],
    ['/test-org/moonrise/agent', 'assistant:none'],
    ['/test-org/~/agent/new', 'thread:none'],
    ['/test-org/~/agent/thread-1', 'thread:thread-1'],
    ['/test-org/~/agent/undefined', 'thread:none'],
    // The first App Router paint has no pathname yet.
    [null, 'thread:none'],
  ])('shows the conversation %s names', (pathname, expected) => {
    const { getByTestId } = renderHost(pathname);

    expect(getByTestId('conversation')).toHaveTextContent(expected);
    expect(getByTestId('route-page')).toBeInTheDocument();
  });

  it('keeps one mounted workspace while the picked conversation changes', () => {
    const { getByTestId, rerender } = renderHost('/test-org/~/agent');

    for (const [pathname, expected] of [
      ['/test-org/~/agent/thread-1', 'thread:thread-1'],
      ['/test-org/~/agent/thread-2', 'thread:thread-2'],
      ['/test-org/~/agent/new', 'thread:none'],
    ]) {
      pathnameState.current = pathname;
      // A new element, so the host renders again with the new pathname.
      rerender(
        <AgentConversationRouteHost>
          <div data-testid="route-page" />
        </AgentConversationRouteHost>,
      );
      expect(getByTestId('conversation')).toHaveTextContent(expected);
    }

    expect(mountSpy).toHaveBeenCalledTimes(1);
    expect(unmountSpy).not.toHaveBeenCalled();
  });

  it('puts the conversation ahead of the route page, in a full-height frame', () => {
    const { getByTestId } = renderHost('/test-org/~/agent/thread-9');
    const conversation = getByTestId('conversation');

    expect(
      conversation.compareDocumentPosition(getByTestId('route-page')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(conversation.parentElement).toHaveClass(
      'h-full',
      'min-h-0',
      'overflow-hidden',
    );
  });

  it.each(['/test-org/~/agent/journey', '/test-org/~/agent/thread-1/full'])(
    'renders only the route page on %s',
    (pathname) => {
      const { getByTestId, queryByTestId } = renderHost(pathname);

      expect(queryByTestId('conversation')).toBeNull();
      expect(getByTestId('route-page')).toBeInTheDocument();
    },
  );
});
