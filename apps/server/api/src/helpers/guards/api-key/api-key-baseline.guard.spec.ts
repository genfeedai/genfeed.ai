import {
  AGENT_SIGNUP_SCOPES,
  PAID_AGENT_SIGNUP_SCOPES,
} from '@api/agent-auth/agent-signup.constants';
import { AgentAuthController } from '@api/agent-auth/controllers/agent-auth.controller';
import { AuthWhoamiController } from '@api/auth/controllers/auth-whoami.controller';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { BrandsController } from '@api/collections/brands/controllers/brands.controller';
import { CredentialsController } from '@api/collections/credentials/controllers/credentials.controller';
import { ImagesController } from '@api/collections/images/controllers/images.controller';
import { ImagesOperationsController } from '@api/collections/images/controllers/operations/images-operations.controller';
import { ImagesUploadsController } from '@api/collections/images/controllers/upload/images-uploads.controller';
import { PostsController } from '@api/collections/posts/controllers/posts.controller';
import { VideosController } from '@api/collections/videos/controllers/videos.controller';
import { McpOperatorAccess } from '@api/endpoints/admin/guards/mcp-operator-access.decorator';
import { Models3dController } from '@api/endpoints/v1/models3d/models3d.controller';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import { MANAGED_API_KEY_SCOPES } from '@api/services/integrations/stripe/stripe.constants';
import {
  ActionOrigin,
  ApiKeyCategory,
  ApiKeyScope,
} from '@genfeedai/contracts';
import {
  AGENT_SIGNUP_API_KEY_KIND,
  API_KEY_SCOPE_PRESETS,
  MCP_CLAUDE_SCOPE_CEILING,
  OPERATOR_API_KEY_ACCESS_METADATA_KEY,
  OPERATOR_API_KEY_KIND,
  PARTNER_API_KEY_KIND,
} from '@genfeedai/contracts/constants';
import {
  type ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

class UndecoratedController {
  route(): void {}

  @ApiKeyReadAccess()
  readAccessRoute(): void {}

  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  videosCreateRoute(): void {}
}

@RequiredScopes(ApiKeyScope.BRANDS_WRITE)
class BrandsWriteController {
  route(): void {}

  @RequiredScopes(ApiKeyScope.BRANDS_READ)
  brandsReadRoute(): void {}
}

class OperatorRoutesController {
  @McpOperatorAccess()
  reviewedRead(): void {}

  @McpOperatorAccess()
  reviewedWrite(): void {}
}

type Handler = (...args: never[]) => unknown;
type ControllerClass = abstract new (...args: never[]) => unknown;

const READ = [...API_KEY_SCOPE_PRESETS.read];
const CONTENT = [...API_KEY_SCOPE_PRESETS.content];
const MCP = [...API_KEY_SCOPE_PRESETS.mcp];
const FULL = [...API_KEY_SCOPE_PRESETS.full];
const CLAUDE = [...MCP_CLAUDE_SCOPE_CEILING];
const MANAGED = [...MANAGED_API_KEY_SCOPES];
const ADMIN = [ApiKeyScope.ADMIN];
const ANALYTICS_ONLY = [ApiKeyScope.ANALYTICS_READ];
const DRAFT_ONLY = [ApiKeyScope.POSTS_DRAFT];
const AGENT_SIGNUP = [...AGENT_SIGNUP_SCOPES];
const PAID_AGENT_SIGNUP = [...PAID_AGENT_SIGNUP_SCOPES];
const INFERENCE_ONLY = [ApiKeyScope.MANAGED_INFERENCE_EXECUTE];
const NO_SCOPES: string[] = [];

const undecorated = UndecoratedController.prototype.route;
const readAccess = UndecoratedController.prototype.readAccessRoute;
const videosCreate = UndecoratedController.prototype.videosCreateRoute;
const classScoped = BrandsWriteController.prototype.route;
const handlerOverride = BrandsWriteController.prototype.brandsReadRoute;
const credentialsPatch = CredentialsController.prototype.update;
const credentialsDelete = CredentialsController.prototype.remove;

function keyWithScopes(
  scopes: string[],
  metadata: Record<string, unknown> | null = null,
): ApiKeyDocument {
  return {
    allowedIps: [],
    category: ApiKeyCategory.GENFEEDAI,
    defaultBrandId: null,
    expiresAt: null,
    id: 'key-1',
    isRevoked: false,
    key: 'hashed',
    metadata,
    organizationId: 'org-1',
    rateLimit: 60,
    scopes,
    userId: 'user-1',
  } as unknown as ApiKeyDocument;
}

function buildGuard(apiKey: ApiKeyDocument): ApiKeyAuthGuard {
  const apiKeysService = {
    canSwitchOrganizations: () => false,
    checkRateLimit: async () => ({
      allowed: true,
      limit: 60,
      retryAfterSeconds: 0,
    }),
    findByKey: async () => apiKey,
    hasScope: ApiKeysService.prototype.hasScope,
    isActiveMember: async () => true,
    isIpAllowed: () => true,
    isMcpOAuthSession: () => false,
    readMcpAccessMode: () => 'standard',
    resolveActionOrigin: () => ActionOrigin.API,
    resolveAnyBrandId: async () => 'brand-1',
    resolveEffectiveOrganizationId: async () => 'org-1',
    resolveValidDefaultBrandId: async () => undefined,
    updateLastUsed: async () => undefined,
  } as unknown as ApiKeysService;

  return new ApiKeyAuthGuard(apiKeysService, new Reflector());
}

function routeContext(
  method: string,
  controller: ControllerClass,
  handler: Handler,
): ExecutionContext {
  const request = {
    connection: { remoteAddress: '203.0.113.7' },
    headers: { authorization: 'Bearer gf_test_key' },
    ip: '203.0.113.7',
    method,
    user: null,
  };

  return {
    getClass: () => controller,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ setHeader: () => undefined }),
    }),
  } as unknown as ExecutionContext;
}

