import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  media: { type: 'image', url: 'https://cdn.test/a.png', urls: undefined } as {
    type: string | null;
    url: string | null;
    urls?: string[];
  },
}));

vi.mock('../stores/uiStore', () => ({
  useUIStore: () => ({
    activeModal: 'nodeDetail',
    closeNodeDetailModal: vi.fn(),
    nodeDetailNodeId: 'n1',
    nodeDetailStartIndex: 0,
  }),
}));
vi.mock('../stores/workflow', () => ({
  useWorkflowStore: () => ({
    getNodeById: () => ({
      data: { label: 'Hero image' },
      id: 'n1',
      type: 'imageGen',
    }),
  }),
}));
vi.mock('../stores/promptEditorStore', () => ({
  usePromptEditorStore: () => ({ openEditor: vi.fn() }),
}));
vi.mock('../lib/mediaExtraction', () => ({
  getMediaFromNode: () => mocks.media,
}));
vi.mock('next/image', () => ({
  default: ({ alt }: { alt: string }) => <span aria-label={alt} role="img" />,
}));

import { NodeDetailModal } from './NodeDetailModal';

describe('NodeDetailModal', () => {
  beforeEach(() => {
    mocks.media = { type: 'image', url: 'https://cdn.test/a.png' };
  });

  it('keeps Download out of the header, which holds the title and Close', () => {
    render(<NodeDetailModal />);

    const download = screen.getByRole('button', { name: /Download/ });
    const header = screen
      .getByRole('button', { name: 'Close' })
      .closest('div.border-b');

    expect(header).toContainElement(screen.getByText('Hero image'));
    expect(header).not.toContainElement(download);
    expect(screen.getByTestId('node-detail-toolbar')).toContainElement(
      download,
    );
  });

  it('has no toolbar when there is nothing to download', () => {
    mocks.media = { type: null, url: null };
    render(<NodeDetailModal />);

    expect(screen.queryByTestId('node-detail-toolbar')).toBeNull();
  });
});
