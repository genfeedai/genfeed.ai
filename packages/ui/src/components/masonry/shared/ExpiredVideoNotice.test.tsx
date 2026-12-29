import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const translate = vi.hoisted(() => vi.fn());

vi.mock('next-intl', () => ({
  useTranslations:
    (namespace: string) => (key: string, values?: Record<string, number>) =>
      translate(`${namespace}.${key}`, values),
}));

import ExpiredVideoNotice, {
  DeletedVideoNotice,
} from '@ui/masonry/shared/ExpiredVideoNotice';

describe('ExpiredVideoNotice', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says the file expired', () => {
    translate.mockImplementation((key: string) => `copy:${key}`);

    render(<ExpiredVideoNotice ingredientId="v1" />);

    expect(screen.getByTestId('video-expired-v1')).toHaveTextContent(
      'copy:common.videoRetention.title',
    );
  });

  it('says a member deleted the file, and how long it can be restored', () => {
    translate.mockImplementation(
      (key: string, values?: Record<string, number>) =>
        `copy:${key}:${values?.days ?? ''}`,
    );

    render(<DeletedVideoNotice ingredientId="v1" />);

    const notice = screen.getByTestId('video-deleted-v1');
    expect(notice).toHaveTextContent('copy:common.videoDeleted.title');
    expect(notice).toHaveTextContent('copy:common.videoDeleted.description:30');
  });

  it('renders nothing, instead of throwing, where there is no intl provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    translate.mockImplementation(() => {
      throw new Error('No intl context found');
    });

    const { container } = render(<ExpiredVideoNotice ingredientId="v2" />);

    expect(container).toBeEmptyDOMElement();
  });
});