describe('ApiKeyAuthGuard deny-by-default baseline', () => {
  it.each([
    ['read preset', READ, 'GET', UndecoratedController, undecorated],
    ['read preset', READ, 'HEAD', UndecoratedController, undecorated],
    ['read preset', READ, 'POST', UndecoratedController, readAccess],
    [
      'analytics-only key',
      ANALYTICS_ONLY,
      'GET',
      UndecoratedController,
      undecorated,
    ],
    ['draft-only key', DRAFT_ONLY, 'GET', UndecoratedController, undecorated],
    ['draft-only key', DRAFT_ONLY, 'POST', UndecoratedController, undecorated],
    ['content preset', CONTENT, 'POST', UndecoratedController, undecorated],
    ['content preset', CONTENT, 'POST', UndecoratedController, videosCreate],
    ['mcp preset', MCP, 'GET', UndecoratedController, undecorated],
    ['mcp preset', MCP, 'PATCH', UndecoratedController, undecorated],
    ['mcp preset', MCP, 'DELETE', UndecoratedController, undecorated],
    ['claude MCP ceiling', CLAUDE, 'GET', UndecoratedController, undecorated],
    ['claude MCP ceiling', CLAUDE, 'POST', UndecoratedController, undecorated],
    ['full preset', FULL, 'DELETE', UndecoratedController, undecorated],
    ['managed credits key', MANAGED, 'PUT', UndecoratedController, undecorated],
    ['admin key', ADMIN, 'GET', UndecoratedController, undecorated],
    ['admin key', ADMIN, 'DELETE', UndecoratedController, undecorated],
    [
      'brands:read key',
      [ApiKeyScope.BRANDS_READ],
      'GET',
      BrandsWriteController,
      handlerOverride,
    ],
    [
      'brands:write key',
      [ApiKeyScope.BRANDS_WRITE],
      'PATCH',
      BrandsWriteController,
      classScoped,
    ],
    ['full preset', FULL, 'PATCH', CredentialsController, credentialsPatch],
    ['full preset', FULL, 'DELETE', CredentialsController, credentialsDelete],
    ['admin key', ADMIN, 'DELETE', CredentialsController, credentialsDelete],
  ])(
    'allows a %s on %s %#',
    async (_label, scopes, method, controller, handler) => {
      const guard = buildGuard(keyWithScopes(scopes));

      await expect(
        guard.canActivate(routeContext(method, controller, handler)),
      ).resolves.toBe(true);
    },
  );

  it.each([
    ['read preset', READ, 'POST', UndecoratedController, undecorated],
    ['read preset', READ, 'PATCH', UndecoratedController, undecorated],
    ['read preset', READ, 'PUT', UndecoratedController, undecorated],
    ['read preset', READ, 'DELETE', UndecoratedController, undecorated],
    ['read preset', READ, 'POST', UndecoratedController, videosCreate],
    [
      'analytics-only key',
      ANALYTICS_ONLY,
      'DELETE',
      UndecoratedController,
      undecorated,
    ],
    [
      'key without scopes',
      NO_SCOPES,
      'GET',
      UndecoratedController,
      undecorated,
    ],
    [
      'key without scopes',
      NO_SCOPES,
      'POST',
      UndecoratedController,
      readAccess,
    ],
    [
      'managed-inference-only key',
      INFERENCE_ONLY,
      'GET',
      UndecoratedController,
      undecorated,
    ],
    [
      'managed-inference-only key',
      INFERENCE_ONLY,
      'POST',
      UndecoratedController,
      undecorated,
    ],
    ['read preset', READ, 'PATCH', BrandsWriteController, classScoped],
    ['mcp preset', MCP, 'PATCH', BrandsWriteController, classScoped],
    ['read preset', READ, 'PATCH', CredentialsController, credentialsPatch],
    ['read preset', READ, 'DELETE', CredentialsController, credentialsDelete],
    [
      'content preset',
      CONTENT,
      'DELETE',
      CredentialsController,
      credentialsDelete,
    ],
    ['mcp preset', MCP, 'DELETE', CredentialsController, credentialsDelete],
    [
      'managed credits key',
      MANAGED,
      'DELETE',
      CredentialsController,
      credentialsDelete,
    ],
  ])(
    'denies a %s on %s %#',
    async (_label, scopes, method, controller, handler) => {
      const guard = buildGuard(keyWithScopes(scopes));

      await expect(
        guard.canActivate(routeContext(method, controller, handler)),
      ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
    },
  );

  it('denies a read-preset key disconnecting a social credential', async () => {
    const guard = buildGuard(keyWithScopes(READ));

    await expect(
      guard.canActivate(
        routeContext('DELETE', CredentialsController, credentialsDelete),
      ),
    ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
  });

  describe('route-dedicated scopes (#9200)', () => {
    const MODELS3D_READ = [ApiKeyScope.MODELS3D_READ];
    const MODELS3D_WRITE = [
      ApiKeyScope.MODELS3D_READ,
      ApiKeyScope.MODELS3D_WRITE,
    ];

    it.each([
      ['models3d:read', MODELS3D_READ, 'GET'],
      ['models3d:read', MODELS3D_READ, 'HEAD'],
      ['models3d:write', MODELS3D_WRITE, 'GET'],
      ['models3d:write', MODELS3D_WRITE, 'POST'],
      ['models3d:write', MODELS3D_WRITE, 'DELETE'],
    ])(
      'refuses a key limited to %s on %s of a route that names no scope',
      async (_label, scopes, method) => {
        const guard = buildGuard(keyWithScopes(scopes));

        await expect(
          guard.canActivate(
            routeContext(method, UndecoratedController, undecorated),
          ),
        ).rejects.toThrow(
          new UnauthorizedException('Insufficient permissions'),
        );
      },
    );

    it('refuses the same models3d key on a route that names an unrelated scope', async () => {
      const guard = buildGuard(keyWithScopes(MODELS3D_WRITE));

      await expect(
        guard.canActivate(
          routeContext('POST', UndecoratedController, videosCreate),
        ),
      ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
    });

    it.each([
      ['GET', 'get', MODELS3D_READ],
      ['GET', 'file', MODELS3D_READ],
      ['POST', 'create', MODELS3D_WRITE],
      ['POST', 'build', MODELS3D_WRITE],
    ] as const)(
      'still lets a models3d key reach %s Models3dController.%s',
      async (method, handlerName, scopes) => {
        const guard = buildGuard(keyWithScopes([...scopes]));

        await expect(
          guard.canActivate(
            routeContext(
              method,
              Models3dController,
              Models3dController.prototype[handlerName],
            ),
          ),
        ).resolves.toBe(true);
      },
    );

    it('keeps a read-only models3d key off the models3d write routes', async () => {
      const guard = buildGuard(keyWithScopes(MODELS3D_READ));

      await expect(
        guard.canActivate(
          routeContext(
            'POST',
            Models3dController,
            Models3dController.prototype.create,
          ),
        ),
      ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
    });

    it('still lets a models3d scope ride along with a broad scope on undecorated routes', async () => {
      const guard = buildGuard(
        keyWithScopes([...READ, ApiKeyScope.MODELS3D_READ]),
      );

      await expect(
        guard.canActivate(
          routeContext('GET', UndecoratedController, undecorated),
        ),
      ).resolves.toBe(true);
    });
  });

  describe('partner keys', () => {
    const PARTNER = [ApiKeyScope.IMAGES_CREATE, ApiKeyScope.BRANDS_WRITE];
    const partnerKey = (): ApiKeyDocument =>
      keyWithScopes(PARTNER, { kind: PARTNER_API_KEY_KIND });

    it.each([
      ['GET', undecorated],
      ['POST', undecorated],
      ['DELETE', undecorated],
      ['POST', readAccess],
    ])(
      'refuses a partner key on %s of a route without a scope %#',
      async (method, handler) => {
        const guard = buildGuard(partnerKey());

        await expect(
          guard.canActivate(
            routeContext(method, UndecoratedController, handler),
          ),
        ).rejects.toThrow(
          new UnauthorizedException('Insufficient permissions'),
        );
      },
    );

    it('allows a partner key on a route that names a scope it holds', async () => {
      const guard = buildGuard(partnerKey());

      await expect(
        guard.canActivate(
          routeContext('PATCH', BrandsWriteController, classScoped),
        ),
      ).resolves.toBe(true);
    });

    it('refuses a partner key on a route that names a scope it lacks', async () => {
      const guard = buildGuard(partnerKey());

      await expect(
        guard.canActivate(
          routeContext('POST', UndecoratedController, videosCreate),
        ),
      ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
    });

    it('still lets a self-service key with the same scopes read an undecorated route', async () => {
      const guard = buildGuard(keyWithScopes(PARTNER));

      await expect(
        guard.canActivate(
          routeContext('GET', UndecoratedController, undecorated),
        ),
      ).resolves.toBe(true);
    });
  });

  describe('unclaimed agent keys', () => {
    const agentKey = (scopes: string[] = AGENT_SIGNUP): ApiKeyDocument =>
      keyWithScopes(scopes, { kind: AGENT_SIGNUP_API_KEY_KIND });

    it.each([
      ['POST', AgentAuthController, AgentAuthController.prototype.payment],
      ['GET', AuthWhoamiController, AuthWhoamiController.prototype.whoami],
      ['GET', BrandsController, BrandsController.prototype.findOne],
      ['GET', PostsController, PostsController.prototype.findAll],
      ['GET', PostsController, PostsController.prototype.findOne],
      ['POST', PostsController, PostsController.prototype.create],
    ] as const)(
      'opens %s of a route made for it %#',
      async (method, controller, handler) => {
        const context = routeContext(method, controller, handler);

        await expect(buildGuard(agentKey()).canActivate(context)).resolves.toBe(
          true,
        );
        expect(context.switchToHttp().getRequest().user).toMatchObject({
          isUnclaimedAgent: true,
        });
      },
    );

    describe.each([
      [
        'POST /images',
        'POST',
        ImagesOperationsController,
        ImagesOperationsController.prototype.create,
      ],
      [
        'GET /images',
        'GET',
        ImagesController,
        ImagesController.prototype.findAll,
      ],
      [
        'GET /images/:imageId',
        'GET',
        ImagesController,
        ImagesController.prototype.findOne,
      ],
      [
        'POST /images/upload',
        'POST',
        ImagesUploadsController,
        ImagesUploadsController.prototype.upload,
      ],
      [
        'POST /videos',
        'POST',
        VideosController,
        VideosController.prototype.create,
      ],
      [
        'GET /videos',
        'GET',
        VideosController,
        VideosController.prototype.findAll,
      ],
      [
        'GET /videos/:videoId',
        'GET',
        VideosController,
        VideosController.prototype.findOne,
      ],
    ] as const)('%s', (_label, method, controller, handler) => {
      it('opens once the workspace is paid', async () => {
        await expect(
          buildGuard(agentKey(PAID_AGENT_SIGNUP)).canActivate(
            routeContext(method, controller, handler),
          ),
        ).resolves.toBe(true);
      });

      it('stays closed before the payment', async () => {
        await expect(
          buildGuard(agentKey()).canActivate(
            routeContext(method, controller, handler),
          ),
        ).rejects.toThrow(
          new UnauthorizedException('Insufficient permissions'),
        );
      });
    });

    it.each([
      ['GET', UndecoratedController, undecorated],
      [
        'POST',
        ImagesOperationsController,
        ImagesOperationsController.prototype.edit,
      ],
      ['DELETE', VideosController, VideosController.prototype.remove],
      ['GET', BrandsController, BrandsController.prototype.findAll],
      ['POST', UndecoratedController, readAccess],
      ['POST', UndecoratedController, videosCreate],
      ['PATCH', CredentialsController, credentialsPatch],
    ] as const)(
      'refuses %s of any other route, whatever its scopes %#',
      async (method, controller, handler) => {
        await expect(
          buildGuard(agentKey(ADMIN)).canActivate(
            routeContext(method, controller, handler),
          ),
        ).rejects.toThrow('until a person claims the workspace');
      },
    );

    it('still needs the scope of a route made for it', async () => {
      await expect(
        buildGuard(agentKey([ApiKeyScope.BRANDS_READ])).canActivate(
          routeContext(
            'POST',
            PostsController,
            PostsController.prototype.create,
          ),
        ),
      ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
    });

    it('leaves other keys unmarked', async () => {
      const context = routeContext(
        'POST',
        PostsController,
        PostsController.prototype.create,
      );

      await buildGuard(keyWithScopes(DRAFT_ONLY)).canActivate(context);

      expect(context.switchToHttp().getRequest().user).not.toHaveProperty(
        'isUnclaimedAgent',
      );
    });
  });

  describe('operator keys', () => {
    const operatorKey = (
      access: 'read' | 'write' | undefined = 'read',
    ): ApiKeyDocument =>
      keyWithScopes(ADMIN, {
        kind: OPERATOR_API_KEY_KIND,
        ...(access ? { [OPERATOR_API_KEY_ACCESS_METADATA_KEY]: access } : {}),
      });
    const reviewed = OperatorRoutesController.prototype.reviewedRead;

    it('lets an operator key resolve its identity through whoami, as the MCP server does', async () => {
      const guard = buildGuard(operatorKey());

      await expect(
        guard.canActivate(
          routeContext(
            'GET',
            AuthWhoamiController,
            AuthWhoamiController.prototype.whoami,
          ),
        ),
      ).resolves.toBe(true);
    });

    it('lets a read-only operator key read a reviewed operator route', async () => {
      const guard = buildGuard(operatorKey());

      await expect(
        guard.canActivate(
          routeContext('GET', OperatorRoutesController, reviewed),
        ),
      ).resolves.toBe(true);
    });

    it.each(['POST', 'PATCH', 'DELETE'])(
      'refuses a read-only operator key on %s of a reviewed route',
      async (method) => {
        const guard = buildGuard(operatorKey());

        await expect(
          guard.canActivate(
            routeContext(method, OperatorRoutesController, reviewed),
          ),
        ).rejects.toThrow(
          new ForbiddenException('This operator key is read-only'),
        );
      },
    );

    it('treats a key with no access recorded as read-only', async () => {
      const guard = buildGuard(operatorKey(undefined));

      await expect(
        guard.canActivate(
          routeContext('POST', OperatorRoutesController, reviewed),
        ),
      ).rejects.toThrow(
        new ForbiddenException('This operator key is read-only'),
      );
    });

    it.each([
      ['GET', undecorated],
      ['GET', readAccess],
      ['DELETE', undecorated],
    ])(
      'refuses an operator key on %s of a route nobody reviewed for operators %#',
      async (method, handler) => {
        const guard = buildGuard(operatorKey());

        await expect(
          guard.canActivate(
            routeContext(method, UndecoratedController, handler),
          ),
        ).rejects.toThrow(
          new UnauthorizedException(
            'Operator keys reach only the reviewed operator routes',
          ),
        );
      },
    );

    it('still lets an ordinary admin-scope key reach an undecorated route', async () => {
      const guard = buildGuard(keyWithScopes(ADMIN));

      await expect(
        guard.canActivate(
          routeContext('GET', UndecoratedController, undecorated),
        ),
      ).resolves.toBe(true);
    });
  });
});
