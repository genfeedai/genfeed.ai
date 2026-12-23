import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import PostDetailPlatformEdit from '@/features/posts/detail/components/PostDetailPlatformEdit';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: { platform?: string }) =>
    ({
      ariaLabel: 'Edit on the network',
      cancel: 'Cancel',
      edit: 'Edit post',
      hint: 'Hint',
      save: `Update on ${values?.platform}`,
      textLabel: 'Post text',
      title: `Edit on ${values?.platform}`,
      titleLabel: 'Title',
      videoLocked: `${values?.platform} does not let apps edit videos`,
    })[key] ?? key,
}));

const baseProps = {
  description: '<p>Old text</p>',
  hasTitle: false,
  isTextEditable: true,
  label: '',
  platformLabel: 'Mastodon',
};

describe('PostDetailPlatformEdit', () => {
  it('shows the stored text as plain text once editing starts', async () => {
    render(<PostDetailPlatformEdit {...baseProps} onSave={vi.fn()} />);

    expect(screen.queryByLabelText('Post text')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Edit post' }));

    expect(screen.getByLabelText('Post text')).toHaveValue('Old text');
    expect(
      screen.getByRole('button', { name: 'Update on Mastodon' }),
    ).toBeDisabled();
  });

  it('sends only the changed text, as HTML, and closes once the network accepts', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<PostDetailPlatformEdit {...baseProps} onSave={onSave} />);

    await userEvent.click(screen.getByRole('button', { name: 'Edit post' }));
    const text = screen.getByLabelText('Post text');
    await userEvent.clear(text);
    await userEvent.type(text, 'New text');
    await userEvent.click(
      screen.getByRole('button', { name: 'Update on Mastodon' }),
    );

    expect(onSave).toHaveBeenCalledWith({ description: '<p>New text</p>' });
    expect(screen.queryByLabelText('Post text')).not.toBeInTheDocument();
  });

  it('stays open with the typed text when the network refuses', async () => {
    const onSave = vi.fn().mockResolvedValue(false);
    render(<PostDetailPlatformEdit {...baseProps} onSave={onSave} />);

    await userEvent.click(screen.getByRole('button', { name: 'Edit post' }));
    const text = screen.getByLabelText('Post text');
    await userEvent.type(text, '!');
    await userEvent.click(
      screen.getByRole('button', { name: 'Update on Mastodon' }),
    );

    expect(screen.getByLabelText('Post text')).toHaveValue('Old text!');
  });

  it('offers a title field only where the network keeps a title', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <PostDetailPlatformEdit
        {...baseProps}
        hasTitle
        label="Old title"
        onSave={onSave}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Edit post' }));
    const title = screen.getByLabelText('Title');
    await userEvent.clear(title);
    await userEvent.type(title, 'New title');
    await userEvent.click(
      screen.getByRole('button', { name: 'Update on Mastodon' }),
    );

    expect(onSave).toHaveBeenCalledWith({ label: 'New title' });
  });

  it('explains a post the network cannot edit instead of offering the button', () => {
    render(
      <PostDetailPlatformEdit
        {...baseProps}
        isTextEditable={false}
        onSave={vi.fn()}
        platformLabel="Facebook"
      />,
    );

    expect(
      screen.getByText('Facebook does not let apps edit videos'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Hint')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
