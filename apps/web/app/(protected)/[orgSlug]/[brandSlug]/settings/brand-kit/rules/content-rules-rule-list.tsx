import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import { HARNESS_RULE_PLATFORMS } from '@genfeedai/contracts/constants';
import { getPlatformIcon } from '@genfeedai/helpers/ui/platform-icon/platform-icon.helper';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { Input } from '@ui/primitives/input';
import { ChevronDown, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ClipboardEvent } from 'react';
import type {
  HarnessRuleListProps,
  HarnessRuleRow,
} from '@/features/settings/props/content-rules.props';
import { createRuleRow } from './content-rules-rows.helpers';

const LINE_BREAK_PATTERN = /\r?\n/;
const MAX_TRIGGER_ICONS = 3;

function platformName(platform: string): string {
  return formatPlatformLabel(platform) ?? platform;
}

/** The rules of one field, a row each, with the platforms every rule is for. */
export default function ContentRulesRuleList({
  field,
  onChange,
  rows,
}: HarnessRuleListProps) {
  const translate = useTranslations('pages.brandHarnessSettings');
  const label = translate(`fields.${field}.label`);

  const changeRow = (id: string, next: Partial<HarnessRuleRow>) =>
    onChange(
      field,
      rows.map((row) => (row.id === id ? { ...row, ...next } : row)),
    );

  /** A pasted list becomes a row per line, like the text box it replaces. */
  const handlePaste = (
    event: ClipboardEvent<HTMLInputElement>,
    row: HarnessRuleRow,
  ) => {
    const lines = event.clipboardData
      .getData('text')
      .split(LINE_BREAK_PATTERN)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length < 2) {
      return;
    }
    event.preventDefault();
    const pasted = lines.map((line) => createRuleRow(line, row.platforms));
    onChange(
      field,
      rows.flatMap((item) => {
        if (item.id !== row.id) {
          return [item];
        }
        return item.text.trim() ? [item, ...pasted] : pasted;
      }),
    );
  };

  return (
    <div className="space-y-2">
      {rows.length > 0 ? (
        <ul className="space-y-3 sm:space-y-2">
          {rows.map((row, index) => {
            const position = index + 1;
            const names = row.platforms.map(platformName);
            const hiddenIcons = row.platforms.length - MAX_TRIGGER_ICONS;
            return (
              <li
                className="flex flex-wrap items-center gap-2 sm:flex-nowrap"
                key={row.id}
              >
                <div className="w-full min-w-0 sm:flex-1">
                  <Input
                    aria-label={translate('rules.text', { label, position })}
                    onChange={(event) =>
                      changeRow(row.id, { text: event.target.value })
                    }
                    onPaste={(event) => handlePaste(event, row)}
                    value={row.text}
                  />
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      aria-label={translate('rules.platforms', {
                        label,
                        platforms:
                          names.length > 0
                            ? names.join(', ')
                            : translate('rules.allPlatforms'),
                        position,
                      })}
                      className="flex-1 justify-between sm:w-40 sm:flex-none"
                      size={ButtonSize.SM}
                      textTransform="capitalize"
                      variant={ButtonVariant.SECONDARY}
                      withWrapper={false}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {row.platforms
                          .slice(0, MAX_TRIGGER_ICONS)
                          .map((platform) => (
                            <span key={platform}>
                              {getPlatformIcon(platform, 'size-3.5 shrink-0')}
                            </span>
                          ))}
                        {names.length === 0
                          ? translate('rules.allPlatforms')
                          : null}
                        {names.length === 1 ? names[0] : null}
                        {hiddenIcons > 0 ? `+${hiddenIcons}` : null}
                      </span>
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuCheckboxItem
                      checked={row.platforms.length === 0}
                      onCheckedChange={() =>
                        changeRow(row.id, { platforms: [] })
                      }
                      onSelect={(event) => event.preventDefault()}
                    >
                      {translate('rules.allPlatforms')}
                    </DropdownMenuCheckboxItem>
                    {HARNESS_RULE_PLATFORMS.map((platform) => (
                      <DropdownMenuCheckboxItem
                        checked={row.platforms.includes(platform)}
                        key={platform}
                        onCheckedChange={(isChecked) =>
                          changeRow(row.id, {
                            platforms: HARNESS_RULE_PLATFORMS.filter((item) =>
                              item === platform
                                ? isChecked
                                : row.platforms.includes(item),
                            ),
                          })
                        }
                        onSelect={(event) => event.preventDefault()}
                      >
                        <span className="flex items-center gap-2">
                          {getPlatformIcon(platform, 'size-4 shrink-0')}
                          {platformName(platform)}
                        </span>
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button
                  aria-label={translate('rules.remove', { label, position })}
                  onClick={() =>
                    onChange(
                      field,
                      rows.filter((item) => item.id !== row.id),
                    )
                  }
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                >
                  <X className="size-4" />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <Button
        aria-label={translate('rules.addTo', { label })}
        onClick={() => onChange(field, [...rows, createRuleRow()])}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
        withWrapper={false}
      >
        {translate('rules.add')}
      </Button>
    </div>
  );
}
