import { describe, expect, it } from 'vitest';
import { isAgentDockRoute, isAgentRoute } from './agent-dock-routes';

describe('agent dock routes', () => {
  it('matches the agent and the pages under it only', () => {
    expect(isAgentRoute('/agent')).toBe(true);
    expect(isAgentRoute('/agent/journey')).toBe(true);
    expect(isAgentRoute('/agents')).toBe(false);
  });

  it('offers Chat where the page does not show the conversation itself', () => {
    expect(isAgentDockRoute('/library')).toBe(true);
    expect(isAgentDockRoute('/agent/journey')).toBe(false);
    expect(isAgentDockRoute('/storyboard/run-1')).toBe(false);
  });
});
