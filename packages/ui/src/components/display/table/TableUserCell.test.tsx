import { render, screen } from '@testing-library/react';
import TableUserCell from '@ui/display/table/TableUserCell';
import { describe, expect, it } from 'vitest';

describe('TableUserCell', () => {
  it('shows the email muted under the name', () => {
    render(<TableUserCell email="ada@example.com" name="Ada Lovelace" />);

    expect(screen.getByText('Ada Lovelace')).toBeVisible();
    expect(screen.getByText('ada@example.com')).toHaveClass(
      'text-muted-foreground',
    );
  });

  it('shows the email alone, once, when it is the only name there is', () => {
    render(
      <TableUserCell
        email="owner@northwind.example"
        name="owner@northwind.example"
      />,
    );

    expect(screen.getAllByText('owner@northwind.example')).toHaveLength(1);
  });

  it('leads with the email when the user has no name', () => {
    render(<TableUserCell email="ada@example.com" />);

    expect(screen.getByText('ada@example.com')).toBeVisible();
  });

  it('links to the user when given a destination', () => {
    render(
      <TableUserCell
        email="ada@example.com"
        href="/admin/customers/users/user-1"
        linkLabel="Open user Ada Lovelace"
        name="Ada Lovelace"
      />,
    );

    const link = screen.getByRole('link', { name: 'Open user Ada Lovelace' });
    expect(link).toHaveAttribute('href', '/admin/customers/users/user-1');
    expect(link).toHaveClass('focus-visible:ring-2');
  });

  it('reads as empty with accessible muted contrast when neither name nor email exists', () => {
    render(<TableUserCell emptyLabel="No owner" />);

    const empty = screen.getByText('No owner');
    expect(empty).toBeVisible();
    expect(empty).toHaveClass('text-muted-foreground');
  });

  it('treats the avatar as decorative so the name is not announced twice', () => {
    const { container } = render(
      <TableUserCell
        avatar="https://example.com/ada.png"
        email="ada@example.com"
        name="Ada Lovelace"
      />,
    );

    const img = container.querySelector('img');
    if (img) {
      expect(img).toHaveAttribute('alt', '');
    }
    expect(screen.queryByRole('img', { name: 'Ada Lovelace' })).toBeNull();
  });
});
