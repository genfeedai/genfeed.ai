// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Badge } from '@ui/primitives/badge';
import { badgeVariants } from '@ui/primitives/badge.variants';
import { CircleCheck } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

describe('Badge', () => {
  it('uses the shared ship badge styling contract', () => {
    render(<Badge variant="default">Ready</Badge>);

    const badge = screen.getByText('Ready');

    expect(badge.tagName).toBe('SPAN');
    expect(badge.className).toContain('inline-flex');
    expect(badge.className).toContain('gap-1');
    expect(badge.className).toContain('text-2xs');
    expect(badge.className).not.toContain('text-[10px]');
  });

  it('gives outline a quiet bordered look on theme tokens', () => {
    render(<Badge variant="outline">Outline</Badge>);

    const badge = screen.getByText('Outline');

    expect(badge).toHaveClass(
      'border',
      'border-border',
      'bg-transparent',
      'text-muted-foreground',
    );
    expect(badge.className).not.toContain('slate-');
  });

  it.each([
    ['destructive', 'text-destructive', 'bg-destructive/10'],
    ['success', 'text-success', 'bg-success/10'],
    ['warning', 'text-warning', 'bg-warning/10'],
    ['info', 'text-info', 'bg-info/10'],
    ['orange', 'text-accent-orange', 'bg-accent-orange/10'],
    ['secondary', 'text-muted-foreground', 'bg-tertiary'],
    ['default', 'text-primary', 'bg-primary/10'],
  ] as const)(
    'renders %s with a visible semantic tone',
    (variant, textClass, bgClass) => {
      render(<Badge variant={variant}>{variant}</Badge>);

      const badge = screen.getByText(variant);

      expect(badge.className).toContain(textClass);
      expect(badge.className).toContain(bgClass);
    },
  );

  it('renders a first-class leading icon at the badge icon scale', () => {
    render(
      <Badge icon={<CircleCheck data-testid="status-icon" />}>Ready</Badge>,
    );

    const icon = screen.getByTestId('status-icon');
    expect(icon.parentElement).toHaveAttribute('data-slot', 'badge-icon');
    expect(icon.parentElement).toHaveAttribute('aria-hidden', 'true');
    expect(icon.parentElement).toHaveClass('[&_svg]:size-3');
  });

  it.each([
    'default',
    'destructive',
    'info',
    'orange',
    'secondary',
    'success',
    'warning',
  ] as const)('renders %s as a soft tint with no border ring', (variant) => {
    expect(badgeVariants({ variant })).not.toMatch(/\bborder\b/);
  });

  it('uses role tokens, never a raw palette colour', () => {
    expect(badgeVariants({ variant: 'outline' })).not.toMatch(
      /(?:white|slate|violet|orange|indigo|blue|cyan|pink|purple|amber)-/,
    );
  });

  it('grows the lg size without changing the tone', () => {
    render(<Badge size="lg">Large</Badge>);

    expect(screen.getByText('Large')).toHaveClass('h-6', 'px-2', 'text-xs');
  });

  it.each([
    ['pill', { shape: 'pill' }, ['rounded-full']],
    ['sm size', { size: 'sm' }, ['h-4', 'px-1']],
    ['xl size', { size: 'xl' }, ['h-7', 'px-3', 'text-sm']],
    ['normal casing', { casing: 'normal' }, ['normal-case']],
    ['mono', { isMono: true }, ['font-mono', 'tabular-nums']],
    ['overlay', { variant: 'overlay' }, ['bg-black/60', 'text-white']],
    ['inverse', { variant: 'inverse' }, ['bg-foreground', 'text-background']],
    [
      'solid default',
      { isSolid: true },
      ['bg-primary', 'text-primary-foreground'],
    ],
    [
      'solid success',
      { isSolid: true, variant: 'success' },
      ['bg-success', 'text-success-foreground'],
    ],
  ] as const)('supports the %s look through props', (_name, props, classes) => {
    render(<Badge {...props}>Label</Badge>);

    expect(screen.getByText('Label')).toHaveClass(...classes);
  });

  it('paints a user-picked colour inline for the custom variant', () => {
    render(
      <Badge
        colors={{ backgroundColor: '#000000', textColor: '#ffffff' }}
        variant="custom"
      >
        Tag
      </Badge>,
    );

    expect(screen.getByText('Tag')).toHaveStyle({
      backgroundColor: 'rgb(0, 0, 0)',
      color: 'rgb(255, 255, 255)',
    });
  });

  it('renders a dot with no label and keeps the tone colour', () => {
    const { container } = render(<Badge isDot variant="info" />);
    const dot = container.firstElementChild;

    expect(dot).toHaveClass(
      'size-1.5',
      'rounded-full',
      'bg-current',
      'text-info',
    );
    expect(dot).toBeEmptyDOMElement();
  });

  it('keeps a dot small when the caller passes a pill shape and size', () => {
    const { container } = render(
      <Badge isDot shape="pill" size="sm" variant="info" />,
    );
    const dot = container.firstElementChild;

    expect(dot).toHaveClass('size-1.5', 'min-w-0', 'p-0');
    expect(dot).not.toHaveClass('h-4', 'min-w-4', 'px-1');
  });

  it('removes from a keyboard-operable button named by the caller', () => {
    const onRemove = vi.fn();
    render(
      <Badge onRemove={onRemove} removeLabel="Remove tag Launch">
        Launch
      </Badge>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove tag Launch' }));

    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('can disable the remove button', () => {
    render(
      <Badge isRemoveDisabled onRemove={() => {}} removeLabel="Remove">
        Launch
      </Badge>,
    );

    expect(screen.getByRole('button', { name: 'Remove' })).toBeDisabled();
  });

  it('shows a dash instead of an empty chip when there is no label', () => {
    render(<Badge />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('renders nothing for a value of 0 and the semibold value otherwise', () => {
    const { container, rerender } = render(<Badge value={0} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<Badge value={3} />);
    expect(screen.getByText('3')).toHaveClass('font-semibold');
  });

  it('passes the remaining span props through', () => {
    render(
      <Badge data-app-state="ready" title="Ready to post">
        Ready
      </Badge>,
    );

    expect(screen.getByText('Ready')).toHaveAttribute(
      'data-app-state',
      'ready',
    );
    expect(screen.getByText('Ready')).toHaveAttribute('title', 'Ready to post');
  });

  it('prefers explicit children over the status label', () => {
    render(<Badge status="completed">Approved</Badge>);
    expect(screen.getByText('Approved')).toBeInTheDocument();
    expect(screen.queryByText('Completed')).not.toBeInTheDocument();
  });

  it('falls back to the status label when children are omitted', () => {
    render(<Badge status="completed" />);
    expect(screen.getByText('Completed')).toBeInTheDocument();
  });

  it.each([
    ['completed', 'bg-success/10', 'text-success'],
    ['pending', 'bg-warning/10', 'text-warning'],
    ['running', 'bg-info/10', 'text-info'],
    ['failed', 'bg-destructive/10', 'text-destructive'],
    ['approved', 'bg-success/10', 'text-success'],
    ['blocked', 'bg-destructive/10', 'text-destructive'],
    ['in_review', 'bg-info/10', 'text-info'],
  ])(
    'derives the %s icon and tint from the canonical status contract',
    (status, bgClass, textClass) => {
      const { container } = render(<Badge status={status}>{status}</Badge>);
      const badge = container.firstElementChild;

      expect(badge).toHaveClass(bgClass, textClass);
      expect(
        badge?.querySelector('[data-slot="badge-icon"] svg'),
      ).not.toBeNull();
    },
  );

  it.each([
    ['scheduled', 'bg-warning/10', 'text-warning'],
    ['processing', 'bg-info/10', 'text-info'],
    ['warning', 'bg-warning/10', 'text-warning'],
    ['canceled', 'bg-accent-orange/10', 'text-accent-orange'],
  ])(
    'keeps the %s alias fill and text on one semantic tone',
    (status, bgClass, textClass) => {
      const { container } = render(<Badge status={status} />);

      expect(container.firstElementChild).toHaveClass(bgClass, textClass);
    },
  );

  it.each([
    ['image', 'Image', 'bg-info/10'],
    ['video', 'Video', 'bg-primary/10'],
    ['audio', 'Audio', 'bg-warning/10'],
    ['text', 'Text', 'bg-success/10'],
  ])(
    'maps the %s content type to its label and tone',
    (status, label, bgClass) => {
      const { container } = render(<Badge status={status} />);

      expect(screen.getByText(label)).toBeInTheDocument();
      expect(container.firstElementChild).toHaveClass(bgClass);
    },
  );

  it('does not render a running glyph for a generic information badge', () => {
    const { container } = render(<Badge status="info" />);

    expect(screen.getByText('Information')).toBeInTheDocument();
    expect(container.querySelector('[data-slot="badge-icon"]')).toBeNull();
  });

  it.each([
    ['TRIALING', 'Trialing'],
    ['PAST_DUE', 'Past Due'],
    ['INCOMPLETE', 'Incomplete'],
    ['SOMETHING_NEW', 'Something New'],
  ])(
    'names the %s status instead of rendering an empty dot',
    (status, label) => {
      render(<Badge status={status} />);

      expect(screen.getByText(label)).toBeInTheDocument();
    },
  );

  it('preserves authored casing on status badges while keeping the status icon', () => {
    const { container } = render(<Badge status="disconnected" />);

    expect(screen.getByText('Disconnected')).toBeInTheDocument();
    expect(container.firstElementChild).not.toHaveClass('uppercase');
    expect(
      container.querySelector('[data-slot="badge-icon"] svg'),
    ).not.toBeNull();
  });

  it.each(['destructive', 'info', 'success', 'warning'] as const)(
    'gives a %s label badge a tone icon by default',
    (variant) => {
      const { container } = render(<Badge variant={variant}>Label</Badge>);

      expect(
        container.querySelector('[data-slot="badge-icon"] svg'),
      ).not.toBeNull();
    },
  );

  it.each([
    ['author casing', { casing: 'normal' }, 'Tag'],
    ['mono', { isMono: true }, 'abc123'],
    ['a count', {}, '12'],
    ['a value badge', { value: 3 }, 'Posts'],
  ] as const)('leaves %s badges without a tone icon', (_name, props, text) => {
    const { container } = render(
      <Badge variant="info" {...props}>
        {text}
      </Badge>,
    );

    expect(container.querySelector('[data-slot="badge-icon"]')).toBeNull();
  });

  it('shows a status as coloured text alone', () => {
    const { container } = render(<Badge shape="text" status="scheduled" />);

    const badge = container.querySelector('[data-slot="badge"]');
    expect(badge).toHaveTextContent(/scheduled/i);
    expect(badge).toHaveClass('bg-transparent', 'border-0', 'px-0');
    // The later class wins the merge, so the status's own fill never paints.
    expect(badge?.className).toMatch(/bg-warning\/10.*bg-transparent/);
    expect(container.querySelector('[data-slot="badge-icon"]')).toBeNull();
  });
});
