const ROBOTS_TXT = `User-agent: *
User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: PerplexityBot
User-agent: Googlebot
User-agent: bingbot
Allow: /
Disallow: /private/
Content-Signal: ai-train=no, search=yes, ai-input=yes

User-agent: GPTBot
User-agent: ClaudeBot
User-agent: CCBot
Disallow: /

# Agent index of public pages, including /tools and /vs.
LLM-Context: https://genfeed.ai/llms.txt
Sitemap: https://genfeed.ai/sitemap.xml
`;

export const dynamic = 'force-static';
export const revalidate = false;

export function GET(): Response {
  return new Response(ROBOTS_TXT, {
    headers: {
      'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
}
