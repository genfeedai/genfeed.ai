import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PrivacyChoicesButton from './PrivacyChoicesButton';

const mocks = vi.hoisted(() => ({ isSaaS: vi.fn() }));

vi.mock('@genfeedai/config/deployment', () => ({ isSaaS: mocks.isSaaS }));

describe('PrivacyChoicesButton', () => {
  beforeEach(() => {
    mocks.isSaaS.mockReturnValue(true);
  });

  it('asks the consent banner to open again', () => {
    const reopen = vi.fn();
    window.addEventListener('genfeed:consent:reopen', reopen);

    render(<PrivacyChoicesButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Privacy choices' }));

    expect(reopen).toHaveBeenCalledOnce();
    window.removeEventListener('genfeed:consent:reopen', reopen);
  });

  it('is not shown where there is no consent banner', () => {
    mocks.isSaaS.mockReturnValue(false);

    render(<PrivacyChoicesButton />);

    expect(
      screen.queryByRole('button', { name: 'Privacy choices' }),
    ).not.toBeInTheDocument();
  });
});
