import { describe, expect, it } from 'vitest';
import { findSubbarSlotViolations } from './check-subbar-slots';

const FILE = 'packages/pages/posts/list/posts-list.tsx';

describe('findSubbarSlotViolations', () => {
  it('flags a refresh button inside the controls', () => {
    expect(
      findSubbarSlotViolations(
        FILE,
        'export const a = <Container right={<div><ButtonRefresh /></div>} />;',
      ),
    ).toEqual([
      expect.objectContaining({
        file: FILE,
        line: 1,
        message: expect.stringContaining('`refresh` slot'),
      }),
    ]);
  });

  it('flags a Filters menu in free-form controls', () => {
    expect(
      findSubbarSlotViolations(
        FILE,
        'export const a = <SectionTopbar actions={<FilterMenu facets={[]} />} />;',
      ),
    ).toEqual([
      expect.objectContaining({
        message: expect.stringContaining('outside SubbarControls'),
      }),
    ]);
  });

  it('flags header tabs on a Container without a label', () => {
    expect(
      findSubbarSlotViolations(
        FILE,
        'export const a = <Container headerTabs={{ tabs: [] }} />;',
      ),
    ).toEqual([
      expect.objectContaining({
        message: expect.stringContaining('no `label`'),
      }),
    ]);
    expect(
      findSubbarSlotViolations(
        FILE,
        'export const a = <Container label="Agent" headerTabs={{ tabs: [] }} />;',
      ),
    ).toEqual([]);
  });

  it('accepts a Filters menu and a refresh in their own slots', () => {
    expect(
      findSubbarSlotViolations(
        FILE,
        [
          'export const a = (',
          '  <Container',
          '    refresh={<ButtonRefresh />}',
          '    right={<SubbarControls filters={<FilterMenu facets={[]} />} />}',
          '  />',
          ');',
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('flags a date range picker in the Filters menu or the free-form controls', () => {
    expect(
      findSubbarSlotViolations(
        FILE,
        'export const a = <AdminPageShell filters={<><FilterMenu facets={[]} /><DateRangePicker /></>} />;',
      ),
    ).toEqual([
      expect.objectContaining({
        message: expect.stringContaining('`dateRange` slot'),
      }),
    ]);
    expect(
      findSubbarSlotViolations(
        FILE,
        'export const a = <Container right={<FormDateRangePicker />} />;',
      ),
    ).toEqual([
      expect.objectContaining({
        message: expect.stringContaining('`dateRange` slot'),
      }),
    ]);
  });

  it('accepts a date range picker in the dateRange slot', () => {
    expect(
      findSubbarSlotViolations(
        FILE,
        'export const a = <AdminPageShell dateRange={<DateRangePicker />} />;',
      ),
    ).toEqual([]);
    expect(
      findSubbarSlotViolations(
        FILE,
        'export const a = <Container right={<SubbarControls dateRange={<DateRangePicker />} />} />;',
      ),
    ).toEqual([]);
  });

  it.each([
    ['Select', '<SectionTopbar leading={<div><Select /></div>} />'],
    ['Button', '<Container leading={<><SearchField /><Button /></>} />'],
    ['FilterMenu', '<AdminPageShell search={<FilterMenu facets={[]} />} />'],
  ])('flags a %s in the search row', (control, jsx) => {
    expect(findSubbarSlotViolations(FILE, `export const a = ${jsx};`)).toEqual([
      expect.objectContaining({
        message: expect.stringContaining(`holds a ${control}. That row`),
      }),
    ]);
  });

  it('accepts a search with its filters attached', () => {
    expect(
      findSubbarSlotViolations(
        FILE,
        'export const a = <Container leading={<SearchField><FilterMenu facets={[]} isAttached /></SearchField>} />;',
      ),
    ).toEqual([]);
  });

  it('ignores controls on components that are not subbars', () => {
    expect(
      findSubbarSlotViolations(
        FILE,
        'export const a = <Card actions={<ButtonRefresh />} />;',
      ),
    ).toEqual([]);
  });
});
