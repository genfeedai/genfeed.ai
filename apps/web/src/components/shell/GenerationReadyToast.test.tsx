import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  custom: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock('@ui/primitives/toaster', () => ({
  toast: { custom: mock.custom, dismiss: mock.dismiss },
}));
vi.mock('next/image', () => ({
  default: ({ src }: { src: string }) => <img alt="" src={src} />,
}));

import {
  GenerationReadyToast,
  showGenerationReadyToast,
} from './GenerationReadyToast';

const describeCount = (count: number) => ({
  dismiss: 'Dismiss',
  open: 'Open',
  subtitle: 'Started over MCP',
  title: count === 1 ? 'Image ready' : `${count} images ready`,
});

function lastToastOptions() {
  return mock.custom.mock.calls.at(-1)?.[1] as {
    duration: number;
    id: string;
    onAutoClose: () => void;
    onDismiss: () => void;
  };
}
function renderLastToast() {
  const render_ = mock.custom.mock.calls.at(-1)?.[0] as (id: string) => never;
  return render(render_('toast-1'));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('generation ready toast', () => {
  it('shows what is ready with its picture and opens it', () => {
    const onOpen = vi.fn();
    const onDismiss = vi.fn();
    render(
      <GenerationReadyToast
        kind="image"
        labels={describeCount(1)}
        onDismiss={onDismiss}
        onOpen={onOpen}
        thumbnails={['https://cdn.example/a.png']}
      />,
    );
    expect(screen.getByText('Image ready')).toBeTruthy();
    expect(screen.getByText('Started over MCP')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('stacks at most three pictures', () => {
    render(
      <GenerationReadyToast
        kind="image"
        labels={describeCount(5)}
        onDismiss={vi.fn()}
        onOpen={vi.fn()}
        thumbnails={['a', 'b', 'c', 'd', 'e']}
      />,
    );
    expect(document.querySelectorAll('img')).toHaveLength(3);
  });

  it('folds a burst of one kind into one toast and starts over once it closes', () => {
    const onOpen = vi.fn();
    const show = (thumbnail: string) =>
      showGenerationReadyToast({
        describe: describeCount,
        kind: 'image',
        onOpen,
        thumbnail,
      });
    show('one');
    show('two');
    expect(mock.custom).toHaveBeenCalledTimes(2);
    expect(mock.custom.mock.calls[0][1].id).toBe(
      mock.custom.mock.calls[1][1].id,
    );
    renderLastToast();
    expect(screen.getByText('2 images ready')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(mock.dismiss).toHaveBeenCalledWith('toast-1');
    expect(onOpen).toHaveBeenCalledWith(2);
    lastToastOptions().onAutoClose();
    show('three');
    renderLastToast();
    expect(screen.getAllByText('Image ready').length).toBeGreaterThan(0);
  });

  it('keeps images and videos in separate toasts', () => {
    const base = { describe: describeCount, onOpen: vi.fn() };
    showGenerationReadyToast({ ...base, kind: 'image', thumbnail: 'i' });
    showGenerationReadyToast({ ...base, kind: 'video', thumbnail: 'v' });
    expect(mock.custom.mock.calls[0][1].id).not.toBe(
      mock.custom.mock.calls[1][1].id,
    );
  });
});
