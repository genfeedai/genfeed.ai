import type { ExtractedMention } from '@genfeedai/agent/components/AgentChatInput';
import type { AgentChatReferenceItem } from '@genfeedai/agent/components/AgentChatInputAttachmentTray';
import type {
  ConversationComposerArtifactReference,
  PersistedConversationComposerContentReference,
} from '@genfeedai/agent/models/conversation-composer.model';
import {
  AGENT_ARTIFACT_SERIALIZER_BY_KIND,
  type AgentArtifactReference,
  type KnowledgeSelection,
} from '@genfeedai/contracts/interfaces';
import type { JSONContent } from '@tiptap/core';

export const EMPTY_SURFACE_ARTIFACT_REFERENCES: readonly (
  | AgentArtifactReference
  | ConversationComposerArtifactReference
)[] = [];

export function isContentReferenceOutOfScope(
  reference: PersistedConversationComposerContentReference,
  brandId: string | undefined,
): boolean {
  return Boolean(
    (brandId && reference.brandId !== brandId) ||
      (reference.kind !== 'ingredient' && reference.brandId === undefined),
  );
}

export function contentReferenceToTrayItem(
  item: PersistedConversationComposerContentReference,
  brandId: string | undefined,
): AgentChatReferenceItem {
  return {
    contentType: item.contentType,
    id: item.id,
    label: item.contentTitle,
    thumbnailUrl: item.thumbnailUrl,
    type: 'content',
    ...(isContentReferenceOutOfScope(item, brandId) ? { isSkipped: true } : {}),
  };
}

export function contentReferenceToMention(
  item: PersistedConversationComposerContentReference,
): ExtractedMention {
  return {
    contentTitle: item.contentTitle,
    contentType: item.contentType,
    id: item.id,
    type: 'content',
  };
}

/** Strip inline context already owned by shell scope or the attachment tray. */
export function stripRedundantContextMentionNodes(
  document: JSONContent,
): JSONContent {
  function walk(node: JSONContent): JSONContent | null {
    if (node.type === 'brandMention') {
      return null;
    }

    if (!node.content?.length) {
      return node;
    }

    const nextContent = node.content
      .map((child) => walk(child))
      .filter((child): child is JSONContent => child !== null);

    return { ...node, content: nextContent };
  }

  return walk(document) ?? { type: 'doc', content: [{ type: 'paragraph' }] };
}

export function normalizeSurfaceArtifactReference(
  item: AgentArtifactReference | ConversationComposerArtifactReference,
): ConversationComposerArtifactReference {
  if ('reference' in item) {
    return item;
  }

  return {
    label: `^${item.kind}:${item.recordId}`,
    reference: item,
  };
}

export function artifactReferenceKey(
  reference: AgentArtifactReference,
): string {
  return `${reference.kind}:${reference.recordId}`;
}

/** Preserve canonical identity; stale selections must never fail the turn. */
export function buildContentReferenceArtifact(
  contentReference: PersistedConversationComposerContentReference,
  organizationId: string,
  brandId: string | undefined,
): AgentArtifactReference | null {
  if (isContentReferenceOutOfScope(contentReference, brandId)) {
    return null;
  }

  const recordBrandId = contentReference.brandId;
  const kind = contentReference.kind ?? 'post';

  const identity = {
    organizationId,
    recordId: contentReference.id,
    ...(recordBrandId ? { brandId: recordBrandId } : {}),
  };
  return kind === 'ingredient'
    ? {
        ...identity,
        kind,
        serializer: AGENT_ARTIFACT_SERIALIZER_BY_KIND.ingredient,
      }
    : { ...identity, kind, serializer: AGENT_ARTIFACT_SERIALIZER_BY_KIND.post };
}

export function hasKnowledgeSelection(
  selection: KnowledgeSelection | undefined,
): selection is KnowledgeSelection {
  return Boolean(
    selection &&
      (selection.sourceIds?.length ||
        selection.spaceIds?.length ||
        selection.purposes?.length),
  );
}
