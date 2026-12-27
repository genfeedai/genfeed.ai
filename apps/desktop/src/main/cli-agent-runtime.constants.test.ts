import { describe, expect, it } from 'bun:test';
import { BRIEF_AGENT_INSTRUCTION } from '@genfeedai/contracts/constants/brief-versions.constant';
import {
  GENFEED_CONTENT_AGENT_APPS_MAP,
  GENFEED_CONTENT_AGENT_LOCAL_CLI_OVERRIDE,
  GENFEED_CONTENT_AGENT_MISSION,
  GENFEED_CONTENT_AGENT_PROMPT_QUALITY,
} from '@genfeedai/contracts/constants/genfeed-content-agent-prompt.constant';
import { WHAT_WORKED_AGENT_INSTRUCTION } from '@genfeedai/contracts/constants/what-worked.constant';
import { buildDesktopCliAgentSystemPrompt } from './cli-agent-runtime.constants';

describe('buildDesktopCliAgentSystemPrompt', () => {
  const prompt = buildDesktopCliAgentSystemPrompt({
    brandId: 'brand-1',
    organizationId: 'org-1',
    runtimeLabel: 'Claude Code',
    threadId: 'thread-1',
  });

  it('steers local coding CLIs as the Genfeed content creation agent', () => {
    expect(prompt).toContain(GENFEED_CONTENT_AGENT_MISSION);
    expect(prompt).toContain(GENFEED_CONTENT_AGENT_LOCAL_CLI_OVERRIDE);
    expect(prompt).toContain(GENFEED_CONTENT_AGENT_APPS_MAP);
    expect(prompt).toContain(GENFEED_CONTENT_AGENT_PROMPT_QUALITY);
  });

  it('asks for what worked before creating, in the shared words', () => {
    expect(prompt).toContain(WHAT_WORKED_AGENT_INSTRUCTION);
  });

  it('asks for a brief before generating, in the shared words', () => {
    expect(prompt).toContain(BRIEF_AGENT_INSTRUCTION);
  });

  it('keeps the rules numbered in order', () => {
    const numbers = [...prompt.matchAll(/^(\d+)\. /gm)].map((match) =>
      Number(match[1]),
    );
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});
