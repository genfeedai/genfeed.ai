import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ContentPageLayout from './ContentPageLayout';

describe('ContentPageLayout', () => {
  it('renders the header, the body and the rail', () => {
    render(
      <ContentPageLayout
        aside={<nav aria-label="On this page">Chapters</nav>}
        header={<h1>A title</h1>}
      >
        <p>The body.</p>
      </ContentPageLayout>,
    );

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'A title',
    );
    expect(screen.getByText('The body.')).toBeTruthy();
    expect(
      within(screen.getByRole('complementary', { hidden: true })).getByText(
        'Chapters',
      ),
    ).toBeTruthy();
  });
});
