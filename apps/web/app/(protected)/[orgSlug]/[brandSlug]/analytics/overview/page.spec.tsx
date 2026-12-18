import { runPageModuleTests } from '@shared/pages/pageTestUtils';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import * as PageModule from './page';

vi.mock('@/features/analytics/overview/analytics-overview', () => ({
  default: () => <div>Reporting</div>,
}));
vi.mock('./daily-coach', () => ({ default: () => <div>Daily brief</div> }));
it('places reporting before the daily brief', () => {
  render(<PageModule.default />);
  expect(screen.getByText('Reporting').nextElementSibling).toBe(
    screen.getByText('Daily brief'),
  );
});

runPageModuleTests('app/(protected)/analytics/overview/page', PageModule);
