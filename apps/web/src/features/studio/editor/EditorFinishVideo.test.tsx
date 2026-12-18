import '@testing-library/jest-dom/vitest';
import type { IEditorTrack } from '@genfeedai/contracts/interfaces';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import EditorFinishVideo from './EditorFinishVideo';
import type { UseAvatarFinishReturn } from './use-avatar-finish';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  finish: vi.fn(),
  getService: vi.fn(),
  notifySuccess: vi.fn(),
  push: vi.fn(),
  render: vi.fn(),
  retrySpeech: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));
// Both dynamic imports draw the timeline; list its tracks instead.
vi.mock('next/dynamic', () => ({
  default:
    () =>
    ({ frame, tracks }: { frame?: number; tracks: IEditorTrack[] }) => (
      <span data-testid={frame === undefined ? 'preview' : 'still'}>
        {tracks.map((track) => track.id).join(' ')}
      </span>
    ),
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ selectedBrand: undefined }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getService,
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ success: mocks.notifySuccess }),
  },
}));
vi.mock('@services/editor/editor-projects.service', () => ({
  EditorProjectsService: { getInstance: vi.fn() },
}));
vi.mock('./use-avatar-finish', () => ({ useAvatarFinish: mocks.finish }));

const script = 'Building was easy. Getting people to care is harder.';
const words = script.split(' ').map((text, index) => ({
  endSeconds: index + 0.8,
  startSeconds: index,
  text,
}));
const ready: UseAvatarFinishReturn = {
  shots: [],
  hasLoadFailed: false,
  retrySpeech: mocks.retrySpeech,
  speech: 'ready',
  video: {
    durationSeconds: 10,
    height: 1920,
    id: 'avatar-1',
    url: 'https://media.test/avatar-1',
    width: 1080,
  },
  words,
};

function button(name: string) {
  return screen.getByRole('button', { name });
}
function tile(name: RegExp) {
  return screen.getByRole('radio', { name });
}

describe('EditorFinishVideo', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.finish.mockReturnValue(ready);
    mocks.create.mockResolvedValue({ id: 'project-1' });
    mocks.render.mockResolvedValue({});
    mocks.getService.mockResolvedValue({
      create: mocks.create,
      render: mocks.render,
    });
  });

  it('swaps Library shots before exporting the previewed timeline', async () => {
    mocks.finish.mockReturnValue({
      ...ready,
      shots: ['a', 'b'].map((id) => ({ id, url: `https://media.test/${id}` })),
    });
    const user = userEvent.setup();
    render(<EditorFinishVideo avatarId="avatar-1" />);
    expect(screen.getAllByTestId('still')).toHaveLength(6);
    await user.click(tile(/Split/));
    expect(screen.getByTestId('preview')).toHaveTextContent(
      'b-roll video captions',
    );
    await user.click(button('Swap shots'));
    await user.click(tile(/Showcase/));
    expect(mocks.create).not.toHaveBeenCalled();
    await user.click(button('Export video'));
    await waitFor(() => expect(mocks.render).toHaveBeenCalledWith('project-1'));
    expect(mocks.create.mock.calls[0][0].tracks[0].clips[0]).toMatchObject({
      ingredientId: 'b',
      placement: 'fill',
      volume: 0,
    });
  });

  it('switches style on the same video without saving or rendering', async () => {
    const user = userEvent.setup();
    render(<EditorFinishVideo avatarId="avatar-1" />);

    expect(screen.getByTestId('preview')).toHaveTextContent('video captions');
    expect(screen.getAllByTestId('still')).toHaveLength(4);

    await user.click(tile(/Hook/));
    expect(screen.getByTestId('preview')).toHaveTextContent('hook');

    await user.click(tile(/Original/));
    expect(screen.getByTestId('preview').textContent).toBe('video');
    expect(button('Export video')).toBeDisabled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.render).not.toHaveBeenCalled();
  });

  it('opens the previewed timeline in the editor with separate tracks', async () => {
    const user = userEvent.setup();
    render(<EditorFinishVideo avatarId="avatar-1" />);
    await user.click(tile(/Hook/));
    await user.click(button('Open in editor'));

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/acme/moonrise/editor/project-1',
      ),
    );
    const [project] = mocks.create.mock.calls[0];
    expect(
      project.tracks.map((track: IEditorTrack) => track.id).sort(),
    ).toEqual(['captions', 'hook', 'video']);
    expect(project.totalDurationFrames).toBe(300);
    expect(mocks.render).not.toHaveBeenCalled();
  });

  it('exports, then opens the same version from one project', async () => {
    const user = userEvent.setup();
    render(<EditorFinishVideo avatarId="avatar-1" />);

    await user.click(button('Export video'));
    await waitFor(() => expect(mocks.notifySuccess).toHaveBeenCalled());
    expect(mocks.render).toHaveBeenCalledWith('project-1');

    await user.click(button('Open in editor'));
    await waitFor(() => expect(mocks.push).toHaveBeenCalled());
    expect(mocks.create).toHaveBeenCalledTimes(1);

    mocks.create.mockResolvedValue({ id: 'project-2' });
    await user.click(tile(/Punch/));
    await user.click(button('Export video'));
    await waitFor(() => expect(mocks.render).toHaveBeenCalledWith('project-2'));
  });

  it('takes the hook from the script and puts the edited text on the card', async () => {
    const user = userEvent.setup();
    render(<EditorFinishVideo avatarId="avatar-1" />);
    await user.click(tile(/Hook/));

    const input = screen.getByRole('textbox', { name: /Hook text/ });
    const first = (input as HTMLInputElement).value;
    expect(script).toContain(first.replace(/[.]$/, ''));
    await user.click(button('Try another'));
    expect(input).not.toHaveValue(first);

    await user.clear(input);
    await user.type(input, 'My own hook');
    await user.click(button('Open in editor'));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(JSON.stringify(mocks.create.mock.calls[0][0].tracks)).toContain(
      'My own hook',
    );
  });

  it('leaves only the original when the words cannot be read', async () => {
    mocks.finish.mockReturnValue({ ...ready, speech: 'failed', words: [] });
    const user = userEvent.setup();
    render(<EditorFinishVideo avatarId="avatar-1" />);

    expect(tile(/Original/)).toBeChecked();
    for (const name of [/Clean/, /Hook/, /Punch/]) {
      expect(tile(name)).toHaveAttribute('aria-disabled', 'true');
    }
    await user.click(button('Try again'));
    expect(mocks.retrySpeech).toHaveBeenCalledOnce();
  });

  it('says so when the export fails and lets the user try again', async () => {
    mocks.render.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    render(<EditorFinishVideo avatarId="avatar-1" />);

    await user.click(button('Export video'));
    expect(
      await screen.findByText('Could not export the video. Try again.'),
    ).toBeInTheDocument();
    expect(mocks.notifySuccess).not.toHaveBeenCalled();

    await user.click(button('Export video'));
    await waitFor(() => expect(mocks.notifySuccess).toHaveBeenCalledOnce());
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
});
