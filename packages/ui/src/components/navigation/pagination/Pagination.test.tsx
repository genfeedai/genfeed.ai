import { fireEvent, render, screen } from '@testing-library/react';
import Pagination from '@ui/navigation/pagination/Pagination';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

describe('Pagination', () => {
  it('renders page links with previous and next controls', () => {
    const handlePageChange = vi.fn();
    render(
      <Pagination
        currentPage={1}
        totalPages={5}
        onPageChange={handlePageChange}
      />,
    );

    expect(screen.getByLabelText('Go to previous page')).toBeInTheDocument();
    expect(screen.getByLabelText('Go to next page')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
  });

  it('highlights current page', () => {
    const handlePageChange = vi.fn();
    render(
      <Pagination
        currentPage={3}
        totalPages={5}
        onPageChange={handlePageChange}
      />,
    );

    const currentPageLink = screen.getByText('3').closest('a');
    expect(currentPageLink).toHaveAttribute('aria-current', 'page');
  });

  it('calls onPageChange when page is clicked', () => {
    const handlePageChange = vi.fn();
    render(
      <Pagination
        currentPage={1}
        totalPages={5}
        onPageChange={handlePageChange}
      />,
    );

    fireEvent.click(screen.getByText('3'));
    expect(handlePageChange).toHaveBeenCalledWith(3);
  });

  it('renders links when onPageChange is not provided', () => {
    render(<Pagination currentPage={1} totalPages={3} />);

    const page1Link = screen.getByText('1').closest('a');
    const page2Link = screen.getByText('2').closest('a');
    const page3Link = screen.getByText('3').closest('a');

    expect(page1Link).toHaveAttribute('href', '?page=1');
    expect(page2Link).toHaveAttribute('href', '?page=2');
    expect(page3Link).toHaveAttribute('href', '?page=3');
  });

  it('server-renders plain links when onPageChange is not provided', () => {
    const html = renderToString(<Pagination currentPage={2} totalPages={3} />);

    expect(html).toContain('href="?page=3"');
    expect(html).toContain('aria-current="page"');
  });

  it('uses click handlers when onPageChange is provided', () => {
    const handlePageChange = vi.fn();
    render(
      <Pagination
        currentPage={1}
        totalPages={3}
        onPageChange={handlePageChange}
      />,
    );

    fireEvent.click(screen.getByLabelText('Go to next page'));
    expect(handlePageChange).toHaveBeenCalledWith(2);
  });

  it('hides pagination when totalPages is 1', () => {
    const handlePageChange = vi.fn();
    const { container } = render(
      <Pagination
        currentPage={1}
        totalPages={1}
        onPageChange={handlePageChange}
      />,
    );

    // Component renders nothing when there's only 1 page
    expect(container.querySelector('.inline-flex')).not.toBeInTheDocument();
  });

  it('hides pagination when totalPages is 0', () => {
    const handlePageChange = vi.fn();
    const { container } = render(
      <Pagination
        currentPage={1}
        totalPages={0}
        onPageChange={handlePageChange}
      />,
    );

    expect(container.querySelector('.inline-flex')).not.toBeInTheDocument();
  });

  it('renders correct number of pages', () => {
    const handlePageChange = vi.fn();
    render(
      <Pagination
        currentPage={1}
        totalPages={10}
        onPageChange={handlePageChange}
      />,
    );

    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.getByText('More pages')).toBeInTheDocument();
  });

  it('renders interactive links for page items', () => {
    const handlePageChange = vi.fn();
    render(
      <Pagination
        currentPage={1}
        totalPages={3}
        onPageChange={handlePageChange}
      />,
    );

    const links = screen.getAllByRole('link');
    links.forEach((link) => {
      expect(link).toBeInTheDocument();
    });
  });

  it('keeps the given query parameters in every page link', () => {
    render(
      <Pagination
        currentPage={2}
        hrefParams={{ platform: 'instagram' }}
        totalPages={3}
      />,
    );

    expect(screen.getByText('3').closest('a')).toHaveAttribute(
      'href',
      '?platform=instagram&page=3',
    );
    expect(screen.getByLabelText('Go to previous page')).toHaveAttribute(
      'href',
      '?platform=instagram&page=1',
    );
  });

  it('removes disabled previous and next controls from keyboard tab order while keeping link semantics', () => {
    const { rerender } = render(<Pagination currentPage={1} totalPages={3} />);

    const prevOnFirst = screen.getByRole('link', {
      name: 'Go to previous page',
    });
    const nextOnFirst = screen.getByRole('link', { name: 'Go to next page' });
    expect(prevOnFirst).toHaveAttribute('aria-disabled', 'true');
    expect(prevOnFirst).toHaveAttribute('tabindex', '-1');
    expect(prevOnFirst).not.toHaveAttribute('href');
    expect(nextOnFirst).toHaveAttribute('href', '?page=2');
    expect(nextOnFirst).not.toHaveAttribute('aria-disabled');

    rerender(<Pagination currentPage={3} totalPages={3} />);
    const prevOnLast = screen.getByRole('link', {
      name: 'Go to previous page',
    });
    const nextOnLast = screen.getByRole('link', { name: 'Go to next page' });
    expect(prevOnLast).toHaveAttribute('href', '?page=2');
    expect(nextOnLast).toHaveAttribute('aria-disabled', 'true');
    expect(nextOnLast).toHaveAttribute('tabindex', '-1');
    expect(nextOnLast).not.toHaveAttribute('href');
  });

  it('preserves native browser behavior on modified clicks (Cmd/Ctrl-click)', () => {
    const handlePageChange = vi.fn();
    render(
      <Pagination
        currentPage={1}
        onPageChange={handlePageChange}
        totalPages={3}
      />,
    );

    const page2 = screen.getByRole('link', { name: '2' });
    const metaClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      metaKey: true,
    });
    const notPrevented = page2.dispatchEvent(metaClick);

    expect(notPrevented).toBe(true);
    expect(handlePageChange).not.toHaveBeenCalled();
  });
});
