import { openAskGenfeed } from '~platforms/ask-genfeed';
import { markWrittenByGenfeed } from '~platforms/composer-helpers';
import type { PlatformConfig } from '~platforms/config';
import { openLibraryPicker } from '~platforms/library-picker';
import { extractReplyContext } from '~platforms/post-context';
import { openPostShortcut } from '~platforms/post-shortcut';
import { type ReplyMediaKind, runReplyWithMedia } from '~platforms/reply-media';
import { createSourceMenuItem } from '~platforms/source-capture-control';
import { runPageTextAction } from '~platforms/text-action-flow';
import { icons } from '~platforms/ui/icons';
import { showToast } from '~platforms/ui/toast';
import type { MenuGroupSpec, MenuItemSpec } from '~types/genfeed-menu';

interface MenuGroupsOptions {
  /** False in a composer with no post open (a new post), where only the draft actions apply. */
  hasPost?: boolean;
  platform: PlatformConfig | null;
  platformName: string;
  /** The post the composer sits in, on pages that show many (a feed); its text is what replies answer. */
  postRoot?: Element;
  postUrl?: string;
}

const MEDIA_ITEMS: {
  hint?: string;
  icon: string;
  kind: ReplyMediaKind;
  label: string;
}[] = [
  { icon: icons.image, kind: 'image', label: 'Image' },
  { hint: '~30-60s', icon: icons.video, kind: 'video', label: 'Video' },
  { icon: icons.gif, kind: 'gif', label: 'GIF' },
];

/** The actions in the Genfeed menu, grouped by what they do to the reply box. */
export function buildMenuGroups({
  hasPost = true,
  platform,
  platformName,
  postRoot,
  postUrl,
}: MenuGroupsOptions): MenuGroupSpec[] {
  const openPost = (event: 'SHORTCUT_REPLY' | 'SHORTCUT_REMIX') =>
    openPostShortcut(event, {
      ...extractReplyContext(platform, postRoot),
      platform: platformName,
      url: postUrl || window.location.href,
    });
  const generateReply: MenuItemSpec = {
    icon: icons.sparkles,
    id: 'generate-reply',
    label: 'Generate reply',
    run: () => openPost('SHORTCUT_REPLY'),
  };
  const remixPost: MenuItemSpec = {
    icon: icons.shuffle,
    id: 'remix-post',
    label: 'Remix post',
    run: () => openPost('SHORTCUT_REMIX'),
  };

  // The menu's own button has focus after a click, so panels open beside it.
  const askGenfeed: MenuItemSpec = {
    icon: icons.sparkles,
    id: 'ask-genfeed',
    label: 'Ask Genfeed',
    run: () =>
      openAskGenfeed(
        { platform, platformName, post: postRoot, postUrl },
        document.activeElement,
      ),
  };

  // Proofread and Rewrite act on the draft in the composer and only preview it.
  const textActions = (
    [
      ['proofread', 'Proofread', icons.check],
      ['rewrite', 'Rewrite in my voice', icons.edit],
    ] as const
  ).map(
    ([mode, label, icon]): MenuItemSpec => ({
      icon,
      id: mode,
      label,
      run: async (controls) => {
        controls.setStatus('busy', 'Working...');
        try {
          await runPageTextAction(mode, {
            markWritten: markWrittenByGenfeed,
            notify: showToast,
          });
        } finally {
          controls.reset();
        }
      },
    }),
  );

  const mediaItems = MEDIA_ITEMS.map(
    ({ hint, icon, kind, label }): MenuItemSpec => ({
      ariaLabel: `Reply with ${label}`,
      hint,
      icon,
      id: `reply-with-${kind}`,
      label,
      run: (controls) =>
        runReplyWithMedia(kind, { controls, platform, platformName, postRoot }),
    }),
  );

  const fromLibrary: MenuItemSpec = {
    icon: icons.library,
    id: 'attach-from-library',
    isAvailable: () => Boolean(platform?.mediaReply),
    label: 'Attach from Library',
    run: () => openLibraryPicker(platform, document.activeElement),
  };
  const libraryGroup: MenuGroupSpec = { id: 'library', items: [fromLibrary] };

  if (!hasPost) {
    return [{ id: 'write', items: textActions, label: 'Write' }, libraryGroup];
  }

  const saveSource = createSourceMenuItem(platform);

  return [
    {
      id: 'write',
      items: [generateReply, remixPost, askGenfeed, ...textActions],
      label: 'Write',
    },
    {
      id: 'generate',
      isCollapsible: true,
      items: mediaItems,
      label: 'Generate',
    },
    libraryGroup,
    ...(saveSource ? [{ id: 'source', items: [saveSource] }] : []),
  ];
}
