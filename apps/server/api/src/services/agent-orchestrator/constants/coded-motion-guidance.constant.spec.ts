import { AgentOrchestratorContextService } from '@api/services/agent-orchestrator/agent-orchestrator-context.service';
import { CODED_MOTION_PROMPT_LINE } from '@api/services/agent-orchestrator/constants/coded-motion-guidance.constant';

// Reworded on purpose: the prompt must take its coded-motion line from the
// shared constant. A second copy would stop matching after an edit, and an
// agent without a renderer would keep offering coded motion.
vi.mock(
  '@api/services/agent-orchestrator/constants/coded-motion-guidance.constant',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/services/agent-orchestrator/constants/coded-motion-guidance.constant')
    >()),
    CODED_MOTION_PROMPT_LINE: {
      available: '- Reworded: coded motion can be rendered.',
      unavailable: '- Reworded: coded motion cannot be rendered.',
    },
  }),
);

const renderSystemPrompt = (isCodedMotionAvailable: boolean) =>
  AgentOrchestratorContextService.prototype.renderSystemPrompt(
    undefined,
    undefined,
    isCodedMotionAvailable,
  );

describe('coded-motion line of the system prompt', () => {
  it('follows the shared wording while the renderer is available', () => {
    const prompt = renderSystemPrompt(true);

    expect(prompt).toContain(CODED_MOTION_PROMPT_LINE.available);
    expect(prompt).not.toContain('generate_visual_code');
  });

  it('withdraws the offer while the renderer is unavailable', () => {
    const prompt = renderSystemPrompt(false);

    expect(prompt).toContain(CODED_MOTION_PROMPT_LINE.unavailable);
    expect(prompt).not.toContain(CODED_MOTION_PROMPT_LINE.available);
    expect(prompt).not.toContain('generate_visual_code');
  });
});
