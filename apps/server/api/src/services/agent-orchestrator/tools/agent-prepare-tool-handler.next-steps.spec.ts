import { AgentPrepareToolHandler } from '@api/services/agent-orchestrator/tools/agent-prepare-tool-handler.service';
import { requireUiAction } from '@api-test/helpers/agent-ui-action';
import type {
  AgentNextStepOption,
  AgentUiAction,
} from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';

type PrepareHandlerCtor = ConstructorParameters<typeof AgentPrepareToolHandler>;

function createHandler(): AgentPrepareToolHandler {
  // suggestNextSteps is pure formatting — it touches none of the injected
  // services, so the constructor deps stay unused stubs here.
  return new AgentPrepareToolHandler(
    {} as PrepareHandlerCtor[0],
    {} as PrepareHandlerCtor[1],
    {} as PrepareHandlerCtor[2],
    { isAvailable: async () => true } as never,
    { refusal: async () => null } as never,
  );
}

function readSteps(result: {
  nextActions?: AgentUiAction[];
}): AgentNextStepOption[] {
  return requireUiAction(result.nextActions, 'next_steps_card').nextSteps;
}

describe('AgentPrepareToolHandler.suggestNextSteps', () => {
  it('gives a destination step a navigation CTA on the owning page', () => {
    const result = createHandler().suggestNextSteps({
      steps: [{ destination: 'brand_settings', title: 'Brand setup' }],
    });

    expect(result.success).toBe(true);
    expect(readSteps(result)).toEqual([
      {
        ctas: [
          {
            href: '/agent?settings=organization%2Fbrands',
            label: 'Open brand settings',
          },
        ],
        description: undefined,
        id: 'next-step-1-brand_settings',
        title: 'Brand setup',
      },
    ]);
  });

  it('offers both the page and an in-conversation follow-up when the model supplies a prompt', () => {
    const result = createHandler().suggestNextSteps({
      prompt: 'Where would you like to start?',
      steps: [
        {
          description: 'Publish and schedule from Genfeed.',
          destination: 'connect_accounts',
          prompt: 'Walk me through connecting my first account.',
          title: 'Connect a social account',
        },
      ],
    });

    expect(readSteps(result)[0]?.ctas).toEqual([
      {
        action: 'send_prompt',
        label: 'Start',
        payload: { prompt: 'Walk me through connecting my first account.' },
      },
      { href: '/agent?settings=brand%2Faccounts', label: 'Open connections' },
    ]);
    expect(result.nextActions?.[0]?.type).toBe('next_steps_card');
  });

  it('keeps a prompt-only step as an in-conversation continuation', () => {
    const result = createHandler().suggestNextSteps({
      steps: [{ prompt: 'Draft three post ideas.', title: 'Draft some posts' }],
    });

    expect(readSteps(result)[0]?.ctas).toEqual([
      {
        action: 'send_prompt',
        label: 'Start',
        payload: { prompt: 'Draft three post ideas.' },
      },
    ]);
  });

  it('fails a mixed batch instead of silently dropping the non-actionable step', () => {
    // A title-only step used to be filtered out while the rest succeeded, so
    // the user never saw every choice the model selected. The whole call must
    // fail loudly so the model can fix the step and retry.
    const result = createHandler().suggestNextSteps({
      steps: [
        { title: 'Think about it' },
        { destination: 'billing', title: 'Billing' },
      ],
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('step 1');
    expect(result.error).toContain('not actionable');
    expect(result.nextActions).toBeUndefined();
  });

  it('names every non-actionable step position in the error', () => {
    const result = createHandler().suggestNextSteps({
      steps: [
        { title: 'Think about it' },
        { destination: 'billing', title: 'Billing' },
        { title: 'Sleep on it' },
      ],
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('steps 1, 3');
  });

  it('rejects an unknown destination key rather than inventing a URL', () => {
    const result = createHandler().suggestNextSteps({
      steps: [{ destination: '/made/up/route', title: 'Somewhere' }],
    });

    expect(result.success).toBe(false);
    expect(result.nextActions).toBeUndefined();
  });

  it('keeps a step with an unknown destination when its prompt is still actionable', () => {
    const result = createHandler().suggestNextSteps({
      steps: [
        {
          destination: '/made/up/route',
          prompt: 'Do it in the conversation.',
          title: 'Somewhere',
        },
      ],
    });

    expect(result.success).toBe(true);
    expect(readSteps(result)[0]?.ctas).toEqual([
      {
        action: 'send_prompt',
        label: 'Start',
        payload: { prompt: 'Do it in the conversation.' },
      },
    ]);
  });

  it('fails when no step is actionable', () => {
    const result = createHandler().suggestNextSteps({ steps: [] });

    expect(result.success).toBe(false);
    expect(result.error).toContain('at least one entry');
  });
});
