import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import type { CreationDialogProps } from '@/props/creation-dialog.props';

/** Adds something from a library, with a way to make a custom one below it. */
export default function CreationDialog({
  children,
  description,
  footerActions,
  footerDescription,
  isOpen,
  onOpenChange,
  title,
}: CreationDialogProps) {
  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)]" size="xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">{children}</DialogBody>

        <DialogFooter className="items-center gap-3 sm:justify-between sm:space-x-0">
          <p className="text-sm text-muted-foreground">{footerDescription}</p>
          {footerActions}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
