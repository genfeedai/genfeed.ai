import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReviewQueueState } from '@/props/publishing/review-queue.props';
import ReviewCards from './ReviewCards';

const viewer = vi.hoisted(() => ({ memberRole: 'user' }));
vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => viewer,
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const queue = {
  pieces: [],
  rewriteProgress: null,
  selectableCount: 1,
  selectedKeys: new Set(['draft:item-1']),
} as unknown as ReviewQueueState;

describe('Approving several posts at once', () => {
  it.each([
    ['user', false],
    ['creator', true],
  ])('is open to a member with role %s: %s', (role, isOpen) => {
    viewer.memberRole = role;
    render(<ReviewCards queue={queue} />);

    const approve = screen.getByRole<HTMLButtonElement>('button', {
      name: /approve/i,
    });
    expect(approve.disabled).toBe(!isOpen);
    expect(screen.queryByText('approverOnly') !== null).toBe(!isOpen);
  });
});
