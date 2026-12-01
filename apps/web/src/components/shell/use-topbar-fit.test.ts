import { describe, expect, it } from 'vitest';
import { fitTopbarBreadcrumb } from '@/components/shell/use-topbar-fit';

describe('fitTopbarBreadcrumb', () => {
  it.each([
    // Both sides fit around a centred breadcrumb (300 * 2 + 200 + 48 <= 1200).
    { breadcrumb: 200, leading: 300, row: 1200, trailing: 250, fit: 'center' },
    // Too wide to centre, but the row holds all three (300 + 500 + 200 + 48).
    { breadcrumb: 200, leading: 300, row: 1100, trailing: 500, fit: 'inline' },
    // The switchers and controls need the room.
    { breadcrumb: 200, leading: 300, row: 900, trailing: 500, fit: 'hidden' },
  ] as const)(
    'puts the breadcrumb at $fit in a $row px row',
    ({ fit, ...widths }) => {
      expect(fitTopbarBreadcrumb(widths)).toBe(fit);
    },
  );
});
