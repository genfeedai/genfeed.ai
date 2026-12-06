// @vitest-environment jsdom
'use client';

import type { Skill } from '@services/content/skills.service';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SkillTerminalDialog from './skill-terminal-dialog';

const terminal = vi.hoisted(() => ({
  bridge: null as unknown,
  launches: [] as Array<{ kind: string; prompt: string }>,
}));

vi.mock('@/lib/desktop/runtime', () => ({
  getDesktopBridge: () => terminal.bridge,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  const translate = translateFromCatalog('common.settings.skills');

  return { useTranslations: () => translate };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ getToken: vi.fn() }),
}));

vi.mock('@genfeedai/agent/components/AgentCliTerminal', () => ({
  AgentCliTerminalBody: () => <div data-testid="terminal-body" />,
  useAgentCliTerminal: (
    _apiService: unknown,
    _authReady: boolean,
    launch: { kind: string; prompt: string },
  ) => {
    terminal.launches.push(launch);
    return {
      containerRef: { current: null },
      isSearchOpen: false,
      searchQuery: '',
      setSearchQuery: vi.fn(),
      toggleSearch: vi.fn(),
    };
  },
}));

const skill = {
  defaultInstructions: 'Render the shot.',
  description: 'Mock up a shot.',
  id: 'skill-1',
  name: 'Three.js Previs',
  slug: 'threejs-previs',
  systemPromptTemplate: 'Render the shot.',
} as Skill;

describe('SkillTerminalDialog', () => {
  beforeEach(() => {
    terminal.launches = [];
    terminal.bridge = null;
  });

  it('opens a claude session on the skill instructions', () => {
    render(<SkillTerminalDialog onClose={vi.fn()} skill={skill} />);

    expect(
      screen.getByRole('dialog', {
        name: 'Run Three.js Previs in the terminal',
      }),
    ).toBeVisible();
    expect(screen.getByTestId('terminal-body')).toBeVisible();
    expect(terminal.launches[0]?.kind).toBe('claude');
    expect(terminal.launches[0]?.prompt).toContain('(threejs-previs)');
    expect(terminal.launches[0]?.prompt).toContain('Render the shot.');
  });

  it('starts no terminal while no skill is chosen', () => {
    render(<SkillTerminalDialog onClose={vi.fn()} skill={null} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(terminal.launches).toEqual([]);
  });

  describe('a skill that names programs', () => {
    const editSkill = {
      ...skill,
      defaultInstructions: 'Cut the clip with ffmpeg, then render with bunx.',
      systemPromptTemplate: 'Cut the clip with ffmpeg, then render with bunx.',
    } as Skill;

    const tool = (
      key: string,
      status: 'found' | 'missing' | 'too-old',
      extra: Record<string, unknown> = {},
    ) => ({
      installCommand: `brew install ${key}`,
      key,
      label: key === 'bun' ? 'Bun' : 'ffmpeg',
      minimumVersion: null,
      path: status === 'missing' ? null : `/usr/local/bin/${key}`,
      status,
      version: status === 'missing' ? null : '1.0',
      ...extra,
    });

    it('stops before the session starts and names the missing program with its install command', async () => {
      terminal.bridge = {
        app: {
          detectEditingTools: vi.fn().mockResolvedValue({
            tools: [tool('ffmpeg', 'missing'), tool('bun', 'found')],
          }),
        },
      };

      render(<SkillTerminalDialog onClose={vi.fn()} skill={editSkill} />);

      const missing = await screen.findByTestId('skill-missing-tool-ffmpeg');
      expect(missing).toHaveTextContent('ffmpeg');
      expect(missing).toHaveTextContent('Not installed');
      expect(missing).toHaveTextContent('brew install ffmpeg');
      expect(screen.queryByTestId('skill-missing-tool-bun')).toBeNull();
      expect(screen.queryByTestId('terminal-body')).toBeNull();
      expect(terminal.launches).toEqual([]);
    });

    it('says how old a too-old program is and what it needs', async () => {
      terminal.bridge = {
        app: {
          detectEditingTools: vi.fn().mockResolvedValue({
            tools: [
              tool('ffmpeg', 'found'),
              tool('bun', 'too-old', { minimumVersion: '1.1', version: '1.0' }),
            ],
          }),
        },
      };

      render(<SkillTerminalDialog onClose={vi.fn()} skill={editSkill} />);

      expect(
        await screen.findByTestId('skill-missing-tool-bun'),
      ).toHaveTextContent('Too old: 1.0 found, 1.1 or newer needed');
    });

    it('opens the session once the check finds what the skill needs', async () => {
      const detectEditingTools = vi
        .fn()
        .mockResolvedValueOnce({ tools: [tool('ffmpeg', 'missing')] })
        .mockResolvedValueOnce({
          tools: [tool('ffmpeg', 'found'), tool('bun', 'found')],
        });
      terminal.bridge = { app: { detectEditingTools } };

      render(<SkillTerminalDialog onClose={vi.fn()} skill={editSkill} />);
      await screen.findByTestId('skill-missing-tools');

      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));

      await waitFor(() =>
        expect(screen.getByTestId('terminal-body')).toBeVisible(),
      );
      // Looking again after an install must not reuse the earlier answer.
      expect(detectEditingTools.mock.calls.map(([force]) => force)).toEqual([
        false,
        true,
      ]);
    });

    it('does not block on a check that failed', async () => {
      terminal.bridge = {
        app: { detectEditingTools: vi.fn().mockRejectedValue(new Error('x')) },
      };

      render(<SkillTerminalDialog onClose={vi.fn()} skill={editSkill} />);

      expect(await screen.findByTestId('terminal-body')).toBeVisible();
    });

    it('opens a skill that names no program without looking', () => {
      const detectEditingTools = vi.fn();
      terminal.bridge = { app: { detectEditingTools } };

      render(<SkillTerminalDialog onClose={vi.fn()} skill={skill} />);

      expect(screen.getByTestId('terminal-body')).toBeVisible();
      expect(detectEditingTools).not.toHaveBeenCalled();
    });
  });
});
