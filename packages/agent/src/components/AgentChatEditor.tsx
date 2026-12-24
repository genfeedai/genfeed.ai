import { buildMentionSuggestion } from '@genfeedai/agent/components/agent-chat-input.mention-suggestion';
import { CredentialMentionList } from '@genfeedai/agent/components/CredentialMentionList';
import { TeamMentionList } from '@genfeedai/agent/components/TeamMentionList';
import { CharacterMention } from '@genfeedai/agent/extensions/character-mention.extension';
import { CredentialMention } from '@genfeedai/agent/extensions/credential-mention.extension';
import { TeamMention } from '@genfeedai/agent/extensions/team-mention.extension';
import type { useCharacterMentions } from '@genfeedai/agent/hooks/use-character-mentions';
import type { useCredentialMentions } from '@genfeedai/agent/hooks/use-credential-mentions';
import type { useTeamMentions } from '@genfeedai/agent/hooks/use-team-mentions';
import type { PromptCommand } from '@genfeedai/props/prompt-bars/prompt-command.props';
import type { Editor, JSONContent } from '@tiptap/core';
import Placeholder from '@tiptap/extension-placeholder';
import { useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { applyPromptEditorPasteText } from '@ui/prompt-editor/apply-prompt-editor-paste';
import { normalizePromptEditorPasteText } from '@ui/prompt-editor/normalize-prompt-editor-paste';
import PromptEditorView from '@ui/prompt-editor/PromptEditorView';
import {
  filterPromptCommands,
  insertPromptCommandText,
  PromptCommands,
} from '@ui/prompt-editor/prompt-commands.extension';
import { SendOnEnter } from '@ui/prompt-editor/send-on-enter.extension';
import type { ReactElement } from 'react';

interface AgentChatEditorProps {
  ariaLabel: string;
  characterMentions: ReturnType<typeof useCharacterMentions>['mentions'];
  className?: string;
  content?: JSONContent;
  credentialMentions: ReturnType<typeof useCredentialMentions>['mentions'];
  /** Read when it is drawn, so new words need no new editor. */
  getPlaceholder: () => string;
  /** Read when the `/` list opens, for a catalog that lands later. */
  getPromptCommands: () => PromptCommand[];
  onEnter: () => void;
  /** The editor is on the page and takes input. */
  onReady: (editor: Editor) => void;
  teamMentions: ReturnType<typeof useTeamMentions>['mentions'];
}

/**
 * The rich text editor inside the Agent's prompt bar. Tiptap is the largest
 * part of the prompt bar, so only this file imports it and it loads on its own.
 */
export default function AgentChatEditor({
  ariaLabel,
  characterMentions,
  className,
  content,
  credentialMentions,
  getPlaceholder,
  getPromptCommands,
  onEnter,
  onReady,
  teamMentions,
}: AgentChatEditorProps): ReactElement | null {
  const editor = useEditor({
    content,
    editorProps: {
      attributes: {
        'aria-label': ariaLabel,
        'aria-multiline': 'true',
        class:
          'prose prose-sm prose-invert max-w-none flex-1 bg-transparent py-1.5 text-sm text-foreground focus:outline-none',
        role: 'textbox',
      },
      // Prefer plain text and collapse soft line wraps. HTML paste from chat
      // bubbles / browsers often injects a hard break per visual line.
      handlePaste: (view, event) => {
        const clipboard = event.clipboardData;
        if (!clipboard) {
          return false;
        }

        const hasFiles = Array.from(clipboard.files ?? []).some(
          (file) =>
            file.type.startsWith('image/') ||
            file.type.startsWith('video/') ||
            file.type.startsWith('audio/'),
        );
        if (hasFiles) {
          // File paste is handled by the outer shell; suppress ProseMirror's
          // default path so fallback text/HTML does not also insert.
          event.preventDefault();
          return true;
        }

        const plain = clipboard.getData('text/plain');
        if (!plain) {
          return false;
        }

        const normalized = normalizePromptEditorPasteText(plain);
        event.preventDefault();
        if (!normalized) {
          return true;
        }

        const { state, dispatch } = view;
        dispatch(applyPromptEditorPasteText(state, normalized));
        return true;
      },
    },
    extensions: [
      StarterKit.configure({
        blockquote: false,
        bulletList: false,
        codeBlock: false,
        heading: false,
        horizontalRule: false,
        listItem: false,
        orderedList: false,
      }),
      Placeholder.configure({
        placeholder: getPlaceholder,
      }),
      SendOnEnter.configure({
        onEnter: () => {
          onEnter();
          return true;
        },
      }),
      CharacterMention.configure({
        HTMLAttributes: { class: 'mention mention-character' },
        renderText({ node }) {
          return node.attrs.label ?? node.attrs.handle;
        },
      }),
      TeamMention.configure({
        HTMLAttributes: { class: 'mention mention-team' },
        renderText({ node }) {
          return `@${node.attrs.label ?? node.attrs.displayName}`;
        },
        suggestion: {
          char: '@',
          ...buildMentionSuggestion({
            component: TeamMentionList,
            getItems: (query) => {
              const needle = query.toLowerCase();
              const characters = characterMentions.filter(
                (item) =>
                  item.handle.toLowerCase().includes(needle) ||
                  item.label.toLowerCase().includes(needle),
              );
              const team = teamMentions.filter((item) =>
                item.displayName.toLowerCase().includes(needle),
              );
              return [
                ...characters.map((item) => ({
                  avatar: undefined,
                  displayName: `${item.label} (@${item.handle})`,
                  handle: item.handle,
                  id: item.id,
                  isAgent: false,
                  label: item.label,
                  role: 'Character',
                })),
                ...team,
              ];
            },
          }),
          command: ({ editor, props, range }) => {
            const mention = props as {
              displayName?: string;
              handle?: string;
              id: string;
              isAgent?: boolean;
              label?: string;
              role?: string;
            };
            if (mention.role === 'Character') {
              editor
                .chain()
                .focus()
                .insertContentAt(range, {
                  attrs: {
                    handle: mention.handle,
                    id: mention.id,
                    label: mention.label,
                  },
                  type: 'characterMention',
                })
                .run();
              return;
            }
            editor
              .chain()
              .focus()
              .insertContentAt(range, {
                attrs: {
                  displayName: mention.displayName,
                  isAgent: mention.isAgent,
                  role: mention.role,
                  userId: mention.id,
                },
                type: 'teamMention',
              })
              .run();
          },
        },
      }),
      CredentialMention.configure({
        HTMLAttributes: { class: 'mention mention-credential' },
        renderText({ node }) {
          return `!${node.attrs.label ?? node.attrs.handle}`;
        },
        suggestion: {
          char: '!',
          ...buildMentionSuggestion({
            component: CredentialMentionList,
            getItems: (query) =>
              credentialMentions.filter(
                (item) =>
                  item.handle.toLowerCase().includes(query.toLowerCase()) ||
                  item.name.toLowerCase().includes(query.toLowerCase()),
              ),
          }),
        },
      }),
      PromptCommands.configure({
        getItems: (query) => filterPromptCommands(getPromptCommands(), query),
        // A picked skill stays visible as a `/slug` token in the prompt, so
        // deleting the text un-picks it. Sending parses it back out.
        onSelect: insertPromptCommandText,
      }),
    ],
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
  });

  return editor ? (
    <PromptEditorView
      ariaLabel={ariaLabel}
      className={className}
      editor={editor}
      onReady={() => onReady(editor)}
    />
  ) : null;
}
