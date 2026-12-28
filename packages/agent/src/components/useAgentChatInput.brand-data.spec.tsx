import { ConversationComposerShellProvider } from '@genfeedai/agent/components/ConversationComposerShellContext';
import { useAgentChatInput } from '@genfeedai/agent/components/useAgentChatInput';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const requests = vi.hoisted(() => [] as string[]);

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ organizationId: 'org-1', settings: null }),
}));
vi.mock('@genfeedai/agent/hooks/use-microphone-input', () => ({
  useMicrophoneInput: () => ({ isListening: false, isTranscribing: false }),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ getToken: vi.fn() }),
}));
vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: async () => 'token',
}));
vi.mock('@services/content/skills.service', () => ({
  SkillsService: {
    getInstance: () => ({
      listSkills: async () => {
        requests.push('skills');
        return [];
      },
    }),
  },
}));

const answer = (name: string) => async () => {
  requests.push(name);
  return [];
};
const apiService = {
  getCharacterMentions: answer('characters'),
  getContentMentions: answer('content'),
  getMentions: answer('credentials'),
  getTeamMentions: answer('team'),
} as unknown as AgentApiService;

function Composer() {
  useAgentChatInput({ apiService, onSend: vi.fn() });
  return null;
}

function shell(canReadBrandData: boolean) {
  return (
    <ConversationComposerShellProvider
      canReadBrandData={canReadBrandData}
      contextLabel="Workspace"
      draftScopeKey={null}
      portalTarget={null}
      shellState="canvas"
    >
      <Composer />
    </ConversationComposerShellProvider>
  );
}

describe('useAgentChatInput brand data', () => {
  it('asks only for the team until the viewer may read brand data', async () => {
    const view = render(shell(false));
    // Loading the skills module is the slowest step, so a request made anyway
    // has been recorded once it is loaded.
    await import('@services/content/skills.service');
    await waitFor(() => expect(requests).toContain('team'));
    expect(requests).toEqual(['team']);

    view.rerender(shell(true));
    await waitFor(() =>
      expect([...requests].sort()).toEqual([
        'characters',
        'content',
        'credentials',
        'skills',
        'team',
      ]),
    );
  });
});
