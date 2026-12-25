import { ByokProvider } from '@genfeedai/contracts';

/**
 * Provider display metadata. Keep descriptions capability-focused — never list
 * individual model versions here because model catalogs change frequently.
 */
export const BYOK_PROVIDER_LABELS: Record<
  ByokProvider,
  {
    label: string;
    description: string;
    docsUrl: string;
    requiresSecret?: boolean;
    supportsOAuth?: boolean;
  }
> = {
  [ByokProvider.ANTHROPIC]: {
    description: 'Text and reasoning language models',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    label: 'Anthropic',
  },
  [ByokProvider.OPENAI]: {
    description: 'Language, image, audio, and video models',
    docsUrl: 'https://platform.openai.com/api-keys',
    label: 'OpenAI',
    supportsOAuth: true,
  },
  [ByokProvider.OPENROUTER]: {
    description: 'Unified API gateway for language models',
    docsUrl: 'https://openrouter.ai/keys',
    label: 'OpenRouter',
  },
  [ByokProvider.ELEVENLABS]: {
    description: 'Voice generation and cloning',
    docsUrl: 'https://elevenlabs.io/app/settings/api-keys',
    label: 'ElevenLabs',
  },
  [ByokProvider.REPLICATE]: {
    description: 'Hosted open-source image, video, and audio models',
    docsUrl: 'https://replicate.com/account/api-tokens',
    label: 'Replicate',
  },
  [ByokProvider.CRUN]: {
    description: 'Image and video generation',
    docsUrl: 'https://crun.ai/user-api-key',
    label: 'Crun',
  },
  [ByokProvider.FAL]: {
    description: 'Hosted image, video, and audio models',
    docsUrl: 'https://fal.ai/dashboard/keys',
    label: 'fal.ai',
  },
  [ByokProvider.ARGIL]: {
    description: 'AI avatar video generation',
    docsUrl: 'https://app.argil.ai',
    label: 'Argil',
  },
  [ByokProvider.HEYGEN]: {
    description: 'Avatar video and voice generation',
    docsUrl: 'https://app.heygen.com/settings',
    label: 'HeyGen',
  },
  [ByokProvider.HEDRA]: {
    description: 'Talking avatar and character video generation',
    docsUrl: 'https://www.hedra.com/settings',
    label: 'Hedra',
  },
  [ByokProvider.KLINGAI]: {
    description: 'Video and image generation',
    docsUrl: 'https://klingai.com',
    label: 'Kling AI',
    requiresSecret: true,
  },
  [ByokProvider.LEONARDOAI]: {
    description: 'Image and asset generation',
    docsUrl: 'https://app.leonardo.ai/api-access',
    label: 'Leonardo.AI',
  },
  [ByokProvider.HIGGSFIELD]: {
    description: 'Cinematic video and image generation',
    docsUrl: 'https://docs.higgsfield.ai',
    label: 'Higgsfield',
    requiresSecret: true,
  },
  [ByokProvider.APIFY]: {
    description: 'Social data scraping and ingestion',
    docsUrl: 'https://console.apify.com/account/integrations',
    label: 'Apify',
  },
  [ByokProvider.VEXQO]: {
    description: 'Meta Ad Library research and analytics',
    docsUrl: 'https://vexqo.dev/meta-ad-library-api/',
    label: 'Vexqo',
  },
  [ByokProvider.GOOGLE]: {
    description: 'Language, image, and video models',
    docsUrl: 'https://aistudio.google.com/apikey',
    label: 'Google Gemini API',
  },
  [ByokProvider.XAI]: {
    description: 'Language, image, and video models',
    docsUrl: 'https://console.x.ai',
    label: 'xAI',
  },
  [ByokProvider.BFL]: {
    description: 'Image generation and editing',
    docsUrl: 'https://api.bfl.ai',
    label: 'Black Forest Labs',
  },
  [ByokProvider.RUNWAY]: {
    description: 'Video generation and editing',
    docsUrl: 'https://dev.runwayml.com',
    label: 'Runway',
  },
  [ByokProvider.FLIQ]: {
    description: 'Image and video generation',
    docsUrl: 'https://letsfliq.com/docs',
    label: 'Fliq',
  },
  [ByokProvider.VOYAGER]: {
    description: 'Image and video generation',
    docsUrl: 'https://api.voyager.so/v1/openapi.json',
    label: 'Voyager',
  },
};
