import { Checkbox } from '@ui/primitives/checkbox';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { ConsentPermissionListProps } from '@/features/auth/props/consent-permission-list.props';
import type { ConsentScopeTile } from './consent-scopes';

const LIST_CLASS = 'grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm';

/**
 * What the client gets, what the user may add, and what this connection leaves
 * out. An added permission stays in its own group, so nothing moves on a tick.
 */
export default function ConsentPermissionList({
  clientName,
  isDisabled,
  onToggle,
  tiles,
}: ConsentPermissionListProps): ReactNode {
  const translate = useTranslations('common.oauth.consent.request');
  const optional = tiles.filter((tile) => tile.addableScopes.length > 0);
  const excluded = tiles.filter((tile) => tile.isDisabled);
  const requested = tiles.filter(
    (tile) => !optional.includes(tile) && !excluded.includes(tile),
  );

  function renderPermission({ icon: Icon, key }: ConsentScopeTile): ReactNode {
    return (
      <>
        <Icon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0">{translate(`tiles.${key}`)}</span>
      </>
    );
  }

  return (
    <SettingsSection>
      {requested.length > 0 && (
        <SettingsSection
          className="gap-3"
          title={translate('scopesLabel', { clientName })}
        >
          <ul className={LIST_CLASS}>
            {requested.map((tile) => (
              <li className="flex items-center gap-2" key={tile.key}>
                {renderPermission(tile)}
              </li>
            ))}
          </ul>
        </SettingsSection>
      )}
      {optional.length > 0 && (
        <SettingsSection
          className="gap-3"
          description={translate('addHint', { clientName })}
          title={translate('optionalLabel')}
        >
          <ul className={LIST_CLASS}>
            {optional.map(({ isGranted, key }) => (
              <li key={key}>
                <Checkbox
                  isChecked={isGranted}
                  isDisabled={isDisabled}
                  label={translate(`tiles.${key}`)}
                  name={`consent-add-${key}`}
                  onChange={(event) => onToggle(key, event.target.checked)}
                />
              </li>
            ))}
          </ul>
        </SettingsSection>
      )}
      {excluded.length > 0 && (
        <SettingsSection className="gap-3" title={translate('excludedLabel')}>
          <ul className={`${LIST_CLASS} text-muted-foreground`}>
            {excluded.map((tile) => (
              <li
                aria-disabled="true"
                className="flex items-center gap-2"
                key={tile.key}
              >
                {renderPermission(tile)}
              </li>
            ))}
          </ul>
        </SettingsSection>
      )}
    </SettingsSection>
  );
}
