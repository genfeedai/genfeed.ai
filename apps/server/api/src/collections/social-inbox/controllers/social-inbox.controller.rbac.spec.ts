import type { MembersService } from '@api/collections/members/services/members.service';
import { SocialInboxController } from '@api/collections/social-inbox/controllers/social-inbox.controller';
import { SocialInboxSyncController } from '@api/collections/social-inbox/controllers/social-inbox-sync.controller';
import { API_KEY_SCOPES_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ApiKeyScope } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

describe('SocialInboxController RBAC', () => {
  it('should require owner, admin, or creator role for syncYoutubeComments', () => {
    const metadata = Reflect.getMetadata(
      'roles',
      SocialInboxSyncController.prototype.syncYoutubeComments,
    );
    expect(metadata).toEqual(['owner', 'admin', 'creator']);
  });

  it('should require owner, admin, or creator role for the Instagram sync routes', () => {
    expect(
      Reflect.getMetadata(
        'roles',
        SocialInboxSyncController.prototype.syncInstagramComments,
      ),
    ).toEqual(['owner', 'admin', 'creator']);
    expect(
      Reflect.getMetadata(
        'roles',
        SocialInboxSyncController.prototype.syncInstagramDms,
      ),
    ).toEqual(['owner', 'admin', 'creator']);
  });

  it('should require owner, admin, or creator role for the X and LinkedIn sync routes', () => {
    expect(
      Reflect.getMetadata(
        'roles',
        SocialInboxSyncController.prototype.syncXComments,
      ),
    ).toEqual(['owner', 'admin', 'creator']);
    expect(
      Reflect.getMetadata(
        'roles',
        SocialInboxSyncController.prototype.syncXDms,
      ),
    ).toEqual(['owner', 'admin', 'creator']);
    expect(
      Reflect.getMetadata(
        'roles',
        SocialInboxSyncController.prototype.syncLinkedInComments,
      ),
    ).toEqual(['owner', 'admin', 'creator']);
    expect(
      Reflect.getMetadata(
        'roles',
        SocialInboxSyncController.prototype.syncLinkedInDms,
      ),
    ).toEqual(['owner', 'admin', 'creator']);
  });

  it('should require owner, admin, or creator role for the Facebook and Threads sync routes', () => {
    expect(
      Reflect.getMetadata(
        'roles',
        SocialInboxSyncController.prototype.syncFacebookComments,
      ),
    ).toEqual(['owner', 'admin', 'creator']);
    expect(
      Reflect.getMetadata(
        'roles',
        SocialInboxSyncController.prototype.syncThreadsReplies,
      ),
    ).toEqual(['owner', 'admin', 'creator']);
  });

  it.each(['markConversationRead', 'markAllConversationsRead'] as const)(
    'restricts %s to members who can write shared state',
    async (action) => {
      for (const key of [
        'analytics',
        'support',
        'user',
        'creator',
        'admin',
        'owner',
      ]) {
        const guard = new RolesGuard(new Reflector(), {
          findOne: async () => ({ role: { key } }),
        } as unknown as MembersService);
        const context = (handler: object) =>
          ({
            getHandler: () => handler,
            switchToHttp: () => ({
              getRequest: () => ({
                user: {
                  userId: testId('member'),
                  organizationId: testId('org'),
                },
              }),
            }),
          }) as unknown as ExecutionContext;
        const activation = guard.canActivate(
          context(SocialInboxController.prototype[action]),
        );
        if (key === 'analytics' || key === 'support') {
          await expect(activation).rejects.toMatchObject({ status: 403 });
        } else {
          await expect(activation).resolves.toBe(true);
        }
        await expect(
          guard.canActivate(
            context(SocialInboxController.prototype.countUnreadConversations),
          ),
        ).resolves.toBe(true);
      }
    },
  );

  it('should require owner, admin, or creator role for createDraft', () => {
    const metadata = Reflect.getMetadata(
      'roles',
      SocialInboxController.prototype.createDraft,
    );
    expect(metadata).toEqual(['owner', 'admin', 'creator']);
  });

  it('should require owner or admin role for updateDraft', () => {
    const metadata = Reflect.getMetadata(
      'roles',
      SocialInboxController.prototype.updateDraft,
    );
    expect(metadata).toEqual(['owner', 'admin']);
  });

  it('should require owner or admin role for postReply', () => {
    const metadata = Reflect.getMetadata(
      'roles',
      SocialInboxController.prototype.postReply,
    );
    expect(metadata).toEqual(['owner', 'admin']);
  });

  it('should require owner or admin role for sendDm', () => {
    const metadata = Reflect.getMetadata(
      'roles',
      SocialInboxController.prototype.sendDm,
    );
    expect(metadata).toEqual(['owner', 'admin']);
  });

  it('should require owner or admin role for updateConversation', () => {
    const metadata = Reflect.getMetadata(
      'roles',
      SocialInboxController.prototype.updateConversation,
    );
    expect(metadata).toEqual(['owner', 'admin']);
  });

  it('should not require a role for listConversations, getConversation, or listMessages', () => {
    expect(
      Reflect.getMetadata(
        'roles',
        SocialInboxController.prototype.listConversations,
      ),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(
        'roles',
        SocialInboxController.prototype.getConversation,
      ),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(
        'roles',
        SocialInboxController.prototype.listMessages,
      ),
    ).toBeUndefined();
  });

  it('requires tiered publishing scopes for draft and external-send actions', () => {
    expect(
      Reflect.getMetadata(
        API_KEY_SCOPES_KEY,
        SocialInboxController.prototype.createDraft,
      ),
    ).toEqual([ApiKeyScope.POSTS_DRAFT]);
    expect(
      Reflect.getMetadata(
        API_KEY_SCOPES_KEY,
        SocialInboxController.prototype.updateDraft,
      ),
    ).toEqual([ApiKeyScope.POSTS_APPROVE]);
    expect(
      Reflect.getMetadata(
        API_KEY_SCOPES_KEY,
        SocialInboxController.prototype.postReply,
      ),
    ).toEqual([ApiKeyScope.POSTS_PUBLISH]);
    expect(
      Reflect.getMetadata(
        API_KEY_SCOPES_KEY,
        SocialInboxController.prototype.sendDm,
      ),
    ).toEqual([ApiKeyScope.POSTS_PUBLISH]);
  });
});
