import { DocsService } from '@api/endpoints/docs/docs.service';
import type { OpenAPIObject } from '@nestjs/swagger';
import { Test, TestingModule } from '@nestjs/testing';

describe('DocsService', () => {
  let service: DocsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [DocsService],
    }).compile();

    service = module.get<DocsService>(DocsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('setOpenApiDocument / getOpenApiDocument', () => {
    it('should return an empty object before any document is set', () => {
      const result = service.getOpenApiDocument();
      expect(result).toEqual({});
    });

    it('should store and return the OpenAPI document', () => {
      const doc: Partial<OpenAPIObject> = {
        info: { title: 'Test API', version: '1.0.0' },
        openapi: '3.0.0',
        paths: {},
      };

      service.setOpenApiDocument(doc as OpenAPIObject);
      const result = service.getOpenApiDocument();

      expect(result).toEqual(doc);
    });

    it('should overwrite a previously set document', () => {
      const firstDoc = {
        info: { title: 'First', version: '1.0.0' },
        openapi: '3.0.0',
        paths: {},
      } as OpenAPIObject;
      const secondDoc = {
        info: { title: 'Second', version: '2.0.0' },
        openapi: '3.1.0',
        paths: {},
      } as OpenAPIObject;

      service.setOpenApiDocument(firstDoc);
      service.setOpenApiDocument(secondDoc);

      const result = service.getOpenApiDocument() as typeof secondDoc;
      expect(result.info.title).toBe('Second');
      expect(result.openapi).toBe('3.1.0');
    });

    it('should preserve components and tags in the stored document', () => {
      const doc = {
        components: { schemas: { User: { type: 'object' } } },
        info: { title: 'Rich API', version: '1.0.0' },
        openapi: '3.0.0',
        paths: { '/users': {} },
        tags: [{ name: 'Users' }],
      } as unknown as OpenAPIObject;

      service.setOpenApiDocument(doc);
      const result = service.getOpenApiDocument() as typeof doc;

      expect(result.components?.schemas?.User).toBeDefined();
      expect(result.tags).toHaveLength(1);
    });

    it('should lazily build and cache the OpenAPI document from a factory', () => {
      const doc = {
        info: { title: 'Lazy API', version: '1.0.0' },
        openapi: '3.0.0',
        paths: {},
      } as OpenAPIObject;
      const factory = vi.fn(() => doc);

      service.setOpenApiDocumentFactory(factory);

      expect(service.getOpenApiDocument()).toBe(doc);
      expect(service.getOpenApiDocument()).toBe(doc);
      expect(factory).toHaveBeenCalledTimes(1);
    });

    it('should clear a lazy factory when a document is set directly', () => {
      const factory = vi.fn(
        () =>
          ({
            info: { title: 'Factory API', version: '1.0.0' },
            openapi: '3.0.0',
            paths: {},
          }) as OpenAPIObject,
      );
      const doc = {
        info: { title: 'Direct API', version: '1.0.0' },
        openapi: '3.0.0',
        paths: {},
      } as OpenAPIObject;

      service.setOpenApiDocumentFactory(factory);
      service.setOpenApiDocument(doc);

      expect(service.getOpenApiDocument()).toBe(doc);
      expect(factory).not.toHaveBeenCalled();
    });
  });

  describe('setGptActionsSpec / getGptActionsSpec', () => {
    it('should return an empty object before any spec is set', () => {
      const result = service.getGptActionsSpec();
      expect(result).toEqual({});
    });

    it('should store and return the GPT Actions spec', () => {
      const spec = {
        info: { title: 'GPT Actions', version: '1.0.0' },
        openapi: '3.1.0',
        paths: {
          '/v1/action': { post: { operationId: 'doAction' } },
        },
      };

      service.setGptActionsSpec(spec);
      const result = service.getGptActionsSpec();

      expect(result).toEqual(spec);
    });

    it('should overwrite a previously set GPT actions spec', () => {
      service.setGptActionsSpec({ version: 'v1' });
      service.setGptActionsSpec({ newKey: true, version: 'v2' });

      const result = service.getGptActionsSpec();
      expect(result).toEqual({ newKey: true, version: 'v2' });
    });

    it('should handle arbitrary key-value pairs in the spec', () => {
      const spec = {
        customField: 'value',
        nested: { deep: { value: 42 } },
        paths: {},
      };

      service.setGptActionsSpec(spec);
      const result = service.getGptActionsSpec() as typeof spec;

      expect(result.customField).toBe('value');
      expect(result.nested.deep.value).toBe(42);
    });
  });
});

describe('DocsService.getPublicOpenApiDocument', () => {
  const buildService = (paths: Record<string, unknown>) => {
    const service = new DocsService();
    service.setOpenApiDocument({
      info: { title: 'API', version: '1.0.0' },
      openapi: '3.0.0',
      paths,
    } as OpenAPIObject);
    return service;
  };

  it('leaves out health, webhook, internal and platform-admin routes', () => {
    const service = buildService({
      '/admin/fleet': {},
      '/health': {},
      '/internal/jobs': {},
      '/openapi.json': {},
      '/posts': {},
      '/telegram-bot/webhook': {},
      '/webhooks/stripe': {},
    });

    const result = service.getPublicOpenApiDocument() as OpenAPIObject;

    expect(Object.keys(result.paths)).toEqual(['/posts']);
  });

  it('leaves out internal routes on keys that carry the global prefix', () => {
    const service = buildService({
      '/v1/admin/fleet': {},
      '/v1/health': {},
      '/v1/users': {},
      '/v1/webhooks/stripe': {},
    });

    const result = service.getPublicOpenApiDocument() as OpenAPIObject;

    expect(Object.keys(result.paths)).toEqual(['/v1/users']);
  });

  it('keeps a route that only shares letters with the admin prefix', () => {
    const service = buildService({ '/administrators': {}, '/posts': {} });

    const result = service.getPublicOpenApiDocument() as OpenAPIObject;

    expect(Object.keys(result.paths).sort()).toEqual([
      '/administrators',
      '/posts',
    ]);
  });

  it('does not change the full document the emit script and validator read', () => {
    const service = buildService({ '/admin/fleet': {}, '/posts': {} });

    service.getPublicOpenApiDocument();

    expect(
      Object.keys((service.getOpenApiDocument() as OpenAPIObject).paths),
    ).toEqual(['/admin/fleet', '/posts']);
  });
});
