'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import {
  SHELL_CHROME_FOCUS_CLASS,
  SHELL_ICON_BUTTON_CLASS,
  SHELL_ICON_CLASS,
} from '@ui-constants/shell-chrome.constant';
import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { isValidElement, type ReactNode, useState } from 'react';

/** A search field passed with a non-empty `value` is filtering the page. */
function hasActiveQuery(node: ReactNode): boolean {
  if (!isValidElement<{ value?: unknown }>(node)) {
    return false;
  }
  const { value } = node.props;
  return typeof value === 'string' && value.trim() !== '';
}

type TopbarSearchProps = {
  /** The page's search field (with its Filters inside, when it has them). */
  children: ReactNode;
};

/**
 * A page's search in the top bar: one icon that opens the page's own search
 * field under it. The field does not fit the bar's row beside the switchers
 * and the breadcrumb. A dot on the icon says a query is filtering the page.
 */
export default function TopbarSearch({ children }: TopbarSearchProps) {
  const translate = useTranslations('ui.sectionTopbar');
  const [isOpen, setIsOpen] = useState(false);
  const label = translate('search');

  return (
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <PopoverTrigger asChild>
        <Button
          ariaLabel={label}
          className={cn(
            'relative',
            SHELL_ICON_BUTTON_CLASS,
            SHELL_CHROME_FOCUS_CLASS,
          )}
          data-active={isOpen ? 'true' : 'false'}
          data-testid="section-topbar-search"
          size={ButtonSize.ICON}
          tooltip={label}
          variant={isOpen ? ButtonVariant.SECONDARY : ButtonVariant.GHOST}
          withWrapper={false}
        >
          <Search aria-hidden="true" className={SHELL_ICON_CLASS} />
          {hasActiveQuery(children) ? (
            <Badge
              aria-hidden="true"
              className="absolute right-1 top-1"
              isDot
              variant="info"
            />
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-auto p-1.5"
        data-testid="section-topbar-leading"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
