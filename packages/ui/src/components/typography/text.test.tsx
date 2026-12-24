import { render, screen } from '@testing-library/react';
import { Text } from '@ui/typography/text';
import { describe, expect, it, vi } from 'vitest';

// The global setup stubs `cn` as a plain join. A role variant relies on the real
// tailwind-merge to let explicit color/size/weight props replace its classes.
vi.unmock('@genfeedai/helpers/formatting/cn/cn.util');

describe('Text', () => {
  it('renders without crashing', () => {
    render(<Text>Content</Text>);
    expect(screen.getByText('Content')).toBeInTheDocument();
  });

  it('renders as span by default', () => {
    render(<Text>Content</Text>);
    expect(screen.getByText('Content').tagName).toBe('SPAN');
  });

  it('can render as different element via `as` prop', () => {
    render(<Text as="p">Paragraph</Text>);
    expect(screen.getByText('Paragraph').tagName).toBe('P');
  });

  it('can render as div', () => {
    render(<Text as="div">Div text</Text>);
    expect(screen.getByText('Div text').tagName).toBe('DIV');
  });

  it('can render as article', () => {
    render(<Text as="article">Article</Text>);
    expect(screen.getByText('Article').tagName).toBe('ARTICLE');
  });

  it('applies custom className', () => {
    render(<Text className="custom-text">Text</Text>);
    expect(screen.getByText('Text')).toHaveClass('custom-text');
  });

  describe('size variants', () => {
    it('renders base size by default', () => {
      render(<Text>Base text</Text>);
      expect(screen.getByText('Base text')).toHaveClass('text-base');
    });

    it('renders xs size', () => {
      render(<Text size="xs">XS text</Text>);
      expect(screen.getByText('XS text')).toHaveClass('text-xs');
    });

    it('renders 2xs size', () => {
      render(<Text size="2xs">2XS text</Text>);
      expect(screen.getByText('2XS text')).toHaveClass('text-2xs');
    });

    it('renders sm size', () => {
      render(<Text size="sm">Small text</Text>);
      expect(screen.getByText('Small text')).toHaveClass('text-sm');
    });

    it('renders lg size', () => {
      render(<Text size="lg">Large text</Text>);
      expect(screen.getByText('Large text')).toHaveClass('text-lg');
    });

    it('renders xl size', () => {
      render(<Text size="xl">XL text</Text>);
      expect(screen.getByText('XL text')).toHaveClass('text-xl');
    });
  });

  describe('color variants', () => {
    it('renders default color', () => {
      render(<Text color="default">Default</Text>);
      expect(screen.getByText('Default')).toHaveClass('text-foreground');
    });

    it('renders muted color', () => {
      render(<Text color="muted">Muted</Text>);
      expect(screen.getByText('Muted')).toHaveClass('text-muted-foreground');
    });

    it('renders primary color', () => {
      render(<Text color="primary">Primary</Text>);
      expect(screen.getByText('Primary')).toHaveClass('text-primary');
    });

    it('renders destructive color', () => {
      render(<Text color="destructive">Error</Text>);
      expect(screen.getByText('Error')).toHaveClass('text-destructive');
    });

    it('renders subtle-50 color', () => {
      render(<Text color="subtle-50">Subtle</Text>);
      expect(screen.getByText('Subtle')).toHaveClass('text-foreground/50');
    });

    it('renders subtle-60 color', () => {
      render(<Text color="subtle-60">Subtle60</Text>);
      expect(screen.getByText('Subtle60')).toHaveClass('text-foreground/60');
    });

    it('renders subtle-70 color', () => {
      render(<Text color="subtle-70">Subtle70</Text>);
      expect(screen.getByText('Subtle70')).toHaveClass('text-foreground/70');
    });
  });

  describe('weight variants', () => {
    it('renders normal weight by default', () => {
      render(<Text>Normal</Text>);
      expect(screen.getByText('Normal')).toHaveClass('font-normal');
    });

    it('renders medium weight', () => {
      render(<Text weight="medium">Medium</Text>);
      expect(screen.getByText('Medium')).toHaveClass('font-medium');
    });

    it('renders semibold weight', () => {
      render(<Text weight="semibold">Semibold</Text>);
      expect(screen.getByText('Semibold')).toHaveClass('font-semibold');
    });
  });

  describe('combined props', () => {
    it('combines size and color', () => {
      render(
        <Text size="sm" color="muted">
          Combined
        </Text>,
      );
      const text = screen.getByText('Combined');
      expect(text).toHaveClass('text-sm');
      expect(text).toHaveClass('text-muted-foreground');
    });

    it('combines all variants', () => {
      render(
        <Text size="lg" color="primary" weight="semibold">
          All variants
        </Text>,
      );
      const text = screen.getByText('All variants');
      expect(text).toHaveClass('text-lg');
      expect(text).toHaveClass('text-primary');
      expect(text).toHaveClass('font-semibold');
    });
  });

  describe('role variants', () => {
    it('body keeps the default classes', () => {
      render(<Text variant="body">Body</Text>);
      const text = screen.getByText('Body');
      expect(text.tagName).toBe('SPAN');
      expect(text).toHaveClass('text-base', 'text-foreground', 'font-normal');
    });

    it('eyebrow renders the muted label role without uppercase or default body classes', () => {
      render(<Text variant="eyebrow">Eyebrow</Text>);
      const text = screen.getByText('Eyebrow');
      expect(text.tagName).toBe('SPAN');
      expect(text).toHaveClass(
        'text-xs',
        'font-medium',
        'text-muted-foreground',
      );
      expect(text).not.toHaveClass('uppercase');
      expect(text).not.toHaveClass('tracking-label');
      expect(text).not.toHaveClass('text-base');
      expect(text).not.toHaveClass('text-foreground');
      expect(text).not.toHaveClass('font-normal');
    });

    it.each([
      ['primary', 'text-primary'],
      ['gray-800', 'text-gray-800'],
      ['inherit', 'text-inherit'],
      ['success', 'text-success'],
      ['warning', 'text-warning'],
    ] as const)('eyebrow takes the %s tone', (color, className) => {
      render(
        <Text color={color} variant="eyebrow">
          Toned
        </Text>,
      );
      const text = screen.getByText('Toned');
      expect(text).toHaveClass(className, 'text-xs', 'font-medium');
      expect(text).not.toHaveClass('text-muted-foreground');
      expect(text).not.toHaveClass('uppercase');
    });

    it('lede renders a paragraph with the reading scale', () => {
      render(<Text variant="lede">Lede</Text>);
      const text = screen.getByText('Lede');
      expect(text.tagName).toBe('P');
      expect(text).toHaveClass(
        'text-base',
        'leading-7',
        'md:text-lg',
        'text-muted-foreground',
        'text-pretty',
      );
      expect(text).not.toHaveClass('text-foreground');
      expect(text).not.toHaveClass('font-normal');
    });

    it('meta renders the small metadata role', () => {
      render(<Text variant="meta">Meta</Text>);
      const text = screen.getByText('Meta');
      expect(text).toHaveClass('text-xs', 'leading-4', 'text-gray-800');
      expect(text).not.toHaveClass('text-base');
      expect(text).not.toHaveClass('text-foreground');
    });

    it('explicit color, size and weight override the role', () => {
      render(
        <Text color="muted" size="sm" variant="eyebrow" weight="semibold">
          Override
        </Text>,
      );
      const text = screen.getByText('Override');
      expect(text).toHaveClass(
        'text-muted-foreground',
        'text-sm',
        'font-semibold',
      );
      expect(text).not.toHaveClass('text-xs');
      expect(text).not.toHaveClass('font-medium');
    });

    it('lets `as` override the role element', () => {
      render(
        <Text as="div" variant="lede">
          Div lede
        </Text>,
      );
      expect(screen.getByText('Div lede').tagName).toBe('DIV');
    });
  });

  describe('HTML attributes', () => {
    it('forwards id attribute', () => {
      render(<Text id="my-text">Text</Text>);
      expect(screen.getByText('Text')).toHaveAttribute('id', 'my-text');
    });

    it('forwards data attributes', () => {
      render(<Text data-testid="custom-text">Text</Text>);
      expect(screen.getByTestId('custom-text')).toBeInTheDocument();
    });

    it('forwards aria attributes', () => {
      render(<Text aria-label="Descriptive text">Text</Text>);
      expect(screen.getByText('Text')).toHaveAttribute(
        'aria-label',
        'Descriptive text',
      );
    });
  });

  describe('ref forwarding', () => {
    it('forwards ref to element', () => {
      const ref = vi.fn();
      render(<Text ref={ref}>Text</Text>);
      expect(ref).toHaveBeenCalled();
    });
  });
});
