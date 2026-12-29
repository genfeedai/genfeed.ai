'use client';

import { extractMakerFromKey } from '@genfeedai/contracts/constants';
import ModelLogo from '@ui/models/ModelLogo';
import { SelectItem } from '@ui/primitives/select';
import type { ComponentProps } from 'react';

interface ModelSelectItemProps
  extends Omit<ComponentProps<typeof SelectItem>, 'icon'> {
  /** The model the option runs, when its value is not the model's own key. */
  modelKey?: string;
}

/** One model in a select, led by the logo of the company that made it. */
export default function ModelSelectItem({
  modelKey,
  value,
  ...props
}: ModelSelectItemProps) {
  return (
    <SelectItem
      icon={
        <ModelLogo maker={extractMakerFromKey(modelKey ?? value)} size="xs" />
      }
      value={value}
      {...props}
    />
  );
}
