'use client';

import { extractMakerFromKey } from '@genfeedai/contracts/constants';
import ModelLogo from '@ui/models/ModelLogo';
import { SelectValue } from '@ui/primitives/select';
import type { ComponentProps } from 'react';

interface ModelSelectValueProps extends ComponentProps<typeof SelectValue> {
  /** The model that is chosen. Without one (Auto, inherit) no logo shows. */
  modelKey?: string;
}

/**
 * The closed control of a model select: the maker's logo beside the name. The
 * list mounts when it opens, so its item icons cannot be copied from there.
 */
export default function ModelSelectValue({
  modelKey,
  ...props
}: ModelSelectValueProps) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {modelKey ? (
        <ModelLogo maker={extractMakerFromKey(modelKey)} size="xs" />
      ) : null}
      <SelectValue {...props} />
    </span>
  );
}
