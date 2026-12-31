import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { NoticeQueue } from './notice-queue';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', () => ({
  useTranslations:
    () => (key: string, values?: { current: number; total: number }) =>
      values ? `${values.current} of ${values.total}` : key,
}));

const notice = (id: string) => ({ content: <p role="alert">{id}</p>, id });

function Draft() {
  const [isStarted, setIsStarted] = useState(false);
  return (
    <button onClick={() => setIsStarted(true)} type="button">
      {isStarted ? 'started' : 'start'}
    </button>
  );
}

describe('NoticeQueue', () => {
  it('shows only the most urgent notice and steps through the rest', () => {
    render(<NoticeQueue notices={[notice('first'), notice('second')]} />);

    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('first');
    expect(screen.getByText('1 of 2')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'next' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('second');

    fireEvent.click(screen.getByRole('button', { name: 'next' }));
    expect(screen.getByRole('alert')).toHaveTextContent('first');
  });

  it('has no step for a single notice and renders nothing for none', () => {
    const { container, rerender } = render(
      <NoticeQueue notices={[notice('only')]} />,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    rerender(<NoticeQueue notices={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('moves on when the open notice is resolved', () => {
    const { rerender } = render(
      <NoticeQueue notices={[notice('first'), notice('second')]} />,
    );
    rerender(<NoticeQueue notices={[notice('second')]} />);
    expect(screen.getByRole('alert')).toHaveTextContent('second');
  });

  it('puts a more urgent notice in front of the one that was open', () => {
    const { rerender } = render(
      <NoticeQueue notices={[notice('second'), notice('third')]} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'next' }));
    expect(screen.getByRole('alert')).toHaveTextContent('third');

    rerender(
      <NoticeQueue
        notices={[notice('first'), notice('second'), notice('third')]}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('first');
  });

  it('keeps what a notice was doing while another one is open', () => {
    render(
      <NoticeQueue
        notices={[{ content: <Draft />, id: 'draft' }, notice('second')]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'start' }));
    fireEvent.click(screen.getByRole('button', { name: 'next' }));
    expect(
      screen.queryByRole('button', { name: 'started' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'next' }));
    expect(screen.getByRole('button', { name: 'started' })).toBeVisible();
  });
});
