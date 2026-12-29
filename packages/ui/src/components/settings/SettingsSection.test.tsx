import { render, screen, within } from '@testing-library/react';
import { Input } from '@ui/primitives/input';
import { Textarea } from '@ui/primitives/textarea';
import { describe, expect, it, vi } from 'vitest';
import SettingsRow from './SettingsRow';
import SettingsSection from './SettingsSection';
import SettingsToggleRow from './SettingsToggleRow';

describe('SettingsSection', () => {
  it('names its region with the title and groups its rows on one surface', () => {
    render(
      <SettingsSection title="Appearance" description="How the app looks">
        <SettingsRow label="Theme" htmlFor="theme">
          <Input id="theme" />
        </SettingsRow>
        <SettingsRow label="Density" htmlFor="density">
          <Input id="density" />
        </SettingsRow>
      </SettingsSection>,
    );

    const region = screen.getByRole('region', { name: 'Appearance' });
    expect(within(region).getByText('How the app looks')).toBeTruthy();
    expect(region.className).not.toMatch(/\b(border|bg-)/);
    const surfaces = region.querySelectorAll('[data-settings-surface]');
    expect(surfaces).toHaveLength(1);
    const surface = surfaces[0] as HTMLElement;
    expect(surface).toHaveClass('divide-y', 'bg-gray-alpha-100');
    expect(within(surface).getByLabelText('Theme')).toBeTruthy();
    expect(within(surface).getByLabelText('Density')).toBeTruthy();
    // The description stays on the page, above the surface.
    expect(surface.textContent).not.toContain('How the app looks');
  });

  it('lays a long list of switches out in two columns on one surface', () => {
    render(
      <SettingsSection columns={2} title="Apps">
        <SettingsToggleRow isChecked label="Editor" onCheckedChange={vi.fn()} />
        <SettingsToggleRow
          isChecked={false}
          label="Ads"
          onCheckedChange={vi.fn()}
        />
      </SettingsSection>,
    );

    const region = screen.getByRole('region', { name: 'Apps' });
    const surfaces = region.querySelectorAll('[data-settings-surface]');
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]?.firstElementChild).toHaveClass('sm:grid-cols-2');
    expect(within(region).getByRole('switch', { name: 'Editor' })).toBeTruthy();
    expect(within(region).getByRole('switch', { name: 'Ads' })).toBeTruthy();
  });

  it('draws no second surface for a section or subsection inside one', () => {
    render(
      <SettingsSection title="Outer">
        <SettingsSection title="Inner">
          <SettingsRow label="Nested" htmlFor="nested">
            <Input id="nested" />
          </SettingsRow>
        </SettingsSection>
        <SettingsSection title="Group" variant="subsection">
          <SettingsRow label="Grouped" htmlFor="grouped">
            <Input id="grouped" />
          </SettingsRow>
        </SettingsSection>
      </SettingsSection>,
    );

    const outer = screen.getByRole('region', { name: 'Outer' });
    expect(outer.querySelectorAll('[data-settings-surface]')).toHaveLength(1);
  });

  it('draws no surface for a subsection on its own', () => {
    render(
      <SettingsSection title="Group" variant="subsection">
        <SettingsRow label="Grouped" htmlFor="grouped">
          <Input id="grouped" />
        </SettingsRow>
      </SettingsSection>,
    );

    const region = screen.getByRole('region', { name: 'Group' });
    expect(region.querySelector('[data-settings-surface]')).toBeNull();
  });

  it('draws no surface when the section has no rows', () => {
    render(<SettingsSection description="Only a note" title="Note" />);

    const region = screen.getByRole('region', { name: 'Note' });
    expect(region.querySelector('[data-settings-surface]')).toBeNull();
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
