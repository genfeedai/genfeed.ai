// @vitest-environment jsdom
'use client';

import type { Skill } from '@services/content/skills.service';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import SkillsTable from './skills-table';

const skillsFixture: Skill[] = [
  {
    channels: ['youtube', 'linkedin'],
    defaultInstructions: 'Base instructions',
    description: 'Sets up long-form creator scripts.',
    id: 'skill-1',
    isBuiltIn: true,
    isEnabled: true,
    modalities: ['text'],
    name: 'YouTube Script Setup',
    organization: null,
    requiredProviders: ['openai'],
    slug: 'youtube-script-setup',
    source: 'built_in',
    status: 'published',
    workflowStage: 'creation',
  } as Skill,
];

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  const translate = translateFromCatalog('common.settings.skills');

  return { useTranslations: () => translate };
});

describe('SkillsTable', () => {
  it('renders skill rows with source, modality and stage badges', () => {
    render(
      <SkillsTable
        enabledSlugs={['youtube-script-setup']}
        isFiltered={false}
        isLoading={false}
        pendingSlugs={new Set()}
        onSkillSelect={vi.fn()}
        onToggleSkill={vi.fn()}
        skills={skillsFixture}
      />,
    );

    expect(screen.getByText('YouTube Script Setup')).toBeVisible();
    expect(screen.getByText(/built in/i)).toBeInTheDocument();
    expect(screen.getByText('creation')).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: 'Enable YouTube Script Setup' }),
    ).toBeChecked();
  });

  it('only blames the filters for an empty table when one is on', () => {
    const props = {
      enabledSlugs: [],
      isLoading: false,
      onSkillSelect: vi.fn(),
      onToggleSkill: vi.fn(),
      pendingSlugs: new Set<string>(),
      skills: [],
    };
    const { rerender } = render(<SkillsTable {...props} isFiltered={false} />);
    expect(screen.getByText(/^No skills yet\./)).toBeVisible();

    rerender(<SkillsTable {...props} isFiltered />);
    expect(
      screen.getByText('No skills match the current filters.'),
    ).toBeVisible();
  });

  it('marks a desktop skill Desktop and a skill without a value Web', () => {
    render(
      <SkillsTable
        enabledSlugs={[]}
        isFiltered={false}
        isLoading={false}
        pendingSlugs={new Set()}
        onSkillSelect={vi.fn()}
        onToggleSkill={vi.fn()}
        skills={[
          ...skillsFixture,
          {
            ...skillsFixture[0],
            id: 'skill-2',
            name: 'Motion Video',
            runsOn: 'desktop',
            slug: 'motion-video',
          } as Skill,
        ]}
      />,
    );

    expect(screen.getByRole('columnheader', { name: 'Runs on' })).toBeVisible();
    expect(screen.getByText('Web')).toBeVisible();
    expect(screen.getByText('Desktop')).toBeVisible();
  });

  it('calls onSkillSelect when a row is clicked', () => {
    const onSkillSelect = vi.fn();
    render(
      <SkillsTable
        enabledSlugs={[]}
        isFiltered={false}
        isLoading={false}
        pendingSlugs={new Set()}
        onSkillSelect={onSkillSelect}
        onToggleSkill={vi.fn()}
        skills={skillsFixture}
      />,
    );

    fireEvent.click(screen.getByText('YouTube Script Setup'));

    expect(onSkillSelect).toHaveBeenCalledWith('skill-1');
  });

  it('calls onToggleSkill without triggering row selection', () => {
    const onSkillSelect = vi.fn();
    const onToggleSkill = vi.fn();
    render(
      <SkillsTable
        enabledSlugs={[]}
        isFiltered={false}
        isLoading={false}
        pendingSlugs={new Set()}
        onSkillSelect={onSkillSelect}
        onToggleSkill={onToggleSkill}
        skills={skillsFixture}
      />,
    );

    fireEvent.click(
      screen.getByRole('switch', { name: 'Enable YouTube Script Setup' }),
    );

    expect(onToggleSkill).toHaveBeenCalledWith('youtube-script-setup');
    expect(onSkillSelect).not.toHaveBeenCalled();
  });
});
