import { ByokProvider } from '@genfeedai/contracts';

/**
 * Provider chrome only — no model catalogs. Model lists go stale and must not
 * live in this map; the UI shows name + logo + connection status.
 */
export const BYOK_PROVIDER_LABELS: Record<
  ByokProvider,
  {
    label: string;
    /** Kept empty on purpose — do not list models here. */
    description: string;
    docsUrl: string;
    requiresSecret?: boolean;
    supportsOAuth?: boolean;
  }
> = {
  [ByokProvider.ANTHROPIC]: {
    description: '',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    label: 'Anthropic',
  },
  [ByokProvider.OPENAI]: {
    description: '',
    docsUrl: 'https://platform.openai.com/api-keys',
    label: 'OpenAI',
    supportsOAuth: true,
  },
  [ByokProvider.OPENROUTER]: {
    description: '',
    docsUrl: 'https://openrouter.ai/keys',
    label: 'OpenRouter',
  },
  [ByokProvider.ELEVENLABS]: {
    description: '',
    docsUrl: 'https://elevenlabs.io/app/settings/api-keys',
    label: 'ElevenLabs',
  },
  [ByokProvider.REPLICATE]: {
    description: '',
    docsUrl: 'https://replicate.com/account/api-tokens',
    label: 'Replicate',
  },
  [ByokProvider.CRUN]: {
    description: '',
    docsUrl: 'https://crun.ai/user-api-key',
    label: 'Crun',
  },
  [ByokProvider.FAL]: {
    description: '',
    docsUrl: 'https://fal.ai/dashboard/keys',
    label: 'fal.ai',
  },
  [ByokProvider.ARGIL]: {
    description: '',
    docsUrl: 'https://app.argil.ai',
    label: 'Argil',
  },
  [ByokProvider.HEYGEN]: {
    description: '',
    docsUrl: 'https://app.heygen.com/settings',
    label: 'HeyGen',
  },
  [ByokProvider.HEDRA]: {
    description: '',
    docsUrl: 'https://www.hedra.com/settings',
    label: 'Hedra',
  },
  [ByokProvider.KLINGAI]: {
    description: '',
    docsUrl: 'https://klingai.com',
    label: 'Kling AI',
    requiresSecret: true,
  },
  [ByokProvider.LEONARDOAI]: {
    description: '',
    docsUrl: 'https://app.leonardo.ai/api-access',
    label: 'Leonardo.AI',
  },
  [ByokProvider.HIGGSFIELD]: {
    description: '',
    docsUrl: 'https://docs.higgsfield.ai',
    label: 'Higgsfield',
    requiresSecret: true,
  },
  [ByokProvider.APIFY]: {
    description: '',
    docsUrl: 'https://console.apify.com/account/integrations',
    label: 'Apify',
  },
  [ByokProvider.VEXQO]: {
    description: '',
    docsUrl: 'https://vexqo.dev/meta-ad-library-api/',
    label: 'Vexqo',
  },
  [ByokProvider.GOOGLE]: {
    description: '',
    docsUrl: 'https://aistudio.google.com/apikey',
    label: 'Google Gemini API',
  },
  [ByokProvider.XAI]: {
    description: '',
    docsUrl: 'https://console.x.ai',
    label: 'xAI',
  },
  [ByokProvider.BFL]: {
    description: '',
    docsUrl: 'https://api.bfl.ai',
    label: 'Black Forest Labs',
  },
  [ByokProvider.RUNWAY]: {
    description: '',
    docsUrl: 'https://dev.runwayml.com',
    label: 'Runway',
  },
  [ByokProvider.FLIQ]: {
    description: 'Seedance video and Seedream image generation',
    docsUrl: 'https://letsfliq.com/docs',
    label: 'Fliq',
  },
  [ByokProvider.VOYAGER]: {
    description: '',
    docsUrl: 'https://api.voyager.so/v1/openapi.json',
    label: 'Voyager',
  },
};
