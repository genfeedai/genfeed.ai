import { render, screen } from '@testing-library/react';
import TableOrganizationCell from '@ui/display/table/TableOrganizationCell';
import { describe, expect, it } from 'vitest';

describe('TableOrganizationCell', () => {
  it('shows the name beside its initials tile', () => {
    render(<TableOrganizationCell fallback="org-1" name="Acme Studio" />);

    expect(screen.getByText('Acme Studio')).toBeVisible();
    expect(screen.getByText('AS')).toBeVisible();
  });

  it('shows the fallback when the record has no name', () => {
    render(<TableOrganizationCell fallback="org-1" name="  " />);

    expect(screen.getByText('org-1')).toBeVisible();
  });

  it('links to the organization when given a destination', () => {
    render(
      <TableOrganizationCell
        fallback="org-1"
        href="/admin/customers/organizations/org-1"
        linkLabel="Open organization Acme Studio"
        name="Acme Studio"
      />,
    );

    const link = screen.getByRole('link', {
      name: 'Open organization Acme Studio',
    });
    expect(link).toHaveAttribute(
      'href',
      '/admin/customers/organizations/org-1',
    );
    expect(link).toHaveClass('focus-visible:ring-2');
  });
});
