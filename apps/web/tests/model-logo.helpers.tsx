import { getModelBrandIcon } from '@genfeedai/helpers/ui/icons/model-brand-icon';
import { render } from '@testing-library/react';
import { expect } from 'vitest';

/** The shapes a mark is drawn with, whatever its size and gradient ids. */
function shapesOf(svg: SVGElement | null): string {
  return [...(svg?.querySelectorAll('path') ?? [])]
    .map((path) => path.getAttribute('d'))
    .join(' ');
}

/** Expects the element to draw the brand mark registered under `iconKey`. */
export function expectModelLogo(element: HTMLElement, iconKey: string): void {
  const Icon = getModelBrandIcon(iconKey);
  if (!Icon) {
    throw new Error(`No icon for ${iconKey}`);
  }
  const { container, unmount } = render(<Icon />);
  const mark = shapesOf(container.querySelector('svg'));
  unmount();

  expect(mark).not.toBe('');
  expect([...element.querySelectorAll('svg')].map(shapesOf)).toContain(mark);
}
