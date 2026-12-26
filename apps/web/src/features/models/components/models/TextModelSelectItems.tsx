import type { IFieldOption } from '@genfeedai/contracts/interfaces';
import ModelSelectItem from '@ui/models/ModelSelectItem';

type TextModelSelectItemsProps = {
  options: readonly IFieldOption[];
  /** The saved model key. It stays listed even when it is no longer enabled. */
  savedKey: string;
};

export default function TextModelSelectItems({
  options,
  savedKey,
}: TextModelSelectItemsProps) {
  const isSavedKeyMissing =
    Boolean(savedKey) && !options.some((option) => option.value === savedKey);

  return (
    <>
      {options.map((option) => (
        <ModelSelectItem key={option.value} value={option.value}>
          {option.label}
        </ModelSelectItem>
      ))}
      {isSavedKeyMissing ? (
        <ModelSelectItem value={savedKey}>{savedKey}</ModelSelectItem>
      ) : null}
    </>
  );
}
