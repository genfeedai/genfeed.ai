import { Input } from '@ui/primitives/input';
import SettingsRow from '@ui/settings/SettingsRow';
import { useState } from 'react';
import type { SavedInputRowProps } from '@/features/admin/props/customer-settings.props';

/**
 * A text setting that saves in place: when the field loses focus, or on Enter.
 * A value that cannot be saved stays in the field with what is wrong with it.
 */
export default function SavedInputRow({
  description,
  id,
  inputMode,
  label,
  onSave,
  placeholder,
  validate,
  value,
}: SavedInputRowProps) {
  // Text typed but not saved yet.
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const commit = () => {
    const next = draft?.trim();
    if (next === undefined || next === value) {
      setDraft(null);
      setError(null);
      return;
    }
    const problem = validate(next);
    setError(problem);
    if (problem) {
      return;
    }
    setDraft(null);
    onSave(next);
  };

  return (
    <SettingsRow
      description={description}
      error={error}
      htmlFor={id}
      label={label}
    >
      <Input
        aria-invalid={error ? true : undefined}
        id={id}
        inputMode={inputMode}
        onBlur={commit}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            commit();
          }
        }}
        placeholder={placeholder}
        value={draft ?? value}
      />
    </SettingsRow>
  );
}
