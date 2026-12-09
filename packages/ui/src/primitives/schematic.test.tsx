// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import {
  Schematic,
  SchematicConnector,
  SchematicNode,
} from '@ui/primitives/schematic';
import { describe, expect, it } from 'vitest';

describe('Schematic', () => {
  it('renders a dot-grid canvas drawn in the border token', () => {
    render(<Schematic data-testid="schematic">nodes</Schematic>);

    const schematic = screen.getByTestId('schematic');
    expect(schematic).toHaveClass('relative', 'bg-background', 'p-6');
    expect(schematic.className).toContain('hsl(var(--border))');
  });

  it.each([
    ['none', 'p-0'],
    ['sm', 'p-4'],
    ['lg', 'p-8'],
  ] as const)('maps padding=%s to %s', (padding, className) => {
    render(
      <Schematic data-testid="schematic" padding={padding}>
        nodes
      </Schematic>,
    );

    expect(screen.getByTestId('schematic')).toHaveClass(className);
  });
});

describe('SchematicNode', () => {
  it('uses the default card surface', () => {
    render(<SchematicNode>Prompt</SchematicNode>);

    const node = screen.getByText('Prompt');
    expect(node.tagName).toBe('DIV');
    expect(node).toHaveClass(
      'relative',
      'rounded-card',
      'shadow-border',
      'bg-card',
      'p-3',
    );
    expect(node).not.toHaveClass('shadow-border-strong');
  });

  it('marks the active node with the strong ring', () => {
    render(<SchematicNode isActive>Render</SchematicNode>);

    const node = screen.getByText('Render');
    expect(node).toHaveClass('shadow-border-strong');
    expect(node).toHaveAttribute('data-active', 'true');
  });

  it('renders a custom element', () => {
    render(<SchematicNode as="li">Publish</SchematicNode>);

    expect(screen.getByText('Publish').tagName).toBe('LI');
  });
});

describe('SchematicConnector', () => {
  it('is a decorative horizontal wire with two r=2.5 endpoint dots', () => {
    const { container } = render(<SchematicConnector />);

    const connector = container.querySelector(
      '[data-slot="schematic-connector"]',
    );
    expect(connector).toHaveAttribute('aria-hidden', 'true');
    expect(connector).toHaveAttribute('data-orientation', 'horizontal');
    expect(connector).toHaveClass('w-full', 'stroke-border-strong');
    expect(connector).not.toHaveClass('stroke-foreground');

    const line = container.querySelector('line');
    expect(line).toHaveAttribute('stroke-width', '1');
    expect(line).toHaveAttribute('y1', '50%');
    expect(line).toHaveAttribute('y2', '50%');
    expect(line).not.toHaveAttribute('stroke-dasharray');

    const dots = container.querySelectorAll('circle');
    expect(dots).toHaveLength(2);
    for (const dot of dots) {
      expect(dot).toHaveAttribute('r', '2.5');
    }
  });

  it('draws the active path in the foreground colour', () => {
    const { container } = render(<SchematicConnector isActive />);

    const connector = container.querySelector(
      '[data-slot="schematic-connector"]',
    );
    expect(connector).toHaveClass('stroke-foreground', 'text-foreground');
    expect(connector).not.toHaveClass('stroke-border-strong');
  });

  it('dashes the wire when isDashed', () => {
    const { container } = render(<SchematicConnector isDashed />);

    expect(container.querySelector('line')).toHaveAttribute(
      'stroke-dasharray',
      '4 3',
    );
  });

  it('runs vertically', () => {
    const { container } = render(<SchematicConnector orientation="vertical" />);

    const connector = container.querySelector(
      '[data-slot="schematic-connector"]',
    );
    expect(connector).toHaveAttribute('data-orientation', 'vertical');
    expect(connector).toHaveClass('h-full');

    const line = container.querySelector('line');
    expect(line).toHaveAttribute('x1', '50%');
    expect(line).toHaveAttribute('x2', '50%');
  });
});
