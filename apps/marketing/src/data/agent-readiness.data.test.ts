import { createHash } from 'node:crypto';
import { IS_YOUTUBE_OUTLIERS_PAUSED } from '@genfeedai/contracts';
import { buildConnectOnboardingPrompt } from '@genfeedai/helpers/integrations/connect-genfeed.helper';
import { describe, expect, it } from 'vitest';
import { GENFEED_PUBLIC_MCP_URL } from './agent-clients.data';
import {
  AUTH_MARKDOWN,
  buildAgentSkillsIndex,
  buildMcpServerCard,
  getPublishedAgentSkill,
  HOMEPAGE_AGENT_MARKDOWN,
  PUBLISHED_AGENT_SKILL_NAMES,
} from './agent-readiness.data';

describe('agent readiness metadata', () => {
  it('publishes an MCP server card with the canonical remote transport', () => {
    expect(buildMcpServerCard()).toMatchObject({
      protocolVersion: '2025-06-18',
      serverInfo: {
        name: 'genfeed-mcp-server',
        title: 'Genfeed MCP Server',
        version: '1.0.0',
      },
      transport: {
        endpoint: 'https://mcp.genfeed.ai/mcp',
        type: 'streamable-http',
      },
    });
  });

  it('publishes every product skill with a verifiable SHA-256 digest', () => {
    const index = buildAgentSkillsIndex();

    expect(index.$schema).toBe(
      'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
    );
    expect(index.skills).toHaveLength(PUBLISHED_AGENT_SKILL_NAMES.length);

    for (const entry of index.skills) {
      const skill = getPublishedAgentSkill(entry.name);
      expect(skill).not.toBeNull();
      expect(entry.digest).toBe(
        `sha256:${createHash('sha256')
          .update(skill?.content ?? '')
          .digest('hex')}`,
      );
      expect(entry.url).toBe(
        `https://genfeed.ai/.well-known/agent-skills/${entry.name}/SKILL.md`,
      );
    }
  });

  it('provides useful markdown instead of mirroring the HTML shell', () => {
    expect(HOMEPAGE_AGENT_MARKDOWN).toContain('# Genfeed.ai');
    expect(HOMEPAGE_AGENT_MARKDOWN).toContain('https://docs.genfeed.ai');
    expect(HOMEPAGE_AGENT_MARKDOWN).toContain(
      'https://genfeed.ai/.well-known/api-catalog',
    );
    expect(HOMEPAGE_AGENT_MARKDOWN).toContain(
      'https://genfeed.ai/tools/ai-model-selector',
    );
    expect(HOMEPAGE_AGENT_MARKDOWN).toContain(
      'https://genfeed.ai/tools/youtube-clipper',
    );
    expect(HOMEPAGE_AGENT_MARKDOWN).toContain(
      'https://genfeed.ai/tools/youtube-long-form',
    );
    expect(
      HOMEPAGE_AGENT_MARKDOWN.includes(
        'https://genfeed.ai/tools/youtube-outliers',
      ),
    ).toBe(!IS_YOUTUBE_OUTLIERS_PAUSED);
    expect(HOMEPAGE_AGENT_MARKDOWN).toContain('https://genfeed.ai/vs/buffer');
    expect(HOMEPAGE_AGENT_MARKDOWN.match(/## Free tools/g)).toHaveLength(1);
    expect(HOMEPAGE_AGENT_MARKDOWN.match(/## Comparisons/g)).toHaveLength(1);
  });

  it('documents the complete verified-email agent registration ceremony', () => {
    expect(AUTH_MARKDOWN).toContain(
      'POST https://api.genfeed.ai/v1/agent/auth',
    );
    expect(AUTH_MARKDOWN).toContain('identity_assertion');
    expect(AUTH_MARKDOWN).toContain('verified_email');
    expect(AUTH_MARKDOWN).toContain('claim_token');
    expect(AUTH_MARKDOWN).toContain('claim_attempt_token');
    expect(AUTH_MARKDOWN).toContain('/v1/agent/auth/claim/complete');
    expect(AUTH_MARKDOWN).toContain('/v1/agent/auth/revoke');
    expect(AUTH_MARKDOWN).toContain('credential');
  });

  it('documents the section the homepage prompt sends agents to, and when it is closed', () => {
    const section = AUTH_MARKDOWN.split(
      '## Start before the user signs up\n',
    )[1]?.split('\n## ')[0];

    expect(buildConnectOnboardingPrompt(GENFEED_PUBLIC_MCP_URL)).toContain(
      '"Start before the user signs up"',
    );
    expect(section).toContain('anonymous_not_enabled');
    expect(section).toContain('"type": "anonymous"');
    expect(section).toContain('/v1/agent/auth/payment');
    expect(section).toContain('claim_url');
    expect(section).not.toMatch(/credits|weekly/i);
  });
});
