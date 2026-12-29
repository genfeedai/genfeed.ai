/** The /mcp page's words. Client-safe: no imports, so the picker can use it. */
export const MCP_PAGE_COPY = {
  addressLabel: 'MCP server address',
  canLede:
    'It reads your brand voice, products, and visuals. Ask it to generate media, draft and publish posts, check results, or run workflows.',
  canTitle: 'What your agent can do',
  channelsLede:
    'Connect each channel once in Genfeed. Your agent never sees your channel passwords or keys. YouTube is available only in the Genfeed app, not to agents.',
  channelsTitle: 'Channels your agent can publish to',
  ctaBody:
    'MCP comes with every plan, and tool calls cost nothing. You pay credits for what the agent generates. Brand setup is free, and you start with $5.',
  ctaTitle: 'Set up your brand and connect',
  draftPrompt:
    'Maison Dune launches a hydrating serum on Friday. Draft an Instagram post for review.',
  draftReply:
    'Drafted in Maison Dune’s voice and saved to Genfeed for your review.',
  examples: [
    {
      ask: 'Draft a launch post for our hydrating serum with a product image.',
      result:
        'A new product image generated from your brand visuals, paired with launch copy in your voice, saved as a draft.',
    },
    {
      ask: 'Create a vertical product video for TikTok and save it as a draft.',
      result:
        'A vertical product video and TikTok post draft built from your product details and visuals, waiting in Genfeed.',
    },
    {
      ask: 'Turn this article into three LinkedIn drafts in our brand voice.',
      result:
        'Three LinkedIn post drafts written in your brand voice, saved in Genfeed until you review them.',
    },
  ],
  h1: 'Connect to the Genfeed MCP server',
  lede: 'Your agent can draft posts, generate images and video, and publish using your brand voice and visuals. It is hosted, with nothing to install.',
  moreAsks: [
    {
      ask: 'Show which published posts performed best last week.',
      result:
        'A summary of how last week’s published posts performed, pulled from your Genfeed workspace.',
    },
    {
      ask: 'Schedule the approved posts across next week.',
      result:
        'Your approved posts scheduled across next week on connected channels in Genfeed, after you confirm in chat.',
    },
    {
      ask: 'Run our saved launch workflow in Genfeed.',
      result:
        'A workflow run in Genfeed, limited to workflows your account may use, with its outputs saved in your workspace.',
    },
  ],
  pickerLabel: 'Choose your agent',
  reviewLede:
    'Drafts wait in Genfeed. Before publishing, the agent must confirm with you in chat, or you can turn on hard-stop settings in Genfeed.',
  reviewPoints: [
    {
      body: 'Posts saved as drafts wait in Genfeed until you review them. Your agent can write copy and attach generated media without scheduling or publishing anything.',
      title: 'Drafts wait in Genfeed',
    },
    {
      body: 'Before scheduling or publishing, the agent has to confirm with you in the chat. Genfeed cannot check that it asked. Beehiiv newsletters always need approval in Genfeed.',
      title: 'Chat confirmation for publishing',
    },
    {
      body: 'Turn on “A person must approve every post” so nothing goes out without approval in Genfeed. Generating media spends credits without asking by default. “Require approval for MCP requests” makes it wait.',
      title: 'Two settings for a hard stop',
    },
  ],
  reviewTitle: 'How review and approval work',
  stepCheck: 'Ask {agent} to show your brands to check the connection.',
  stepSignIn:
    'Sign in to Genfeed in your browser and approve access. No API key to paste.',
} as const;
