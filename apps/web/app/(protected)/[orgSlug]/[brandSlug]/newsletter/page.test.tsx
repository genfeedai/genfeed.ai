import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Page from './page';

vi.mock('@/features/newsletter/NewsletterIssuesPage', () => ({
  default: () => <div>Newsletter issues</div>,
}));
describe('Newsletter root', () => {
  it('opens the issue list', () => {
    render(<Page />);
    expect(screen.getByText('Newsletter issues')).toBeDefined();
  });
});

vi.mock('@/features/newsletter/NewsletterScope', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
