'use client';

import type { IconComponent } from '@genfeedai/contracts/types/icon';
import { cn } from '@genfeedai/helpers';
import { Input } from '@ui/primitives/input';
import { UploadCloud } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import type { DropzoneInputProps, DropzoneRootProps } from 'react-dropzone';

export interface DropzoneSurfaceProps {
  /** Result of react-dropzone's `getRootProps()`. */
  rootProps: DropzoneRootProps;
  /** Result of react-dropzone's `getInputProps()`. */
  inputProps: DropzoneInputProps;
  isDragActive?: boolean;
  icon?: IconComponent;
  className?: string;
  children: ReactNode;
}

/**
 * Themed drop target for react-dropzone. Callers keep the hook (accept rules,
 * limits, onDrop) and pass its prop getters' results; the surface owns the look.
 */
export function DropzoneSurface({
  rootProps,
  inputProps,
  isDragActive = false,
  icon: Icon = UploadCloud,
  className,
  children,
}: DropzoneSurfaceProps): ReactElement {
  return (
    // ui-guard-allow:hand-built-card -- the shared dropzone primitive: a dashed drop target, not a content card
    <div
      {...rootProps}
      className={cn(
        'flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-border bg-background-secondary px-4 py-6 text-center transition-colors hover:bg-background-tertiary',
        isDragActive && 'border-primary bg-background-tertiary',
        className,
      )}
      data-drag-active={isDragActive || undefined}
    >
      <Input type="file" {...inputProps} />
      <div
        aria-hidden="true"
        className="flex size-9 items-center justify-center rounded-lg bg-background-tertiary text-muted-foreground"
      >
        <Icon className="size-4" />
      </div>
      {children}
    </div>
  );
}
