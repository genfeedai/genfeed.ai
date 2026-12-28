import {
  CardGap,
  CardPadding,
  CardTone,
  CardVariant,
} from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Card from '@ui/card/Card';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

describe('Card', () => {
  it('can wrap a full title at the heading level required by its surface', () => {
    const label = 'A long generated title that must remain readable on mobile';
    const { rerender } = render(<Card label={label} />);
    expect(screen.getByRole('heading', { level: 3, name: label })).toHaveClass(
      'truncate',
    );
    rerender(<Card label={label} labelAs="h2" isLabelWrapped />);
    const heading = screen.getByRole('heading', { level: 2, name: label });
    expect(heading).not.toHaveClass('truncate');
    expect(heading).toHaveClass('break-words');
  });

  it('renders compact surface styling by default', () => {
    render(<Card label="Surface">Body</Card>);
    const surface = screen.getByText('Body').parentElement;
    expect(surface).toHaveClass('shadow-border');
    expect(surface).toHaveClass('bg-card');
    expect(surface).not.toHaveClass('hover:shadow-border-strong');
  });

  it('puts the title, description and action of a panel above its surface', () => {
    render(
      <Card
        label="Webhooks"
        description="Where events are sent"
        headerAction={<span>Add</span>}
      >
        Body
      </Card>,
    );
    const surface = screen.getByText('Body').parentElement as HTMLElement;

    expect(surface).not.toContainElement(
      screen.getByRole('heading', { name: 'Webhooks' }),
    );
    expect(surface).not.toContainElement(screen.getByText('Add'));
    expect(surface).not.toContainElement(
      screen.getByText('Where events are sent'),
    );
  });

  it('keeps the title inside a tile that is the thing the card shows', () => {
    const { rerender } = render(
      <Card label="Tile" onClick={() => undefined}>
        Body
      </Card>,
    );
    expect(screen.getByRole('button', { name: 'Tile' })).toContainElement(
      screen.getByRole('heading', { name: 'Tile' }),
    );

    rerender(<Card label="Tile" />);
    expect(screen.getByText('Tile').closest('.shadow-border')).not.toBeNull();

    rerender(
      <Card label="Tile" isHeaderInside>
        Body
      </Card>,
    );
    expect(screen.getByText('Body').parentElement).toContainElement(
      screen.getByRole('heading', { name: 'Tile' }),
    );

    rerender(
      <Card label="Tile" isCentered>
        Body
      </Card>,
    );
    expect(screen.getByText('Body').parentElement).toContainElement(
      screen.getByRole('heading', { name: 'Tile' }),
    );
  });

  it('gives the id, test id and layout classes to the element that holds the title', () => {
    render(
      <Card
        className="md:col-span-2"
        data-testid="settings-card"
        id="chat-defaults"
        label="Chat Defaults"
      >
        Body
      </Card>,
    );
    const card = screen.getByTestId('settings-card');

    expect(card).toHaveAttribute('id', 'chat-defaults');
    expect(card).toHaveClass('scroll-mt-20', 'md:col-span-2');
    expect(card).toContainElement(
      screen.getByRole('heading', { name: 'Chat Defaults' }),
    );
    expect(card).toContainElement(screen.getByText('Body'));
  });

  it('renders header content when label and description are provided', () => {
    render(
      <Card label="Operating Summary" description="Compact system status">
        Body
      </Card>,
    );

    expect(
      screen.getByRole('heading', { name: 'Operating Summary' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Compact system status')).toBeInTheDocument();
    expect(screen.getByText('Compact system status')).toHaveClass(
      'line-clamp-2',
      'min-h-[2lh]',
    );
  });

  it('aligns headerAction without rendering an empty placeholder span when label is omitted', () => {
    render(
      <Card headerAction={<button type="button">Filter</button>}>Body</Card>,
    );

    const action = screen.getByRole('button', { name: 'Filter' });
    expect(action.parentElement).toHaveClass('ml-auto', 'shrink-0');
    expect(action.parentElement?.previousSibling).toBeNull();
  });

  it('preserves content and actions slots', () => {
    render(<Card actions={<button type="button">Review</button>}>Body</Card>);

    expect(screen.getByText('Body')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument();
  });

  it('renders keyboard-accessible interactive semantics with focus ring and natural casing', async () => {
    const user = userEvent.setup();
    const activateCard = vi.fn();
    render(
      <Card label="Interactive" onClick={activateCard}>
        Lowercase prose stays natural.
      </Card>,
    );

    const interactiveSurface = screen.getByRole('button', {
      name: 'Interactive',
    });

    expect(interactiveSurface).toHaveClass(
      'hover:shadow-border-strong',
      'transition-[border-color,background-color,box-shadow,opacity]',
      'normal-case',
      'focus-visible:ring-2',
      'focus-visible:ring-ring',
    );
    expect(interactiveSurface).not.toHaveClass('capitalize');

    interactiveSurface.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');

    expect(activateCard).toHaveBeenCalledTimes(2);
  });

  it('forwards ref and surface attributes on clickable cards', () => {
    const ref = createRef<HTMLElement>();
    render(
      <Card
        ref={ref}
        aria-current="step"
        aria-describedby="card-hint"
        aria-label="Custom accessible name"
        label="Visual title"
        style={{ minHeight: '96px' }}
        onClick={() => undefined}
      >
        Body
      </Card>,
    );

    const button = screen.getByRole('button', {
      name: 'Custom accessible name',
    });
    expect(ref.current).toBe(button);
    expect(button).toHaveAttribute('aria-current', 'step');
    expect(button).toHaveAttribute('aria-describedby', 'card-hint');
    expect(button).toHaveStyle({ minHeight: '96px' });
  });

  it('supports disabled interactive cards without firing their action', async () => {
    const user = userEvent.setup();
    const activateCard = vi.fn();
    render(
      <Card isDisabled label="Unavailable" onClick={activateCard}>
        Body
      </Card>,
    );

    const interactiveSurface = screen.getByRole('button', {
      name: 'Unavailable',
    });
    expect(interactiveSurface).toBeDisabled();

    await user.click(interactiveSurface);
    expect(activateCard).not.toHaveBeenCalled();
  });

  it('keeps a loading clickable card full-opacity while disabling clicks', () => {
    render(
      <Card isLoading label="Results" onClick={() => undefined}>
        Body
      </Card>,
    );

    const button = screen.getByRole('button', { name: 'Results' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveClass('opacity-100', 'cursor-progress');
  });

  it('exposes stable ordering metadata when index is provided', () => {
    const { container } = render(<Card index={3}>Body</Card>);
    expect(container.firstChild).toHaveAttribute('data-card-index', '3');
  });

  it('does not clip overlay menus with overflow-hidden', () => {
    const { container, rerender } = render(<Card label="Surface">Body</Card>);

    expect(container.firstChild).not.toHaveClass('overflow-hidden');
    expect(screen.getByText('Body').parentElement).not.toHaveClass(
      'overflow-hidden',
    );

    rerender(
      <Card id="chat-defaults" label="Chat Defaults">
        Body
      </Card>,
    );
    expect(container.firstChild).toHaveAttribute('id', 'chat-defaults');
    expect(container.firstChild).toHaveClass('scroll-mt-20');
    expect(container.firstChild).not.toHaveClass('overflow-hidden');
  });

  it('announces the toggle state of a clickable card', () => {
    const { rerender } = render(
      <Card isPressed label="Video" onClick={() => undefined} />,
    );
    expect(screen.getByRole('button', { name: 'Video' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    rerender(
      <Card isPressed={false} label="Video" onClick={() => undefined} />,
    );
    expect(screen.getByRole('button', { name: 'Video' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    rerender(<Card label="Video" onClick={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Video' })).not.toHaveAttribute(
      'aria-pressed',
    );
  });

  it('draws the bordered variant with a CSS border on the card plane', () => {
    const { container } = render(
      <Card variant={CardVariant.BORDERED}>Body</Card>,
    );

    expect(container.firstChild).toHaveClass(
      'border',
      'border-border',
      'bg-card',
      'text-card-foreground',
    );
    expect(container.firstChild).not.toHaveClass('shadow-border');
  });
});

it('loads inside the same card frame and keeps nested content inert until ready', () => {
  const { container, rerender } = render(
    <Card isLoading label="Results">
      <button type="button">Open result</button>
    </Card>,
  );
  const frame = container.firstElementChild;
  expect(frame).toHaveAttribute('aria-busy', 'true');
  expect(frame).toContainElement(
    screen.getByRole('status', { name: 'Loading Results' }),
  );
  expect(screen.getByRole('status').childElementCount).toBe(0);
  expect(
    screen.queryByRole('button', { name: 'Open result' }),
  ).not.toBeInTheDocument();
  expect(container.querySelector('[inert]')).not.toBeNull();
  rerender(
    <Card label="Results">
      <button type="button">Open result</button>
    </Card>,
  );
  expect(container.firstElementChild).toBe(frame);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Open result' })).toBeVisible();
});

it('never adds a skeleton to a static card', () => {
  render(<Card label="Quick actions">Create a post</Card>);
  expect(screen.getByText('Create a post')).toBeVisible();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

describe('Card looks', () => {
  it.each([
    [CardPadding.NONE, 'p-0'],
    [CardPadding.SM, 'p-3'],
    [CardPadding.MD, 'p-4'],
    [CardPadding.LG, 'p-5'],
    [CardPadding.XL, 'p-6'],
  ])('pads the body for padding %s', (padding, expected) => {
    render(<Card padding={padding}>Body text</Card>);
    expect(screen.getByText('Body text')).toHaveClass(expected);
  });

  it.each([
    [CardGap.NONE, 'gap-0'],
    [CardGap.SM, 'gap-2'],
    [CardGap.MD, 'gap-3'],
    [CardGap.LG, 'gap-4'],
  ])('spaces the body for gap %s', (gap, expected) => {
    render(<Card gap={gap}>Body text</Card>);
    expect(screen.getByText('Body text')).toHaveClass(expected);
  });

  it('pads and spaces the body by default like a medium card', () => {
    render(<Card>Body text</Card>);
    expect(screen.getByText('Body text')).toHaveClass('p-4', 'gap-3');
  });

  it('renders the inset variant as a borderless recessed panel', () => {
    const { container } = render(
      <Card variant={CardVariant.INSET}>Body text</Card>,
    );
    expect(container.firstChild).toHaveClass('bg-tertiary');
    expect(container.firstChild).not.toHaveClass('shadow-border');
    expect(container.firstChild).not.toHaveClass('border');
  });

  it('renders as the requested element and forwards aria attributes', () => {
    render(
      <Card as="article" aria-label="Summary" role="group">
        Body text
      </Card>,
    );
    expect(screen.getByRole('group', { name: 'Summary' }).tagName).toBe(
      'ARTICLE',
    );
  });

  it('outlines a selected card and never paints a colored left accent border', () => {
    const { container, rerender } = render(<Card isSelected>Body text</Card>);
    expect(container.firstChild).toHaveClass('ring-primary/50');
    rerender(<Card tone={CardTone.WARNING}>Body text</Card>);
    expect(container.firstChild).not.toHaveClass('border-l-2');
    expect(container.firstChild).not.toHaveClass('border-l-warning/40');
  });

  it('gives a linked card hover feedback without making it a button', () => {
    const { container } = render(<Card isInteractive>Body text</Card>);
    expect(container.firstChild).toHaveClass('hover:shadow-border-strong');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('centres the body content on request', () => {
    render(<Card isCentered>Body text</Card>);
    expect(screen.getByText('Body text')).toHaveClass(
      'items-center',
      'text-center',
    );
  });

  it('puts a caller style on the bordered surface when the title sits above it', () => {
    render(
      <Card label="Plan" style={{ minHeight: '120px' }}>
        Body text
      </Card>,
    );
    const surface = screen.getByText('Body text').closest('.rounded-card');
    expect(surface).toHaveStyle({ minHeight: '120px' });
    expect(surface?.parentElement).not.toHaveStyle({ minHeight: '120px' });
  });
});
