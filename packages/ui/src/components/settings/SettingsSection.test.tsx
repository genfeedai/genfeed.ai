import { render, screen, within } from '@testing-library/react';
import { Input } from '@ui/primitives/input';
import { Textarea } from '@ui/primitives/textarea';
import { describe, expect, it } from 'vitest';
import SettingsRow from './SettingsRow';
import SettingsSection from './SettingsSection';

describe('SettingsSection', () => {
  it('names its region with the title and lists its rows without a surface', () => {
    render(
      <SettingsSection title="Appearance" description="How the app looks">
        <SettingsRow label="Theme" htmlFor="theme">
          <Input id="theme" />
        </SettingsRow>
      </SettingsSection>,
    );

    const region = screen.getByRole('region', { name: 'Appearance' });
    expect(within(region).getByText('How the app looks')).toBeTruthy();
    expect(within(region).getByLabelText('Theme')).toBeTruthy();
    expect(region.className).not.toMatch(/\b(border|bg-)/);
  });

  it('renders the action beside the title', () => {
    render(
      <SettingsSection action={<span>Saved</span>} title="Rail">
        <SettingsRow label="Reset">
          <span>control</span>
        </SettingsRow>
      </SettingsSection>,
    );

    expect(screen.getByText('Saved')).toBeTruthy();
  });
});

describe('SettingsRow', () => {
  it('labels the control it points at', () => {
    render(
      <SettingsRow description="Shown in the app" htmlFor="name" label="Name">
        <Input id="name" />
      </SettingsRow>,
    );

    expect(screen.getByLabelText('Name')).toBeTruthy();
    expect(screen.getByText('Shown in the app')).toBeTruthy();
  });

  it('shows an error under the control as an alert', () => {
    render(
      <SettingsRow error="Too low" htmlFor="cap" label="Cap">
        <Input id="cap" />
      </SettingsRow>,
    );

    expect(screen.getByRole('alert').textContent).toBe('Too low');
  });

  it('stacks the control under the label when it is wide', () => {
    const { container } = render(
      <SettingsRow isStacked label="Prompt">
        <Textarea aria-label="Prompt text" />
      </SettingsRow>,
    );

    expect((container.firstChild as HTMLElement).className).not.toContain(
      'sm:grid-cols',
    );
  });
});
