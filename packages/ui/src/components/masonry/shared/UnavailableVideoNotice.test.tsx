import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const translate = vi.hoisted(() => vi.fn());

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    translate(`${namespace}.${key}`),
}));

import UnavailableVideoNotice from '@ui/masonry/shared/UnavailableVideoNotice';

describe('UnavailableVideoNotice', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says the file expired', () => {
    translate.mockImplementation((key: string) => `copy:${key}`);

    render(<UnavailableVideoNotice ingredientId="v1" />);

    expect(screen.getByTestId('video-expired-v1')).toHaveTextContent(
      'copy:common.videoRetention.title',
    );
  });

  it('says a member deleted the file', () => {
    translate.mockImplementation((key: string) => `copy:${key}`);

    render(<UnavailableVideoNotice ingredientId="v1" reason="deleted" />);

    expect(screen.getByTestId('video-deleted-v1')).toHaveTextContent(
      'copy:common.videoDeleted.title',
    );
  });

  it('renders nothing, instead of throwing, where there is no intl provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    translate.mockImplementation(() => {
      throw new Error('No intl context found');
    });

    const { container } = render(<UnavailableVideoNotice ingredientId="v2" />);

    expect(container).toBeEmptyDOMElement();
  });
});
