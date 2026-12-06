'use client';

import type { AssetScope } from '@genfeedai/contracts';
import { DropdownDirection } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import DropdownPrompt from '@ui/dropdowns/prompt/DropdownPrompt';
import DropdownScope from '@ui/dropdowns/scope/DropdownScope';
import DropdownStatus from '@ui/dropdowns/status/DropdownStatus';

type IngredientContextActionsProps = {
  contextActions: { id: string }[];
  selectedIngredient: IIngredient;
  onCopy?: (ingredient: IIngredient) => void;
  onReprompt?: (ingredient: IIngredient) => void;
  onRefresh?: () => void;
  onScopeChange?: (scope: AssetScope, updatedItem?: IIngredient) => void;
  dropdownButtonClassName: string;
  sharedShellClassName: string;
};

export default function IngredientContextActions({
  contextActions,
  selectedIngredient,
  onCopy,
  onReprompt,
  onRefresh,
  onScopeChange,
  dropdownButtonClassName,
  sharedShellClassName,
}: IngredientContextActionsProps): React.ReactNode {
  const visibleIds = new Set(contextActions.map((action) => action.id));

  return (
    <div
      data-testid="context-actions-group"
      className={cn(sharedShellClassName, 'flex items-center gap-1')}
    >
      {visibleIds.has('prompt') && (
        <DropdownPrompt
          promptText={selectedIngredient.promptText ?? ''}
          direction={DropdownDirection.UP}
          className={dropdownButtonClassName}
          onCopy={onCopy ? () => onCopy(selectedIngredient) : undefined}
          onReprompt={
            onReprompt ? () => onReprompt(selectedIngredient) : undefined
          }
        />
      )}

      {visibleIds.has('status') && (
        <DropdownStatus
          entity={selectedIngredient}
          onStatusChange={onRefresh}
          className={dropdownButtonClassName}
        />
      )}

      {visibleIds.has('scope') && (
        <DropdownScope
          item={selectedIngredient}
          className={dropdownButtonClassName}
          onScopeChange={(scope, updatedItem) => {
            onScopeChange?.(scope, updatedItem as IIngredient);
            onRefresh?.();
          }}
        />
      )}
    </div>
  );
}
