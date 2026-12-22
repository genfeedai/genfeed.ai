'use client';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { Switch } from '@ui/primitives/switch';
import { useTranslations } from 'next-intl';
import type { AppSidebarCustomizeDialogProps } from '@/props/ui/app-sidebar.props';

/** Every page with a switch: on keeps it in the sidebar, off leaves it in More. */
export default function AppSidebarCustomizeDialog({
  isOpen,
  onKeepChange,
  onOpenChange,
  pages,
}: AppSidebarCustomizeDialogProps) {
  const translate = useTranslations('common.appSidebar');

  return (
    <Dialog onOpenChange={onOpenChange} open={isOpen}>
      <DialogContent data-testid="app-sidebar-customize" size="sm">
        <DialogHeader>
          <DialogTitle>{translate('customize')}</DialogTitle>
          <DialogDescription>{translate('customizeHint')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="flex flex-col gap-3">
            {pages.map((page) => (
              <li key={page.id}>
                <Switch
                  isChecked={page.isKept}
                  label={
                    <span className="flex items-center gap-2">
                      <page.icon
                        aria-hidden="true"
                        className="size-4 text-muted-foreground"
                      />
                      {page.label}
                    </span>
                  }
                  onCheckedChange={(isKept) => onKeepChange(page.id, isKept)}
                />
              </li>
            ))}
          </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
