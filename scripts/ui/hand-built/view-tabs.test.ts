import { describe, expect, it } from 'vitest';
import { detectViewTabsViolations } from './view-tabs';

function linesFor(source: string): number[] {
  return detectViewTabsViolations('apps/web/Sample.tsx', source).map(
    (violation) => violation.line,
  );
}

describe('view-tabs guard', () => {
  it.each([
    `<SegmentedControl ariaLabel="Calendar view" options={options} />`,
    `<SegmentedControl ariaLabel={translate('viewAria')} options={options} />`,
    `<SegmentedControl ariaLabel={labels.views} options={options} />`,
    `<SegmentedControl ariaLabel="Analytics period" options={options} />`,
    `<SegmentedControl ariaLabel="Status filter" options={options} />`,
  ])('blocks tabs that switch a view or filter: %s', (element) => {
    expect(linesFor(`export default function A(){return ${element};}`)).toEqual(
      [1],
    );
  });

  it.each([
    `<SegmentedControl ariaLabel={translate('tabs.preview')} options={options} />`,
    `<SegmentedControl ariaLabel="Campaign sections" options={options} />`,
    `<SegmentedControl options={options} />`,
  ])('lets section tabs through: %s', (element) => {
    expect(linesFor(`export default function A(){return ${element};}`)).toEqual(
      [],
    );
  });

  it('honours the escape hatch with a reason', () => {
    expect(
      linesFor(
        [
          'export default function A(){return (',
          '  // ui-guard-allow:view-tabs -- preview frames, not a page view',
          '  <SegmentedControl ariaLabel="Frame view" options={options} />',
          ');}',
        ].join('\n'),
      ),
    ).toEqual([]);
  });
});
