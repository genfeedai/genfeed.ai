import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { AgentThreadTurnsController } from '@api/collections/agent-threads/controllers/agent-thread-turns.controller';
import { AgentThreadsController } from '@api/collections/agent-threads/controllers/agent-threads.controller';
import type { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import type { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import type { TeammateMentionsService } from '@api/collections/mentions/services/teammate-mentions.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { runWithTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import type { AgentScopeContextService } from '@api/index';
import { getRequestMediaScope } from '@api/services/media-urls/request-media-scope';
import { RATE_LIMIT_KEY } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { AgentThreadKind, AgentThreadStatus } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';

vi.mock('@api/helpers/utils/error-response/error-response.util', () => ({
  ErrorResponse: {
    handle: vi.fn((e: unknown) => {
      throw e;
    }),
  },
}));

const defaultWindow = { limit: 50, page: 1, skip: 0 };
const emptyPage = {
  docs: [],
  hasNextPage: false,
  hasPrevPage: false,
  limit: 50,
  nextPage: null,
  page: 1,
  pagingCounter: 1,
  prevPage: null,
  totalDocs: 0,
  totalPages: 0,
};

const threadMediaScope = {
  organizationId: 'org_current',
  participantUserIds: ['user_owner', 'user_member'],
  userId: 'user_member',
};

describe('AgentThreadsController', () => {
  let controller: AgentThreadsController;
  let claimsService: { moveToCloud: ReturnType<typeof vi.fn> };
  let service: {
    archiveAllThreads: ReturnType<typeof vi.fn>;
    archiveThread: ReturnType<typeof vi.fn>;
    getUserThreads: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    resolveSavedMode: ReturnType<typeof vi.fn>;
    updateThreadMetadata: ReturnType<typeof vi.fn>;
  };
  let messagesService: {
    addMessage: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    getMessagesByRoom: ReturnType<typeof vi.fn>;
    getMessagesPage: ReturnType<typeof vi.fn>;
    getRecentMessages: ReturnType<typeof vi.fn>;
    resolveMessageArtifactReferences: ReturnType<typeof vi.fn>;
  };
  let scopeService: {
    mutateBrandScope: ReturnType<typeof vi.fn>;
    prepareForTurn: ReturnType<typeof vi.fn>;
  };
  let usersService: {
    findOne: ReturnType<typeof vi.fn>;
  };
  let accessService: {
    assertAccess: ReturnType<typeof vi.fn>;
    attachAccessLevels: ReturnType<typeof vi.fn>;
    mediaScopeFor: ReturnType<typeof vi.fn>;
    resolveRecordReach: ReturnType<typeof vi.fn>;
    resolveListAccess: ReturnType<typeof vi.fn>;
  };

  const mockUserId = testId('user');

  const mockUser = {
    brandId: 'brand_current',
    id: mockUserId,
    organizationId: 'org_current',
    userId: mockUserId,
  };

  beforeEach(() => {
    service = {
      archiveAllThreads: vi.fn(),
      archiveThread: vi.fn(),
      create: vi.fn(),
      resolveSavedMode: vi.fn().mockResolvedValue('manual'),
      updateThreadMetadata: vi.fn().mockResolvedValue({ id: 'thread' }),
      findOne: vi.fn(),
      getUserThreads: vi.fn(),
    };
    messagesService = {
      addMessage: vi.fn(),
      findOne: vi.fn(),
      getMessagesByRoom: vi.fn().mockResolvedValue([]),
      getMessagesPage: vi
        .fn()
        .mockResolvedValue({ docs: [], hasMore: false, nextCursor: null }),
      getRecentMessages: vi.fn().mockResolvedValue([]),
      resolveMessageArtifactReferences: vi.fn().mockResolvedValue([]),
    };
    scopeService = {
      mutateBrandScope: vi.fn(),
      prepareForTurn: vi.fn().mockResolvedValue({
        initialScopeFields: {
          contextVersion: 1,
          isLegacyBrandFallbackEligible: false,
          scopeChangeProvenance: [],
        },
      }),
    };
    usersService = {
      findOne: vi.fn().mockResolvedValue({
        id: mockUser.userId,
      }),
    };
    const loggerService = createMockLogger();
    claimsService = { moveToCloud: vi.fn() };

    // Authorization has its own real-database spec; here the viewer owns the
    // thread, so the controller's own behavior is what is asserted.
    accessService = {
      assertAccess: vi.fn().mockResolvedValue({
        accessLevel: 'owner',
        canManageShares: true,
        thread: { userId: mockUser.userId },
      }),
      attachAccessLevels: vi.fn(async (_access, page) => page),
      mediaScopeFor: vi.fn().mockResolvedValue(threadMediaScope),
      resolveRecordReach: vi.fn().mockResolvedValue({}),
      resolveListAccess: vi.fn().mockResolvedValue({
        ownerWhere: { userId: mockUser.userId },
        scope: null,
        userId: mockUser.userId,
      }),
    };

    controller = new AgentThreadsController(
      service as unknown as AgentThreadsService,
      accessService as unknown as AgentThreadAccessService,
      scopeService as unknown as AgentScopeContextService,
      messagesService as unknown as AgentMessagesService,
      {
        attachMentions: async (_org: string, docs: unknown[]) =>
          docs.map((doc) => ({ ...(doc as object), mentions: [] })),
      } as unknown as TeammateMentionsService,
      usersService as unknown as UsersService,
      loggerService,
      claimsService as unknown as AgentTurnClaimsService,
    );
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should have a user-scoped rate limit on createThread', () => {
    const metadata = Reflect.getMetadata(
      RATE_LIMIT_KEY,
      AgentThreadsController.prototype.createThread,
    );
    expect(metadata).toEqual({
      limit: 30,
      scope: 'user',
      windowMs: 60_000,
    });
  });

  it('should have a user-scoped rate limit on addMessage', () => {
    const metadata = Reflect.getMetadata(
      RATE_LIMIT_KEY,
      AgentThreadTurnsController.prototype.addMessage,
    );
    expect(metadata).toEqual({
      limit: 30,
      scope: 'user',
      windowMs: 60_000,
    });
  });

  it('does not rate-limit listThreads', () => {
    expect(
      Reflect.getMetadata(
        RATE_LIMIT_KEY,
        AgentThreadsController.prototype.listThreads,
      ),
    ).toBeUndefined();
  });

  describe('listThreads', () => {
    it('should return threads as JSON:API collection', async () => {
      service.getUserThreads.mockResolvedValue(emptyPage);
      const result = await controller.listThreads(
        { originalUrl: '/v1/agent/threads' } as never,
        mockUser,
      );
      expect(service.getUserThreads).toHaveBeenCalled();
      expect(result).toEqual(
        expect.objectContaining({
          data: [],
          links: expect.objectContaining({
            self: '/v1/agent/threads',
          }),
        }),
      );
    });

    it('forwards the requested page window and defaults to 50 per page', async () => {
      service.getUserThreads.mockResolvedValue(emptyPage);

      const res183 = await controller.listThreads(
        {} as never,
        mockUser,
        undefined,
        undefined,
        undefined,
        { limit: 20, page: 3 },
      );
      expect(res183.data).toEqual([]);
      const res191 = await controller.listThreads(
        {} as never,
        mockUser,
        undefined,
        undefined,
        undefined,
        { limit: 500 },
      );
      expect(res191.data).toEqual([]);

      expect(service.getUserThreads.mock.calls[0]?.[5]).toEqual({
        limit: 20,
        page: 3,
        skip: 40,
      });
      expect(service.getUserThreads.mock.calls[1]?.[5]).toEqual({
        limit: 100,
        page: 1,
        skip: 0,
      });
    });

    it('serializes the paged result so the totals reach the client', async () => {
      service.getUserThreads.mockResolvedValue({
        ...emptyPage,
        hasNextPage: true,
        nextPage: 2,
        totalDocs: 120,
        totalPages: 3,
      });

      const result = await controller.listThreads(
        { originalUrl: '/v1/agent/threads' } as never,
        mockUser,
      );

      expect(result).toEqual(
        expect.objectContaining({
          links: expect.objectContaining({
            pagination: expect.objectContaining({ pages: 3, total: 120 }),
          }),
        }),
      );
    });

    it('should pass undefined status when query is omitted', async () => {
      service.getUserThreads.mockResolvedValue(emptyPage);

      await controller.listThreads({} as never, mockUser);

      const args = service.getUserThreads.mock.calls[0];
      expect(args[0]).toEqual(expect.any(String));
      expect(args[1]).toEqual(expect.any(String));
      expect(args[2]).toBeUndefined();
      expect(usersService.findOne).not.toHaveBeenCalled();
    });

    it('should pass explicit status when provided', async () => {
      service.getUserThreads.mockResolvedValue(emptyPage);

      await controller.listThreads({} as never, mockUser, 'active');

      const args = service.getUserThreads.mock.calls[0];
      expect(args[0]).toEqual(expect.any(String));
      expect(args[1]).toEqual(expect.any(String));
      expect(args[2]).toBe('active');
      expect(usersService.findOne).not.toHaveBeenCalled();
    });

    it('should trust identity.userId directly with no DB re-lookup (no 401 for authenticated user)', async () => {
      service.getUserThreads.mockResolvedValue(emptyPage);

      await controller.listThreads({} as never, mockUser);

      expect(usersService.findOne).not.toHaveBeenCalled();
      expect(service.getUserThreads).toHaveBeenCalledWith(
        mockUser.userId,
        mockUser.organizationId,
        undefined,
        undefined,
        undefined,
        defaultWindow,
        { ownerWhere: { userId: mockUser.userId } },
      );
    });

    it('should resolve user id from users collection when metadata id is missing', async () => {
      const resolvedUserId = 'user_resolved';
      usersService.findOne.mockResolvedValueOnce({ id: resolvedUserId });
      service.getUserThreads.mockResolvedValue(emptyPage);

      await controller.listThreads(
        {} as never,
        {
          ...mockUser,
          ...mockUser,
          userId: '',
        } as unknown as User,
      );

      expect(usersService.findOne).toHaveBeenCalledTimes(1);
      expect(usersService.findOne).toHaveBeenCalledWith({ id: mockUserId }, []);
      expect(service.getUserThreads).toHaveBeenCalledWith(
        resolvedUserId,
        expect.any(String),
        undefined,
        undefined,
        undefined,
        defaultWindow,
        { ownerWhere: { userId: mockUser.userId } },
      );
    });

    it('should not throw 401 when metadata user id is resolved from the canonical row id', async () => {
      const resolvedUserId = 'resolved_user_id';
      usersService.findOne.mockResolvedValueOnce({ id: resolvedUserId });
      service.getUserThreads.mockResolvedValue(emptyPage);

      await controller.listThreads(
        {} as never,
        {
          ...mockUser,
          ...mockUser,
          userId: '',
        } as unknown as User,
      );

      expect(service.getUserThreads).toHaveBeenCalledWith(
        resolvedUserId,
        expect.any(String),
        undefined,
        undefined,
        undefined,
        defaultWindow,
        { ownerWhere: { userId: mockUser.userId } },
      );
    });

    it('should hard-filter threads by brand when brand query is set', async () => {
      service.getUserThreads.mockResolvedValue(emptyPage);

      await controller.listThreads({} as never, mockUser, 'active', 'brand-1');

      expect(service.getUserThreads).toHaveBeenCalledWith(
        mockUser.userId,
        mockUser.organizationId,
        'active',
        'brand-1',
        undefined,
        defaultWindow,
        { ownerWhere: { userId: mockUser.userId } },
      );
    });

    it('should hard-filter threads by source when source query is set', async () => {
      service.getUserThreads.mockResolvedValue(emptyPage);

      await controller.listThreads(
        {} as never,
        mockUser,
        'active',
        undefined,
        'onboarding',
      );

      expect(service.getUserThreads).toHaveBeenCalledWith(
        mockUser.userId,
        mockUser.organizationId,
        'active',
        undefined,
        'onboarding',
        defaultWindow,
        { ownerWhere: { userId: mockUser.userId } },
      );
    });

    it('should ignore a blank source query', async () => {
      service.getUserThreads.mockResolvedValue(emptyPage);

      await controller.listThreads(
        {} as never,
        mockUser,
        'active',
        undefined,
        '   ',
      );

      expect(service.getUserThreads).toHaveBeenCalledWith(
        mockUser.userId,
        mockUser.organizationId,
        'active',
        undefined,
        undefined,
        defaultWindow,
        { ownerWhere: { userId: mockUser.userId } },
      );
    });
  });

  describe('getThread', () => {
    it('should get a thread by id', async () => {
      service.findOne.mockResolvedValue({ id: 'test' });
      const res392 = await controller.getThread(
        {} as never,
        'test-id',
        mockUser,
      );
      expect(res392.data).toMatchObject({ id: 'test', type: 'thread' });
      expect(service.findOne).toHaveBeenCalled();
    });

    it('answers 404 for an unknown or deleted thread instead of an empty document', async () => {
      service.findOne.mockResolvedValue(null);

      await expect(
        controller.getThread({} as never, 'does-not-exist', mockUser),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(service.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'does-not-exist', isDeleted: false }),
      );
    });
  });

  describe('getMessages', () => {
    it('limits a shared viewer to the brands they may read history from (#10148)', async () => {
      accessService.assertAccess.mockResolvedValueOnce({
        accessLevel: 'view',
        canManageShares: false,
        historyBrandIds: ['brand-b'],
        thread: { userId: 'someone-else' },
      });
      messagesService.getMessagesPage.mockResolvedValue({
        docs: [],
        hasMore: false,
        nextCursor: null,
      });

      await controller.getMessages(
        { originalUrl: '/v1/agent/threads/thread-1/messages' } as never,
        'thread-1',
        mockUser,
      );

      expect(messagesService.getMessagesPage).toHaveBeenCalledWith(
        'thread-1',
        'org_current',
        { brandIds: ['brand-b'], cursor: undefined, limit: 50 },
      );
    });

    it('forwards the cursor and computed limit to getMessagesPage, org-scoped', async () => {
      messagesService.getMessagesPage.mockResolvedValue({
        docs: [],
        hasMore: false,
        nextCursor: null,
      });

      const res416 = await controller.getMessages(
        { originalUrl: '/v1/agent/threads/thread-1/messages' } as never,
        'thread-1',
        mockUser,
        '25',
        'opaque-cursor',
      );
      expect(res416.data).toEqual([]);

      expect(messagesService.getMessagesPage).toHaveBeenCalledWith(
        'thread-1',
        'org_current',
        { cursor: 'opaque-cursor', limit: 25 },
      );
    });

    it('reads the organization a superadmin names, so the tenant guard sees one tenant', async () => {
      messagesService.getMessagesPage.mockResolvedValue({
        docs: [],
        hasMore: false,
        nextCursor: null,
      });

      await controller.getMessages(
        {
          originalUrl: '/v1/agent/threads/thread-1/messages',
          query: { organizationId: 'org_other' },
        } as never,
        'thread-1',
        { ...mockUser, isSuperAdmin: true },
      );

      expect(messagesService.getMessagesPage).toHaveBeenCalledWith(
        'thread-1',
        'org_other',
        { cursor: undefined, limit: 50 },
      );
    });

    it('refuses an organization override from a caller who is not a superadmin', async () => {
      await expect(
        controller.getMessages(
          {
            originalUrl: '/v1/agent/threads/thread-1/messages',
            query: { organizationId: 'org_other' },
          } as never,
          'thread-1',
          mockUser,
        ),
      ).rejects.toThrow();
      expect(messagesService.getMessagesPage).not.toHaveBeenCalled();
    });

    it('defaults the limit to 50 and passes no cursor when the query omits them', async () => {
      messagesService.getMessagesPage.mockResolvedValue({
        docs: [],
        hasMore: false,
        nextCursor: null,
      });

      const res438 = await controller.getMessages(
        {} as never,
        'thread-1',
        mockUser,
        undefined,
        undefined,
      );
      expect(res438.data).toEqual([]);

      expect(messagesService.getMessagesPage).toHaveBeenCalledWith(
        'thread-1',
        'org_current',
        { cursor: undefined, limit: 50 },
      );
    });

    it('reverses the newest-first service page into chronological order', async () => {
      messagesService.getMessagesPage.mockResolvedValue({
        docs: [
          { id: 'msg-3', content: 'third' },
          { id: 'msg-2', content: 'second' },
          { id: 'msg-1', content: 'first' },
        ],
        hasMore: false,
        nextCursor: null,
      });

      const result = await controller.getMessages(
        { originalUrl: '/v1/agent/threads/thread-1/messages' } as never,
        'thread-1',
        mockUser,
      );

      expect(
        (result as { data: Array<{ id: string }> }).data.map((d) => d.id),
      ).toEqual(['msg-1', 'msg-2', 'msg-3']);
    });

    it('surfaces hasMore and nextCursor via links.cursor', async () => {
      messagesService.getMessagesPage.mockResolvedValue({
        docs: [],
        hasMore: true,
        nextCursor: 'next-opaque-cursor',
      });

      const result = await controller.getMessages(
        { originalUrl: '/v1/agent/threads/thread-1/messages' } as never,
        'thread-1',
        mockUser,
      );

      expect(result).toEqual(
        expect.objectContaining({
          links: expect.objectContaining({
            cursor: {
              hasMore: true,
              limit: 50,
              nextCursor: 'next-opaque-cursor',
            },
          }),
        }),
      );
    });
  });

  describe('thread media scope (#9962)', () => {
    it('registers the thread media scope on the request for a message page', async () => {
      messagesService.getMessagesPage.mockResolvedValue({
        docs: [],
        hasMore: false,
        nextCursor: undefined,
      });
      const req = {
        originalUrl: '/v1/agent/threads/thread-1/messages',
      } as never;

      await controller.getMessages(req, 'thread-1', mockUser);

      expect(getRequestMediaScope(req)).toEqual(threadMediaScope);
    });

    it('registers no media scope when access to the thread is denied', async () => {
      accessService.assertAccess.mockRejectedValue(new Error('denied'));
      const req = {
        originalUrl: '/v1/agent/threads/thread-1/messages',
      } as never;

      await expect(
        controller.getMessages(req, 'thread-1', mockUser),
      ).rejects.toThrow();

      expect(getRequestMediaScope(req)).toBeUndefined();
    });
  });

  describe('getMessage', () => {
    it('gets a thread message by id within the current organization', async () => {
      messagesService.findOne.mockResolvedValue({ id: 'message-id' });

      const res506 = await controller.getMessage(
        {
          originalUrl: '/v1/agent/threads/thread-id/messages/message-id',
        } as never,
        'thread-id',
        'message-id',
        mockUser,
      );
      expect(res506.data).toMatchObject({
        id: 'message-id',
        type: 'thread-message',
      });

      expect(messagesService.findOne).toHaveBeenCalledWith({
        id: 'message-id',
        organizationId: 'org_current',
        threadId: 'thread-id',
      });
    });
  });

  describe('resolveMessageArtifactReferences', () => {
    it('resolves references through the organization-scoped message seam', async () => {
      const resolved = [
        {
          reference: {
            brandId: 'brand-1',
            kind: 'post',
            organizationId: 'org_current',
            recordId: 'post-1',
            serializer: 'post',
          },
          serialized: { id: 'post-1' },
          source: 'canonical',
        },
      ];
      messagesService.resolveMessageArtifactReferences.mockResolvedValue(
        resolved,
      );

      await expect(
        controller.resolveMessageArtifactReferences(
          'thread-id',
          'message-id',
          mockUser,
        ),
      ).resolves.toEqual({ data: resolved });

      expect(
        messagesService.resolveMessageArtifactReferences,
      ).toHaveBeenCalledWith(
        'thread-id',
        'message-id',
        'org_current',
        { client: 'api', deployment: 'server' },
        {},
      );
    });

    it('holds linked records to the brands the reader has now', async () => {
      const reach = { contentLimit: { brandIds: ['brand-1'] } };
      accessService.resolveRecordReach.mockResolvedValue(reach);
      messagesService.resolveMessageArtifactReferences.mockImplementation(
        async (...args: unknown[]) => [args[4]],
      );

      await expect(
        controller.resolveMessageArtifactReferences(
          'thread-id',
          'message-id',
          mockUser,
        ),
      ).resolves.toEqual({ data: [reach] });
    });
  });

  describe('createThread', () => {
    it('should create a new thread', async () => {
      service.create.mockResolvedValue({ id: 'new' });
      service.resolveSavedMode.mockResolvedValue('plan');
      const res563 = await controller.createThread(
        {} as never,
        { title: 'Test' },
        mockUser,
      );
      expect(res563.data).toMatchObject({ id: 'new', type: 'thread' });
      expect(service.create).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 'org_current',
          title: 'Test',
          mode: 'plan',
          userId: mockUserId,
        }),
      );
    });

    it('stores the picks made before the thread existed', async () => {
      const modelChoices = { image: { choiceId: 'hd', modelKey: '' } };
      service.create.mockImplementation(async (input) => ({
        ...input,
        id: 'new',
      }));
      const response = await controller.createThread(
        {} as never,
        { modelChoices },
        mockUser,
      );
      expect(response.data).toMatchObject({
        attributes: { modelChoices },
        id: 'new',
      });
    });

    it('starts an extension thread in auto when the saved default is plan', async () => {
      service.create.mockResolvedValue({ id: 'new' });
      service.resolveSavedMode.mockResolvedValue('plan');
      const res577 = await controller.createThread(
        {} as never,
        { source: 'extension', title: 'Test' },
        mockUser,
      );
      expect(res577.data).toMatchObject({ id: 'new', type: 'thread' });
      expect(service.create).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'auto', source: 'extension' }),
      );
    });
  });

  describe('where a thread runs (#14336)', () => {
    const changeRuntime = (runtimeKey: string) =>
      controller.updateThread(
        {} as never,
        'thread',
        { runtimeKey } as never,
        mockUser,
      );

    beforeEach(() => {
      service.findOne.mockResolvedValue({ id: 'thread' });
    });

    it('takes the thread off its computer when the member chooses Genfeed', async () => {
      await changeRuntime('hosted/genfeed');

      expect(claimsService.moveToCloud).toHaveBeenCalledWith(
        'thread',
        expect.any(String),
      );
    });

    it('leaves it there when the member changes the local agent', async () => {
      await changeRuntime('local/codex-cli');

      expect(claimsService.moveToCloud).not.toHaveBeenCalled();
    });
  });

  describe('updateThreadContext', () => {
    it('requires ownership for generic metadata patches', async () => {
      service.findOne.mockResolvedValue(null);
      await expect(
        controller.updateThread(
          {} as never,
          'foreign',
          { title: 'Renamed' },
          mockUser,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(service.findOne).toHaveBeenCalledWith({
        id: 'foreign',
        organizationId: 'org_current',
        userId: mockUserId,
        isDeleted: false,
      });
      expect(service.updateThreadMetadata).not.toHaveBeenCalled();
    });
    it('passes the canonical tenant and user authority to the CAS service', async () => {
      scopeService.mutateBrandScope.mockResolvedValue({
        brandId: 'brand-1',
        contextVersion: 4,
        id: 'thread-1',
      });

      const res637 = await controller.updateThreadContext(
        {} as never,
        'thread-1',
        { brandId: 'brand-1', expectedContextVersion: 3 },
        mockUser,
      );
      expect(res637.data).toMatchObject({
        attributes: { brandId: 'brand-1', contextVersion: 4 },
        id: 'thread-1',
      });

      expect(scopeService.mutateBrandScope).toHaveBeenCalledWith({
        brandId: 'brand-1',
        expectedContextVersion: 3,
        organizationId: 'org_current',
        threadId: 'thread-1',
        userId: mockUserId,
      });
    });
  });

  describe('original thread identity resolution', () => {
    it('keeps the original actor and organization for owner listing in a selected data scope', async () => {
      service.getUserThreads.mockResolvedValue(emptyPage);
      const originalIdentity = { ...mockUser };
      await runWithTenantReadScope(
        { organizationId: testId('org', 2), isOrganizationOverride: true },
        () => controller.listThreads({} as never, mockUser),
      );
      expect(service.getUserThreads).toHaveBeenCalledWith(
        mockUser.userId,
        mockUser.organizationId,
        undefined,
        undefined,
        undefined,
        defaultWindow,
        { ownerWhere: { userId: mockUser.userId } },
      );
      expect(mockUser).toEqual(originalIdentity);
      expect(usersService.findOne).not.toHaveBeenCalled();
    });
    it('retains the exact missing organization refusal before user lookup', async () => {
      await expect(
        controller.listThreads({} as never, {
          ...mockUser,
          organizationId: '',
        }),
      ).rejects.toMatchObject({
        status: 401,
        message: 'Invalid organization context. Please sign in again.',
      });
      expect(usersService.findOne).not.toHaveBeenCalled();
      expect(service.getUserThreads).not.toHaveBeenCalled();
    });
    it('retains the exact missing identity refusal before database lookup', async () => {
      await expect(
        controller.listThreads({} as never, {
          ...mockUser,
          id: '',
          userId: '',
        }),
      ).rejects.toMatchObject({
        status: 401,
        message: 'Missing user identity. Please sign in again.',
      });
      expect(usersService.findOne).not.toHaveBeenCalled();
      expect(service.getUserThreads).not.toHaveBeenCalled();
    });
    it('retains the exact canonical fallback not-found refusal', async () => {
      usersService.findOne.mockResolvedValueOnce(null);
      await expect(
        controller.listThreads({} as never, { ...mockUser, userId: '' }),
      ).rejects.toMatchObject({
        status: 401,
        message: 'User account not found',
      });
      expect(usersService.findOne).toHaveBeenCalledWith(
        { id: mockUser.id },
        [],
      );
      expect(service.getUserThreads).not.toHaveBeenCalled();
    });
  });

  describe('master thread (#8526)', () => {
    it('forwards the kind and parent filters to the list', async () => {
      service.getUserThreads.mockResolvedValue(emptyPage);

      await controller.listThreads(
        {} as never,
        mockUser,
        undefined,
        undefined,
        undefined,
        {},
        ' master ',
        ' parent_1 ',
      );

      expect(service.getUserThreads.mock.calls[0]?.[6]).toEqual({
        kind: AgentThreadKind.MASTER,
        ownerWhere: { userId: mockUser.userId },
        parentThreadId: 'parent_1',
      });
    });

    it('rejects an unknown kind instead of returning every thread', async () => {
      await expect(
        controller.listThreads(
          {} as never,
          mockUser,
          undefined,
          undefined,
          undefined,
          {},
          'orchestrator',
        ),
      ).rejects.toMatchObject({ status: 400 });

      expect(service.getUserThreads).not.toHaveBeenCalled();
    });

    it('refuses to archive the master thread', async () => {
      service.findOne.mockResolvedValue({
        id: 'master_1',
        kind: AgentThreadKind.MASTER,
      });

      await expect(
        controller.updateThread(
          {} as never,
          'master_1',
          { status: AgentThreadStatus.ARCHIVED },
          mockUser,
        ),
      ).rejects.toMatchObject({ status: 400 });

      expect(service.archiveThread).not.toHaveBeenCalled();
    });

    it('still archives a plain thread', async () => {
      service.findOne.mockResolvedValue({
        id: 'thread_1',
        kind: AgentThreadKind.THREAD,
      });
      service.archiveThread.mockResolvedValue({ id: 'thread_1' });

      const res779 = await controller.updateThread(
        {} as never,
        'thread_1',
        { status: AgentThreadStatus.ARCHIVED },
        mockUser,
      );
      expect(res779.data).toMatchObject({ id: 'thread_1', type: 'thread' });

      expect(service.archiveThread).toHaveBeenCalledWith(
        'thread_1',
        mockUser.organizationId,
      );
    });
  });

  describe('bulkUpdateThreads', () => {
    it('archives all active threads for the current user', async () => {
      service.archiveAllThreads.mockResolvedValue(4);

      await expect(
        controller.bulkUpdateThreads(
          { status: AgentThreadStatus.ARCHIVED },
          mockUser,
        ),
      ).resolves.toEqual({
        archivedCount: 4,
      });

      expect(service.archiveAllThreads).toHaveBeenCalledWith(
        mockUserId,
        'org_current',
        undefined,
      );
    });

    it('rejects a bulk update whose status is not archived', async () => {
      await expect(
        controller.bulkUpdateThreads(
          { status: AgentThreadStatus.ACTIVE },
          mockUser,
        ),
      ).rejects.toThrow();

      expect(service.archiveAllThreads).not.toHaveBeenCalled();
    });
  });
});
