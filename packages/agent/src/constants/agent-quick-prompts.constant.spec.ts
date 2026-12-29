import { PLAN_TODAYS_TWEETS_PROMPT } from '@genfeedai/agent/constants/agent-quick-prompts.constant';
import { describe, expect, it } from 'vitest';

describe('PLAN_TODAYS_TWEETS_PROMPT', () => {
  it('lets each stand-alone post run as long as its idea needs', () => {
    expect(PLAN_TODAYS_TWEETS_PROMPT).toContain('as long as each idea needs');
    expect(PLAN_TODAYS_TWEETS_PROMPT).not.toContain('280');
  });
});
