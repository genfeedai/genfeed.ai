import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { getModelBrandIcon } from '@genfeedai/helpers/ui/icons/model-brand-icon';
import { ListRow } from '@ui/lists/list-row/ListRow';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button, Button as PrimitiveButton } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { Input } from '@ui/primitives/input';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { Ellipsis } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import type {
  ByokProviderKeyFormProps,
  ByokProviderRowProps,
} from '@/features/settings/props/byok-provider-row.props';

const WWW_PREFIX_PATTERN = /^www\./;

function providerFaviconDomain(docsUrl: string): string | null {
  try {
    return new URL(docsUrl).hostname.replace(WWW_PREFIX_PATTERN, '');
  } catch {
    return null;
  }
}

function ProviderLogo({
  provider,
  docsUrl,
  label,
  size = 'md',
}: {
  provider: string;
  docsUrl: string;
  label: string;
  size?: 'md' | 'lg';
}) {
  const BrandIcon = getModelBrandIcon(provider);
  const domain = useMemo(() => providerFaviconDomain(docsUrl), [docsUrl]);
  const [faviconFailed, setFaviconFailed] = useState(false);
  const shell = size === 'lg' ? 'size-10 rounded-lg' : 'size-8 rounded-lg';
  const icon = size === 'lg' ? 'size-6' : 'size-4';

  if (BrandIcon) {
    return (
      <div
        className={`flex shrink-0 items-center justify-center border border-border bg-muted/40 text-foreground ${shell}`}
        aria-hidden
      >
        <BrandIcon className={icon} />
      </div>
    );
  }

  if (domain && !faviconFailed) {
    return (
      <div
        className={`flex shrink-0 items-center justify-center overflow-hidden border border-border bg-muted/40 ${shell}`}
      >
        <Image
          unoptimized
          src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`}
          alt=""
          width={size === 'lg' ? 24 : 16}
          height={size === 'lg' ? 24 : 16}
          className={icon}
          onError={() => setFaviconFailed(true)}
        />
      </div>
    );
  }

  return (
    <SimpleTooltip label={label}>
      <div
        className={`flex shrink-0 items-center justify-center border border-border bg-muted/40 text-sm font-semibold uppercase text-muted-foreground ${shell}`}
        aria-hidden
      >
        {label.slice(0, 1)}
      </div>
    </SimpleTooltip>
  );
}

/**
 * One provider in the Integrations list. A provider is something you can add
 * a key for, not a record, so it is a row in a bordered list, never a table.
 * With a key, the row shows the masked key under the name and the
 * organization's avatar; its menu replaces or removes the key.
 */
export default function ByokProviderRow({
  canAddKey,
  isMixed = false,
  isRemoving,
  onAddKey,
  onRemoveKey,
  organization,
  providerStatus,
}: ByokProviderRowProps) {
  const translate = useTranslations('pages.connectors.apiKeys');
  const isConnected = providerStatus.hasKey && providerStatus.isEnabled;

  return (
    <ListRow
      data-testid={`provider-${providerStatus.provider}`}
      density="compact"
      description={providerStatus.description || undefined}
      leading={
        <ProviderLogo
          docsUrl={providerStatus.docsUrl}
          label={providerStatus.label}
          provider={providerStatus.provider}
        />
      }
      meta={
        isConnected && !isMixed && providerStatus.maskedKey ? (
          <code className="font-mono text-xs">{providerStatus.maskedKey}</code>
        ) : undefined
      }
      title={providerStatus.label}
      trailing={
        <div className="flex items-center gap-2">
          {isMixed ? (
            <MixedBadge
              testId={`mixed-badge-provider-${providerStatus.provider}`}
            />
          ) : null}
          {isConnected && !isMixed && organization ? (
            <SimpleTooltip label={organization.label}>
              <span data-testid="provider-key-organization">
                <BrandAvatar
                  alt={organization.label}
                  name={organization.label}
                  size="xs"
                  src={organization.logoUrl}
                />
              </span>
            </SimpleTooltip>
          ) : null}
          {!isConnected && canAddKey ? (
            <Button
              ariaLabel={translate('addKeyFor', {
                provider: providerStatus.label,
              })}
              label={translate('addKey')}
              onClick={onAddKey}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            />
          ) : null}
          {isConnected ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  ariaLabel={translate('keyActions', {
                    provider: providerStatus.label,
                  })}
                  icon={<Ellipsis aria-hidden="true" className="size-4" />}
                  isDisabled={isRemoving}
                  size={ButtonSize.ICON}
                  variant={ButtonVariant.GHOST}
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canAddKey ? (
                  <DropdownMenuItem onSelect={onAddKey}>
                    {translate('replaceKey')}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem asChild>
                  <a
                    href={providerStatus.docsUrl}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {translate('getApiKey')}
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={onRemoveKey}
                >
                  {translate('removeKey')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      }
    />
  );
}

/**
 * The key form for one provider, shown in place above the list: never a
 * dialog over the Connectors modal.
 */
export function ByokProviderKeyForm({
  apiKeyValue,
  apiSecretValue,
  isSaving,
  isValidating,
  onApiKeyChange,
  onApiSecretChange,
  onCancel,
  onValidateAndSave,
  providerStatus,
}: ByokProviderKeyFormProps) {
  const translate = useTranslations('pages.connectors.apiKeys');
  const isConnected = providerStatus.hasKey && providerStatus.isEnabled;
  const isSaveDisabled =
    !apiKeyValue.trim() ||
    (providerStatus.requiresSecret && !apiSecretValue.trim()) ||
    isValidating ||
    isSaving;

  return (
    <section
      aria-labelledby="byok-key-form-title"
      className="flex flex-col gap-3 border-b border-border pb-6"
      data-testid="provider-key-form"
    >
      <div className="flex items-center gap-3">
        <ProviderLogo
          docsUrl={providerStatus.docsUrl}
          label={providerStatus.label}
          provider={providerStatus.provider}
        />
        <h2 className="text-sm font-medium" id="byok-key-form-title">
          {translate(isConnected ? 'replaceKeyTitle' : 'addKeyTitle', {
            provider: providerStatus.label,
          })}
        </h2>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={translate('apiKey')}
          autoComplete="off"
          autoFocus
          className="max-w-sm"
          onChange={(event) => onApiKeyChange(event.target.value)}
          placeholder={translate('enterApiKey')}
          type="password"
          value={apiKeyValue}
        />
        {providerStatus.requiresSecret ? (
          <Input
            aria-label={translate('apiSecret')}
            autoComplete="off"
            className="max-w-sm"
            onChange={(event) => onApiSecretChange(event.target.value)}
            placeholder={translate('enterApiSecret')}
            type="password"
            value={apiSecretValue}
          />
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          isDisabled={isSaveDisabled}
          isLoading={isValidating || isSaving}
          label={translate('validateAndSave')}
          onClick={onValidateAndSave}
          size={ButtonSize.SM}
        />
        <Button
          isDisabled={isValidating || isSaving}
          label={translate('cancel')}
          onClick={onCancel}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
        />
        <PrimitiveButton
          asChild
          size={ButtonSize.INLINE}
          variant={ButtonVariant.LINK}
        >
          <a
            href={providerStatus.docsUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {translate('getApiKey')}
          </a>
        </PrimitiveButton>
      </div>
    </section>
  );
}
