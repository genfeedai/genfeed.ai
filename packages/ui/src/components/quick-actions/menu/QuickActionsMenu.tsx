'use client';

import { ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import type { IQuickAction } from '@genfeedai/contracts/interfaces/ui/quick-actions.interface';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { QuickActionsMenuProps } from '@genfeedai/props/content/quick-actions.props';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import Spinner from '@ui/primitives/spinner';
import {
  QUICK_ACTION_MENU_TRIGGER_SIZE_CLASSES,
  QUICK_ACTION_TRIGGER_CLASS,
} from '@ui/quick-actions/quick-actions.constants';
import {
  ArrowRightLeft,
  ClipboardCheck,
  Crop,
  EllipsisVertical,
  Library,
  type LucideIcon,
  MessageSquareText,
  SlidersHorizontal,
  Stamp,
  TriangleAlert,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

const NESTED_ACTION_GROUPS = [
  {
    key: 'reframe',
    ids: [
      'portrait',
      'landscape',
      'square',
      'resize-portrait',
      'resize-landscape',
      'resize-square',
    ],
  },
  { key: 'convert', ids: ['convert-to-video', 'gif'] },
  { key: 'prompt', ids: ['copy-prompt', 'use-prompt'] },
] as const;

/** Every submenu trigger carries an icon, like the actions beside it. */
const SUBMENU_ICONS: Record<string, LucideIcon> = {
  Branding: Stamp,
  Danger: TriangleAlert,
  Library,
  Review: ClipboardCheck,
  Transform: SlidersHorizontal,
  convert: ArrowRightLeft,
  prompt: MessageSquareText,
  reframe: Crop,
};

function stopPropagation(event: { stopPropagation: () => void }) {
  event.stopPropagation();
}

function SubmenuTrigger({
  iconKey,
  label,
}: {
  iconKey: string;
  label: string;
}) {
  const Icon = SUBMENU_ICONS[iconKey];
  return (
    <DropdownMenuSubTrigger className="text-xs font-medium">
      {Icon ? <Icon aria-hidden="true" className="size-4 shrink-0" /> : null}
      <span className="flex-1 text-left">{label}</span>
    </DropdownMenuSubTrigger>
  );
}

function ActionItem({
  action,
  onActionClick,
}: {
  action: IQuickAction;
  onActionClick: QuickActionsMenuProps['onActionClick'];
}) {
  const title =
    action.tooltip && action.tooltip !== action.label
      ? action.tooltip
      : undefined;

  return (
    <DropdownMenuItem
      aria-busy={action.isLoading || undefined}
      disabled={action.isDisabled || action.isLoading}
      onSelect={() => onActionClick(action)}
      title={title}
      className={cn(
        'text-xs font-medium',
        action.variant === 'error' &&
          'text-destructive hover:bg-destructive hover:text-destructive-foreground focus:bg-destructive focus:text-destructive-foreground',
      )}
    >
      {action.isLoading ? (
        <Spinner
          aria-hidden="true"
          ariaLabel={undefined}
          size={ComponentSize.XS}
          className="shrink-0"
        />
      ) : action.icon ? (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {action.icon}
        </span>
      ) : null}
      <span className="flex-1 text-left">{action.label}</span>
    </DropdownMenuItem>
  );
}

/**
 * One level of the menu: submenus first, a divider, then the plain actions.
 * Every level follows the same order so folders and actions never interleave.
 */
function SectionActions({
  actions,
  onActionClick,
}: {
  actions: IQuickAction[];
  onActionClick: QuickActionsMenuProps['onActionClick'];
}) {
  const translate = useTranslations('ui.quickActions.groups');
  const groups = NESTED_ACTION_GROUPS.map((group) => ({
    ...group,
    children: actions.filter((action) =>
      (group.ids as readonly string[]).includes(action.id),
    ),
  })).filter((group) => group.children.length > 0);
  const nestedIds = new Set<string>(groups.flatMap((group) => [...group.ids]));
  const leaves = actions.filter((action) => !nestedIds.has(action.id));

  return (
    <>
      {groups.map((group) => (
        <DropdownMenuSub key={group.key}>
          <SubmenuTrigger iconKey={group.key} label={translate(group.key)} />
          <DropdownMenuSubContent
            collisionPadding={8}
            data-quick-actions-dropdown="true"
            onClick={stopPropagation}
            onPointerDown={stopPropagation}
          >
            {group.children.map((child) => (
              <ActionItem
                key={child.id}
                action={child}
                onActionClick={onActionClick}
              />
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ))}
      {groups.length > 0 && leaves.length > 0 ? (
        <DropdownMenuSeparator />
      ) : null}
      {leaves.map((action) => (
        <ActionItem
          key={action.id}
          action={action}
          onActionClick={onActionClick}
        />
      ))}
    </>
  );
}

export default function QuickActionsMenu({
  actions,
  isMenuOpen,
  setIsMenuOpen,
  size = ComponentSize.SM,
  onActionClick,
  triggerClassName,
}: QuickActionsMenuProps): React.ReactNode {
  const translate = useTranslations('ui.quickActions');
  if (actions.length === 0) {
    return null;
  }

  const sections = new Map<string, IQuickAction[]>();
  const directActions: IQuickAction[] = [];
  for (const action of actions) {
    if (!action.sectionLabel) {
      directActions.push(action);
      continue;
    }
    const group = sections.get(action.sectionLabel) ?? [];
    group.push(action);
    sections.set(action.sectionLabel, group);
  }

  return (
    <DropdownMenu open={isMenuOpen} onOpenChange={setIsMenuOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          withWrapper={false}
          variant={ButtonVariant.UNSTYLED}
          tooltip={translate('more')}
          tooltipPosition="top"
          className={cn(
            QUICK_ACTION_TRIGGER_CLASS,
            triggerClassName ?? QUICK_ACTION_MENU_TRIGGER_SIZE_CLASSES[size],
          )}
          ariaLabel={translate('more')}
        >
          <EllipsisVertical aria-hidden="true" className="size-4" />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        collisionPadding={8}
        data-quick-actions-dropdown="true"
        data-testid="quick-actions-menu"
        className="min-w-40"
        onClick={stopPropagation}
        onPointerDown={stopPropagation}
      >
        {Array.from(sections, ([label, sectionActions]) => (
          <DropdownMenuSub key={label}>
            <SubmenuTrigger iconKey={label} label={label} />
            <DropdownMenuSubContent
              collisionPadding={8}
              data-quick-actions-dropdown="true"
              onClick={stopPropagation}
              onPointerDown={stopPropagation}
            >
              <SectionActions
                actions={sectionActions}
                onActionClick={onActionClick}
              />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ))}
        {sections.size > 0 && directActions.length > 0 ? (
          <DropdownMenuSeparator />
        ) : null}
        {directActions.map((action) => (
          <ActionItem
            key={action.id}
            action={action}
            onActionClick={onActionClick}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
