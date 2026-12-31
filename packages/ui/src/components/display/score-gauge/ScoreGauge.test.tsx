// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ScoreGauge from './ScoreGauge';

describe('ScoreGauge', () => {
  it('reads as a meter once there is a score', () => {
    render(
      <ScoreGauge label="SEO" score={68} tone="warning">
        Run
      </ScoreGauge>,
    );

    const meter = screen.getByRole('meter', { name: 'SEO' });
    expect(meter).toHaveAttribute('aria-valuenow', '68');
    expect(meter).toHaveTextContent('68');
    expect(screen.queryByText('Run')).toBeNull();
  });

  it('holds the action, and no meter, while there is no score', () => {
    render(
      <ScoreGauge label="SEO" score={null} tone="info">
        Run
      </ScoreGauge>,
    );

    expect(screen.getByText('Run')).toBeVisible();
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('shows a score of zero', () => {
    render(<ScoreGauge label="SEO" score={0} tone="destructive" />);

    expect(screen.getByRole('meter', { name: 'SEO' })).toHaveTextContent('0');
  });
});
