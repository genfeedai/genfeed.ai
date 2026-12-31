// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import YouTubeUploadDeclaration from '@ui/publisher/YouTubeUploadDeclaration';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('YouTubeUploadDeclaration', () => {
  it('certifies against the YouTube Terms and takes the audience choice', () => {
    const onChange = vi.fn();
    render(<YouTubeUploadDeclaration onMadeForKidsChange={onChange} />);

    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      'https://www.youtube.com/t/terms',
    );
    expect(
      screen.getByText(/you certify that the content you are uploading/),
    ).toBeInTheDocument();

    const yes = screen.getByRole('radio', { name: "Yes, it's made for kids" });
    const no = screen.getByRole('radio', {
      name: "No, it's not made for kids",
    });
    expect(yes).not.toBeChecked();
    expect(no).not.toBeChecked();

    fireEvent.click(no);
    expect(onChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(yes);
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it('shows only the notice where the choice is set elsewhere', () => {
    render(<YouTubeUploadDeclaration />);

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByRole('link')).toBeInTheDocument();
  });
});
