import type { ICredential } from '@genfeedai/contracts/interfaces';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import { Checkbox } from '@ui/primitives/checkbox';
import { Label } from '@ui/primitives/label';

interface ConnectedAccountChecklistProps {
  /** Prefixes the checkbox ids, so two lists on a page never share one. */
  idPrefix: string;
  credentials: ICredential[];
  selectedIds: string[];
  onChange: (selectedIds: string[]) => void;
}

/** Connected accounts as a plain list of checkboxes, for a dialog. */
export default function ConnectedAccountChecklist({
  credentials,
  idPrefix,
  onChange,
  selectedIds,
}: ConnectedAccountChecklistProps) {
  const toggle = (credentialId: string) => {
    onChange(
      selectedIds.includes(credentialId)
        ? selectedIds.filter((id) => id !== credentialId)
        : [...selectedIds, credentialId],
    );
  };

  return (
    <div className="flex flex-col gap-2">
      {credentials.map((credential) => (
        <Label
          className="flex items-center gap-2 text-sm font-normal leading-normal"
          htmlFor={`${idPrefix}-${credential.id}`}
          key={credential.id}
        >
          <Checkbox
            id={`${idPrefix}-${credential.id}`}
            isChecked={selectedIds.includes(credential.id)}
            onChange={() => toggle(credential.id)}
          />
          <ConnectedAccount
            account={toConnectedAccount(credential)}
            size="xs"
          />
        </Label>
      ))}
    </div>
  );
}
