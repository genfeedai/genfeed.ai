import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const calendarCss = readFileSync(
  resolve(__dirname, '../../../../../../../../packages/styles/calendar.css'),
  'utf8',
);

describe('calendar.css', () => {
  // FullCalendar v7 hashes its class names, so no `.fc` or `.fc-*` ancestor
  // exists in the DOM. A selector scoped under one matches nothing and leaves
  // the runtime-built event chip unstyled (a viewport-sized channel icon).
  it('does not scope any rule under FullCalendar class names', () => {
    const selectors = calendarCss.replace(/\/\*[\s\S]*?\*\//g, '');

    expect(selectors).not.toMatch(/\.fc(?![\w-]*calendar)[\w-]*/);
  });

  it('sizes the channel icon that is cloned into the event chip', () => {
    expect(calendarCss).toMatch(
      /^\.gen-calendar-event-channels svg\s*\{[^}]*width: 0\.75rem/m,
    );
  });
});

describe('calendar.css slot chip', () => {
  const ruleFor = (selector: string): string => {
    const start = calendarCss.indexOf(`${selector} {`);
    return start < 0
      ? ''
      : calendarCss.slice(start, calendarCss.indexOf('}', start));
  };

  it('fills the slot with the platform color and its readable text color', () => {
    const rule = ruleFor('.gen-calendar-event-host--chip');

    expect(rule).toContain('background: var(--gen-event-color) !important');
    expect(rule).toContain('color: var(--gen-event-foreground) !important');
  });

  it('stripes a failed slot so the failure does not depend on hue', () => {
    expect(
      ruleFor('.gen-calendar-event-host--chip.gen-calendar-event-host--failed'),
    ).toContain('repeating-linear-gradient');
  });

  it('keeps cadence ghosts dashed and uncolored', () => {
    expect(calendarCss).toMatch(
      /gen-calendar-event-host--chip\.gen-calendar-event-host--missing,[\s\S]*?border: 1px dashed/,
    );
  });

  it('shows the status word only where the slot is wide enough', () => {
    expect(calendarCss).toMatch(
      /@container \(min-width: 11rem\)\s*\{\s*\.gen-calendar-event-host--chip \.gen-calendar-event-badge/,
    );
  });

  it('colours the status by meaning: green published, red failed, blue in flight', () => {
    expect(
      ruleFor(
        '.gen-calendar-event-host--chip .gen-calendar-event-badge--success',
      ),
    ).toContain('background: #047857');
    expect(
      ruleFor(
        '.gen-calendar-event-host--chip .gen-calendar-event-badge--danger',
      ),
    ).toContain('background: #dc2626');
    expect(
      ruleFor('.gen-calendar-event-host--chip .gen-calendar-event-badge--info'),
    ).toContain('background: #2563eb');
  });

  it('rings the status in white so it reads on every platform colour', () => {
    expect(
      ruleFor('.gen-calendar-event-host--chip .gen-calendar-event-badge'),
    ).toContain('box-shadow: 0 0 0 1.5px rgb(255 255 255 / 0.92)');
  });
});
