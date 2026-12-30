import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

export interface LiveSession {
  sessionId: string;
  userId: string;
}

/**
 * Reads the session row, because a token outlives a sign-out by some
 * minutes. An operator viewing as someone else is refused, and so is the
 * admin CLI: its session names neither a browser nor a desktop key.
 */
export const isLiveSession = traced(
  'isLiveSession',
  async (
    prisma: PrismaService,
    { sessionId, userId }: LiveSession,
  ): Promise<boolean> => {
    const now = new Date();
    const session = await prisma.session.findFirst({
      select: { id: true },
      where: {
        expiresAt: { gt: now },
        id: sessionId,
        impersonatedBy: null,
        OR: [{ desktopApiKeyId: { not: null } }, { userAgent: { not: '' } }],
        user: {
          is: {
            isDeleted: false,
            OR: [{ banned: false }, { banExpires: { lte: now } }],
          },
        },
        userId,
      },
    });
    return session !== null;
  },
);

/**
 * Only a person's own browser or app session may hand out or take away
 * access. An API key (also behind MCP and the CLI) carries no session at all.
 */
export const requireLiveSession = traced(
  'requireLiveSession',
  async (prisma: PrismaService, user: User): Promise<LiveSession> => {
    if (!user.isApiKey && user.sessionId && user.userId) {
      const session = { sessionId: user.sessionId, userId: user.userId };
      if (await isLiveSession(prisma, session)) return session;
    }
    throw new ForbiddenException('Sign in on this device first.');
  },
);
