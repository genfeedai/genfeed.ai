/**
 * Reading Library assets asks a media or posting scope (#9200). Every kind of
 * key the product issues today keeps its access.
 */

import { PAID_AGENT_SIGNUP_SCOPES } from '@api/agent-auth/agent-signup.constants';
import { AssetsController } from '@api/collections/assets/controllers/assets.controller';
import { CaptionsController } from '@api/collections/captions/controllers/captions.controller';
import { FoldersController } from '@api/collections/folders/controllers/folders.controller';
import { GifsController } from '@api/collections/gifs/controllers/gifs.controller';
import { IngredientGenerationCostController } from '@api/collections/ingredients/controllers/ingredient-generation-cost.controller';
import { IngredientPerceptionController } from '@api/collections/ingredients/controllers/ingredient-perception.controller';
import { IngredientsController } from '@api/collections/ingredients/controllers/ingredients.controller';
import { IngredientsRelationshipsController } from '@api/collections/ingredients/controllers/ingredients-relationships.controller';
import { MusicsController } from '@api/collections/musics/controllers/musics.controller';
import { VoicesController } from '@api/collections/voices/controllers/voices.controller';
import { createScopeBoundaryApp } from '@api/helpers/guards/api-key/api-key-http-app.testing';
import { MANAGED_API_KEY_SCOPES } from '@api/services/integrations/stripe/stripe.constants';
import { MediaDeliveryController } from '@api/services/media-urls/media-delivery.controller';
import {
  API_KEY_SCOPE_PRESETS,
  MCP_CLAUDE_SCOPE_CEILING,
  PARTNER_API_KEY_KIND,
} from '@genfeedai/contracts/constants';

const ROUTES = [
  'GET /assets',
  'GET /assets/:assetId',
  'GET /captions',
  'GET /captions/:captionId',
  'GET /folders/:id',
  'GET /gifs',
  'GET /gifs/:gifId',
  'GET /ingredients/:ingredientId/generation-cost',
  'GET /ingredients/:ingredientId/perception',
  'GET /ingredients/:ingredientId/moderation',
  'GET /ingredients/:ingredientId/stack',
  'GET /ingredients/:ingredientId/children',
  'GET /ingredients/:ingredientId/metadata',
  'GET /ingredients/:ingredientId/lineage/made-from',
  'GET /ingredients/:ingredientId/lineage/used-in',
  'GET /ingredients/:ingredientId/versions',
  'GET /ingredients/:ingredientId/posts',
  'GET /ingredients',
  'GET /ingredients/summary',
  'GET /musics',
  'GET /musics/:id',
  'GET /voices',
  'GET /voices/cloned',
  'GET /ingredients/:id/original-download',
  'POST /ingredients/:id/original-grant',
] as const;

const ISSUED_KEYS: readonly [string, readonly string[]][] = [
  ['read preset', API_KEY_SCOPE_PRESETS.read],
  ['content preset', API_KEY_SCOPE_PRESETS.content],
  ['mcp preset', API_KEY_SCOPE_PRESETS.mcp],
  ['full preset', API_KEY_SCOPE_PRESETS.full],
  ['Claude connector', MCP_CLAUDE_SCOPE_CEILING],
  ['managed credits key', MANAGED_API_KEY_SCOPES],
  ['paid agent workspace', PAID_AGENT_SIGNUP_SCOPES],
  [
    'documented automation key',
    ['videos:read', 'videos:create', 'posts:draft'],
  ],
  [
    'key made without choosing scopes',
    [
      'videos:create',
      'videos:read',
      'images:create',
      'images:read',
      'analytics:read',
    ],
  ],
  ['posting key', ['posts:schedule']],
  ['server-minted admin key', ['admin']],
];

const UNRELATED_KEYS: readonly [string, readonly string[]][] = [
  ['analytics', ['analytics:read']],
  ['credits', ['credits:read']],
  ['ads and accounts', ['ads:read', 'credentials:read']],
  ['brands', ['brands:read', 'brands:write']],
  [
    'prompts and articles',
    ['prompts:read', 'prompts:create', 'articles:read', 'articles:create'],
  ],
];

describe('API key scopes for reading the Library', () => {
  let boundary: Awaited<ReturnType<typeof createScopeBoundaryApp>>;

  /** The routes that did not give this key the expected answer. */
  const exceptions = async (
    expected: 'allowed' | 'refused',
    key: Parameters<typeof boundary.ask>[1],
  ) => {
    const found: string[] = [];
    for (const route of ROUTES) {
      const answer = await boundary.ask(route, key);
      if (answer !== expected) found.push(`${route}: ${answer}`);
    }
    return found;
  };

  beforeAll(async () => {
    boundary = await createScopeBoundaryApp([
      AssetsController,
      CaptionsController,
      FoldersController,
      GifsController,
      IngredientGenerationCostController,
      IngredientPerceptionController,
      IngredientsController,
      IngredientsRelationshipsController,
      MediaDeliveryController,
      MusicsController,
      VoicesController,
    ]);
  });

  // Cloud mode: self-host would let a loopback request through without a key.
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', '1');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(() => boundary.close());

  it.each(ISSUED_KEYS)(
    'keeps every route open to a %s',
    async (_kind, scopes) => {
      expect(await exceptions('allowed', { scopes })).toEqual([]);
    },
  );

  it.each(UNRELATED_KEYS)(
    'refuses a key that holds only %s scopes',
    async (_kind, scopes) => {
      expect(await exceptions('refused', { scopes })).toEqual([]);
    },
  );

  it('stays closed to partner keys, whatever they hold', async () => {
    expect(
      await exceptions('refused', {
        metadata: { kind: PARTNER_API_KEY_KIND },
        scopes: ['images:read', 'images:create', 'videos:read'],
      }),
    ).toEqual([]);
  });
});
