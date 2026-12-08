import { AgentStudioSpecialistSelect } from '@genfeedai/agent/components/AgentStudioSpecialistSelect';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { AgentType } from '@genfeedai/contracts';
import type { IDesktopContentSpecialistDefinition } from '@genfeedai/contracts/desktop';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

const sampleSpecialists: IDesktopContentSpecialistDefinition[] = [
  {
    agentType: AgentType.IMAGE_CREATOR,
    defaultRuntimeKey: 'local/claude-cli',
    defaultWorkflowSlug: 'youtube-thumbnail',
    description: 'Generates bold YouTube thumbnail concepts.',
    name: 'Thumbnail Director',
    outputKind: 'image',
    requiresWorkspaceFolder: false,
    role: 'visual_thumbnail',
    steeringPrompt: 'Focus on visual contrast and readability.',
  },
  {
    agentType: AgentType.VIDEO_CREATOR,
    defaultRuntimeKey: 'local/claude-cli',
    defaultWorkflowSlug: 'video-storyboard',
    description: 'Plans frame-by-frame video storyboards.',
    name: 'Video Storyboard',
    outputKind: 'video',
    requiresWorkspaceFolder: false,
    role: 'video_storyboard',
    steeringPrompt: 'Plan scene pacing and visual continuity.',
  },
];

describe('AgentStudioSpecialistSelect', () => {
  it('updates selectedSpecialistRole in the chat store when a specialist is chosen', async () => {
    const user = userEvent.setup();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);

    render(<AgentStudioSpecialistSelect specialists={sampleSpecialists} />);

    await user.click(screen.getByTestId('studio-specialist-select'));
    await user.click(
      screen.getByRole('option', { name: 'Thumbnail Director' }),
    );
    expect(useAgentChatStore.getState().selectedSpecialistRole).toBe(
      'visual_thumbnail',
    );

    await user.click(screen.getByTestId('studio-specialist-select'));
    await user.click(screen.getByRole('option', { name: 'Auto (Lead)' }));
    expect(useAgentChatStore.getState().selectedSpecialistRole).toBeNull();
  });
});
