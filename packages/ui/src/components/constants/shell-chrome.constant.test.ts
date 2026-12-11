import {
  CONTENT_ICON_CLASS,
  SHELL_CHROME_FOCUS_CLASS,
  SHELL_CONTROL_HEIGHT_CLASS,
  SHELL_ICON_BUTTON_CLASS,
  SHELL_ICON_CLASS,
  SHELL_ICON_SVG_CLASS,
  TOPBAR_CONTROL_GAP_CLASS,
  TOPBAR_ICON_BUTTON_CLASS,
} from '@ui-constants/shell-chrome.constant';
import { describe, expect, it } from 'vitest';

describe('shell-chrome.constant', () => {
  it('exports the chrome (3.5) and content (4) icon tiers', () => {
    expect(SHELL_ICON_CLASS).toContain('size-3.5');
    expect(CONTENT_ICON_CLASS).toContain('size-4');
    expect(SHELL_ICON_SVG_CLASS).toContain('[&_svg]:size-3.5');
    expect(SHELL_ICON_BUTTON_CLASS).toContain('size-8');
    expect(SHELL_CONTROL_HEIGHT_CLASS).toBe('h-8');
  });

  it('gives every top bar icon one size and one gap', () => {
    expect(TOPBAR_ICON_BUTTON_CLASS.split(' ')).toContain('size-8');
    expect(TOPBAR_CONTROL_GAP_CLASS).toBe('gap-1');
  });

  it('marks shell chrome focus with a fill, never a ring or the default outline', () => {
    const classes = SHELL_CHROME_FOCUS_CLASS.split(' ');
    expect(classes).toContain('focus-visible:ring-0');
    expect(classes).toContain('focus-visible:ring-offset-0');
    expect(classes).toContain('focus-visible:outline-hidden');
    expect(classes).toContain('focus-visible:bg-accent');
  });
});
