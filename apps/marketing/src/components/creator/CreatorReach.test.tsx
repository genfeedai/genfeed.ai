import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorReach from './CreatorReach';

describe('CreatorReach', () => {
  it('shows followers, views and engagements in compact form', () => {
    render(
      <CreatorReach
        reach={{ engagements: 48210, followers: 12400, views: 1204880 }}
      />,
    );

    const summary = screen.getByTestId('creator-reach');
    expect(summary).toHaveTextContent('12K');
    expect(summary).toHaveTextContent('1.2M');
    expect(summary).toHaveTextContent('48K');
    expect(summary).toHaveTextContent('followers');
    expect(summary).toHaveTextContent('views');
    expect(summary).toHaveTextContent('engagements');
    expect(summary).not.toHaveTextContent('impressions');
  });

  it('leaves out a metric the platforms never reported', () => {
    render(
      <CreatorReach
        reach={{ engagements: 3120, followers: null, views: 18400 }}
      />,
    );

    const summary = screen.getByTestId('creator-reach');
    expect(summary).toHaveTextContent('views');
    expect(summary).toHaveTextContent('engagements');
    expect(summary).not.toHaveTextContent('followers');
  });

  it.each([
    ['no data at all', null],
    ['only zeros', { engagements: 0, followers: 0, views: 0 }],
    ['only nulls', { engagements: null, followers: null, views: null }],
  ])('shows nothing for %s', (_label, reach) => {
    render(<CreatorReach reach={reach} />);

    expect(screen.queryByTestId('creator-reach')).toBeNull();
  });
});
