'use client';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { useTranslations } from 'next-intl';
import LibraryPickerOverlay from '@/features/library-remix/LibraryPickerOverlay';
import type { WorkspaceOverlayHostProps } from '@/props/ui/workspace-overlay-host.props';

/**
 * The only overlay host owned by the universal workspace shell: a centered
 * shared Dialog. The right side belongs to the docked panel, so these overlays
 * never open as a side sheet.
 * Product entity inspection sheets remain outside this host and registered
 * shell overlays may contribute only their trusted metadata.
 */
export default function WorkspaceOverlayHost({
  composerPortalRef,
  content,
  fallbackFocusRef,
  isOpen,
  onDismiss,
  onSelectLibraryReference,
  overlay,
  registration,
  returnFocusRef,
}: WorkspaceOverlayHostProps) {
  const translate = useTranslations('common.workspaceOverlay');
  const isResolved = Boolean(
    overlay && registration && overlay.key === registration.key,
  );

  const description = registration?.presentation.description;

  return (
    <Dialog
      onOpenChange={(nextIsOpen) => {
        if (!nextIsOpen) {
          onDismiss();
        }
      }}
      open={isOpen && isResolved}
    >
      <DialogContent
        {...(description ? {} : { 'aria-describedby': undefined })}
        className="gap-0 overflow-hidden p-0"
        onCloseAutoFocus={(event) => {
          const returnFocusTarget = returnFocusRef.current?.isConnected
            ? returnFocusRef.current
            : fallbackFocusRef.current;
          returnFocusRef.current = null;
          if (!returnFocusTarget?.isConnected) {
            return;
          }

          event.preventDefault();
          returnFocusTarget.focus({ preventScroll: true });
        }}
        onOpenAutoFocus={(event) => event.preventDefault()}
        size="lg"
      >
        <DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-12 text-left">
          <DialogTitle>
            {registration?.presentation.title ?? 'Context inspector'}
          </DialogTitle>
          {description ? (
            <DialogDescription>{description}</DialogDescription>
          ) : null}
        </DialogHeader>

        <DialogBody className="flex min-h-0 flex-col">
          {isResolved && registration ? (
            <div
              className="flex min-h-0 flex-1 flex-col"
              data-workspace-overlay-key={registration.key}
              data-workspace-shell-overlay="true"
            >
              {content ??
                (overlay?.key === 'library-picker' &&
                onSelectLibraryReference ? (
                  <LibraryPickerOverlay onSelect={onSelectLibraryReference} />
                ) : (
                  <div className="p-5 pb-2 text-sm text-muted-foreground">
                    {translate('noContent')}
                  </div>
                ))}
              <div
                className="border-t border-border p-3"
                data-testid="workspace-overlay-composer-slot"
                ref={composerPortalRef}
              />
            </div>
          ) : null}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
