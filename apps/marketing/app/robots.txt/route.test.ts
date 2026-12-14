import { describe, expect, it } from 'vitest';
import { GET } from './route';

describe('website robots.txt', () => {
  it('allows agent retrieval while reserving training rights', async () => {
    const response = GET();
    const body = await response.text();

    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(body).toContain(
      'Content-Signal: ai-train=no, search=yes, ai-input=yes',
    );
    expect(body).not.toContain('Claude-Web');
    for (const agent of [
      '*',
      'OAI-SearchBot',
      'ChatGPT-User',
      'Claude-SearchBot',
      'Claude-User',
      'PerplexityBot',
      'Googlebot',
      'bingbot',
    ]) {
      const group = body
        .split('\n\n')
        .find((block) => block.split('\n').includes(`User-agent: ${agent}`));
      expect(group).toContain('Allow: /');
      expect(group).toContain('Disallow: /private/');
    }
    for (const agent of ['GPTBot', 'ClaudeBot', 'CCBot']) {
      expect(
        body
          .split('\n\n')
          .find((block) => block.includes(`User-agent: ${agent}\n`)),
      ).toMatch(/^Disallow: \/$/m);
    }
    expect(body).toContain('Sitemap: https://genfeed.ai/sitemap.xml');
    expect(body).toContain('LLM-Context: https://genfeed.ai/llms.txt');
  });
});
