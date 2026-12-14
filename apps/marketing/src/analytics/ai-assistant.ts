const assistants = [
  ['ChatGPT', 'chatgpt.com', 'chat.openai.com'],
  ['Claude', 'claude.ai'],
  ['Perplexity', 'perplexity.ai'],
  ['Gemini', 'gemini.google.com'],
  ['Copilot', 'copilot.microsoft.com'],
  ['Grok', 'grok.com'],
] as const;

export function aiAssistant(search: string, referrer: string) {
  const campaign = new URLSearchParams(search)
    .get('utm_source')
    ?.trim()
    .toLowerCase();
  let host = '';
  if (!campaign && referrer) {
    try {
      host = new URL(referrer).hostname;
    } catch {
      return undefined;
    }
  }
  return assistants.find(
    ([name, ...domains]) =>
      campaign === name.toLowerCase() ||
      domains.some(
        (domain) =>
          campaign === domain || host === domain || host.endsWith(`.${domain}`),
      ),
  )?.[0];
}
