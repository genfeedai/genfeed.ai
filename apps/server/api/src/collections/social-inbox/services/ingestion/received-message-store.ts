import type {
  SocialConversationDocument,
  SocialMessageDocument,
} from '@api/collections/social-inbox/schemas/social-inbox.schema';
import { isAccountOwnComment } from '@api/collections/social-inbox/services/ingestion/comment-trigger-ingestion';
import {
  HeldByOtherBrandError,
  type InboundSocialMessageInput,
} from '@api/collections/social-inbox/services/social-inbox.types';
import { receivedOrOwnReply } from '@api/collections/social-inbox/services/social-inbox-brand-scope.util';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { uniqueViolationIndex } from '@api/shared/utils/unique-violation.util';
import {
  SocialMessageDirection,
  SocialMessageType,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';

/**
 * An organization receives a comment once and the inbox shows a thread once,
 * whichever of its brands holds it.
 */
const ONCE_PER_ORGANIZATION_KEYS: readonly (string | undefined)[] = [
  'social_messages_inbound_external_key',
  'social_conversations_inbox_external_key',
];
/** Reads again this often when others keep storing the same comment. */
const MAX_ATTEMPTS = 10;

type ReceivedMessageClient = Pick<
  Prisma.TransactionClient,
  'socialConversation' | 'socialMessage'
>;
export type ReceivedMessageStore = Pick<
  PrismaService,
  '$transaction' | 'socialConversation' | 'socialMessage'
>;

/** What the caller can reach of a comment and its thread. */
interface HeldRows {
  /** The brand's own thread that the inbox does not show yet. */
  hiddenThreadId?: string;
  /** The brand's own row of a comment it had only observed. */
  observed: { id: string; metadata: unknown } | null;
  stored: SocialMessageDocument | null;
  /** The thread the inbox shows, whichever brand holds it. */
  thread: SocialConversationDocument | null;
}

interface ReceivedRows {
  message: Omit<Prisma.SocialMessageUncheckedCreateInput, 'conversationId'>;
  thread: Prisma.SocialConversationUncheckedCreateInput;
}

interface ReceivedMessage {
  conversation: SocialConversationDocument;
  /** False when it was stored before, by this sync or another. */
  isNew: boolean;
  message: SocialMessageDocument;
}

/** Another writer took the row between the read and the write. */
class TakenMeanwhileError extends Error {}

export const readHeldRows = traced(
  'readHeldRows',
  async (
    input: InboundSocialMessageInput,
    db: ReceivedMessageClient,
  ): Promise<HeldRows> => {
    const findStored = () =>
      db.socialMessage.findFirst({
        // "outbound" before "inbound": the brand's own reply wins.
        orderBy: { direction: 'desc' },
        where: scopedWhere(input.organizationId, {
          ...receivedOrOwnReply({
            brandId: input.brandId,
            externalId: input.accountExternalId,
          }),
          externalMessageId: input.externalMessageId,
          platform: input.platform,
        }),
      });
    const observedWhere = scopedWhere(input.organizationId, {
      brandId: input.brandId ?? null,
      direction: SocialMessageDirection.OBSERVED,
      externalMessageId: input.externalMessageId,
      platform: input.platform,
    });

    let stored = await findStored();
    // The brand's own reply, stored before anything proved who wrote it. The
    // platform names the author here, so it becomes a sent reply, not a new one.
    if (!stored && isAccountOwnComment(input)) {
      const claimed = await db.socialMessage.updateMany({
        data: {
          credentialId: input.credentialId,
          direction: SocialMessageDirection.OUTBOUND,
          isInboxVisible: true,
          messageType: SocialMessageType.REPLY,
          status: 'sent',
        },
        where: observedWhere,
      });
      if (claimed.count > 0) stored = await findStored();
    }
    if (stored?.direction === SocialMessageDirection.OUTBOUND)
      return { observed: null, stored, thread: null };

    const observed = stored
      ? null
      : await db.socialMessage.findFirst({
          select: { id: true, metadata: true },
          where: observedWhere,
        });
    // The inbox shows a thread once per organization, so any brand's will do.
    const thread = await db.socialConversation.findFirst({
      where: scopedWhere(input.organizationId, {
        externalConversationId: input.externalConversationId,
        isInboxVisible: true,
        platform: input.platform,
      }),
    });
    const hidden = thread
      ? null
      : await db.socialConversation.findFirst({
          select: { id: true },
          where: scopedWhere(input.organizationId, {
            brandId: input.brandId ?? null,
            externalConversationId: input.externalConversationId,
            isInboxVisible: false,
            platform: input.platform,
          }),
        });
    return { hiddenThreadId: hidden?.id, observed, stored, thread };
  },
);

/**
 * Stores a received comment and opens its thread, both or neither: a comment
 * the database refuses leaves no thread behind that shows its text.
 * @returns the brand's own reply when the comment turned out to be one.
 * @throws HeldByOtherBrandError when a brand the caller may not see holds it.
 */
export const storeReceivedMessage = traced(
  'storeReceivedMessage',
  async (
    input: InboundSocialMessageInput,
    held: HeldRows,
    rows: ReceivedRows,
    prisma: ReceivedMessageStore,
  ): Promise<ReceivedMessage | { ownReply: SocialMessageDocument }> => {
    let current = held;
    for (let attempt = 1; ; attempt += 1) {
      const { stored, thread } = current;
      if (stored?.direction === SocialMessageDirection.OUTBOUND)
        return { ownReply: stored };
      try {
        return stored || thread
          ? await writeRows(input.organizationId, current, rows, prisma)
          : await prisma.$transaction((transaction) =>
              writeRows(input.organizationId, current, rows, transaction),
            );
      } catch (error: unknown) {
        if (!isRefusal(error) || attempt === MAX_ATTEMPTS) throw error;
        // A concurrent ingestion won, or the comment was observed meanwhile:
        // what is stored now decides. If nothing in reach explains the refusal,
        // a brand out of reach holds the one row the organization may have.
        const next = await readHeldRows(input, prisma);
        if (isSameRows(current, next)) {
          if (
            getBrandLimit() &&
            ONCE_PER_ORGANIZATION_KEYS.includes(uniqueViolationIndex(error))
          )
            throw new HeldByOtherBrandError();
          throw error;
        }
        current = next;
      }
    }
  },
);

async function writeRows(
  organizationId: string,
  held: HeldRows,
  rows: ReceivedRows,
  db: ReceivedMessageClient,
): Promise<ReceivedMessage> {
  const conversation =
    held.thread ?? (await openThread(organizationId, held, rows, db));
  if (held.stored) return { conversation, isNew: false, message: held.stored };

  const data = { ...rows.message, conversationId: conversation.id };
  if (!held.observed)
    return {
      conversation,
      isNew: true,
      message: await db.socialMessage.create({ data }),
    };

  // This is the first time the observed comment reached the brand, so it
  // counts like a new one. One of two concurrent syncs gets to claim it. It may
  // also be in a followed source's feed, which its metadata says.
  const { id, metadata } = held.observed;
  const claimed = await db.socialMessage.updateMany({
    data: {
      ...data,
      metadata: {
        ...readRecord(metadata),
        ...readRecord(data.metadata),
      } as Prisma.InputJsonValue,
    },
    where: scopedWhere(organizationId, {
      direction: SocialMessageDirection.OBSERVED,
      id,
    }),
  });
  const message =
    claimed.count > 0
      ? await db.socialMessage.findFirst({
          where: scopedWhere(organizationId, { id }),
        })
      : null;
  if (!message) throw new TakenMeanwhileError();
  return { conversation, isNew: true, message };
}

/**
 * A thread that only held observed comments or the brand's own replies had no
 * one to answer: the first message to the brand fills that in.
 */
async function openThread(
  organizationId: string,
  { hiddenThreadId: id }: HeldRows,
  { thread: data }: ReceivedRows,
  db: ReceivedMessageClient,
): Promise<SocialConversationDocument> {
  if (!id) return db.socialConversation.create({ data });
  const opened = await db.socialConversation.updateMany({
    data,
    where: scopedWhere(organizationId, { id, isInboxVisible: false }),
  });
  const thread =
    opened.count > 0
      ? await db.socialConversation.findFirst({
          where: scopedWhere(organizationId, { id }),
        })
      : null;
  if (!thread) throw new TakenMeanwhileError();
  return thread;
}

function isRefusal(error: unknown): boolean {
  return (
    error instanceof TakenMeanwhileError || readRecord(error).code === 'P2002'
  );
}

function isSameRows(left: HeldRows, right: HeldRows): boolean {
  return (
    left.stored?.id === right.stored?.id &&
    left.observed?.id === right.observed?.id &&
    left.thread?.id === right.thread?.id &&
    left.hiddenThreadId === right.hiddenThreadId
  );
}
