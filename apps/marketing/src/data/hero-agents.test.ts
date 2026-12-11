import { describe, expect, it } from 'vitest';
import { getHeroAgents } from './hero-agents';

describe('hero agents', () => {
  it('lists eight agents, the count the headline animation is cut for', () => {
    expect(getHeroAgents()).toHaveLength(8);
  });

  it('lists each mark once, so Codex does not repeat ChatGPT', () => {
    const names = getHeroAgents().map((agent) => agent.name);

    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain('Codex');
  });
});
