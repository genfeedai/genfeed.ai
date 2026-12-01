'use client';

import { buildMentionSuggestion } from '@genfeedai/agent/components/agent-chat-input.mentions';
import { TeamMentionList } from '@genfeedai/agent/components/TeamMentionList';
import { TeamMention } from '@genfeedai/agent/extensions/team-mention.extension';
import type { TeamMentionItem } from '@genfeedai/agent/types/mention.types';
import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import type { Editor } from '@tiptap/core';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import PromptEditor from '@ui/prompt-editor/PromptEditor';
import { ArrowUp, AtSign } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAgentThreadMembers } from '@/components/workspace-shell/use-agent-thread-members';
import { collectMentionedUserIds } from '@/features/tasks/utils/task-comment-mentions';

export interface TaskCommentDraft {
  body: string;
  mentionedUserIds: string[];
}

interface TaskCommentComposerProps {
  isSubmitting: boolean;
  /** Resolves true once the comment is saved, which clears the composer. */
  onSubmit: (draft: TaskCommentDraft) => Promise<boolean>;
}

function isAgentRole(...values: Array<string | null | undefined>): boolean {
  return values.some((value) => value?.toLowerCase().includes('agent'));
}

/**
 * The comment bar of a task: one editor with `@` for teammates and agents,
 * Enter to post. The same editor and suggestion list as the agent chat, so a
 * mention looks and behaves the same in both. Mentions travel as user ids.
 */
export default function TaskCommentComposer({
  isSubmitting,
  onSubmit,
}: TaskCommentComposerProps) {
  const translate = useTranslations('pages.tasks.composer');
  const { members } = useAgentThreadMembers();
  const [draft, setDraft] = useState<TaskCommentDraft>({
    body: '',
    mentionedUserIds: [],
  });
  const [resetKey, setResetKey] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const items = useMemo<TeamMentionItem[]>(
    () =>
      members.map((member) => ({
        avatar: member.avatarUrl ?? undefined,
        displayName: member.name,
        id: member.userId,
        isAgent: isAgentRole(member.roleKey, member.roleLabel),
        role: member.roleLabel ?? member.roleKey ?? translate('teammate'),
      })),
    [members, translate],
  );
  // The editor builds its extensions once, so the list is read through a ref.
  const itemsRef = useRef(items);
  // use-effect-audit: ignore keeps the suggestion source in step with the member list
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const mentionExtension = useMemo(
    () =>
      TeamMention.configure({
        HTMLAttributes: { class: 'mention mention-team' },
        renderText: ({ node }) => `@${node.attrs.displayName}`,
        suggestion: {
          char: '@',
          ...buildMentionSuggestion({
            component: TeamMentionList,
            getItems: (query) => {
              const needle = query.toLowerCase();
              return itemsRef.current.filter((item) =>
                item.displayName.toLowerCase().includes(needle),
              );
            },
          }),
          command: ({ editor, props, range }) => {
            const item = props as TeamMentionItem;
            editor
              .chain()
              .focus()
              .insertContentAt(range, [
                {
                  attrs: {
                    displayName: item.displayName,
                    isAgent: item.isAgent,
                    role: item.role,
                    userId: item.id,
                  },
                  type: 'teamMention',
                },
                { text: ' ', type: 'text' },
              ])
              .run();
          },
        },
      }),
    [],
  );

  const canSubmit = draft.body.trim() !== '' && !isSubmitting;

  const submit = async () => {
    if (!canSubmit) {
      return;
    }
    const isSaved = await onSubmit({
      body: draft.body.trim(),
      mentionedUserIds: draft.mentionedUserIds,
    });
    if (isSaved) {
      setDraft({ body: '', mentionedUserIds: [] });
      setResetKey((key) => key + 1);
    }
  };

  // Types the trigger so the button opens the same popup as typing "@".
  const openMentions = () => {
    const editor = (
      containerRef.current?.querySelector('.ProseMirror') as
        | (HTMLElement & { editor?: Editor })
        | null
    )?.editor;
    editor?.chain().focus().insertContent('@').run();
  };

  return (
    <div className="border-t border-border p-4" ref={containerRef}>
      <Card
        className="flex flex-col"
        padding={CardPadding.SM}
        variant={CardVariant.INSET}
      >
        <PromptEditor
          ariaLabel={translate('label')}
          editorClassName="min-h-14"
          extraExtensions={[mentionExtension]}
          isDisabled={isSubmitting}
          key={resetKey}
          onDocumentChange={(document) =>
            setDraft((current) => ({
              ...current,
              mentionedUserIds: collectMentionedUserIds(document),
            }))
          }
          onSubmit={() => {
            void submit();
          }}
          onValueChange={(body) =>
            setDraft((current) => ({ ...current, body }))
          }
          placeholder={translate('placeholder')}
          testId="task-comment-editor"
        />
        <div className="flex items-center justify-between gap-2 pt-2">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              ariaLabel={translate('mention')}
              icon={<AtSign aria-hidden="true" className="size-4" />}
              onClick={openMentions}
              size={ButtonSize.ICON}
              tooltip={translate('mention')}
              variant={ButtonVariant.GHOST}
            />
            <span className="truncate text-xs text-muted-foreground">
              {translate('hint')}
            </span>
          </div>
          <Button
            icon={<ArrowUp aria-hidden="true" className="size-4" />}
            isDisabled={!canSubmit}
            isLoading={isSubmitting}
            label={translate('submit')}
            onClick={() => {
              void submit();
            }}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
          />
        </div>
      </Card>
    </div>
  );
}
