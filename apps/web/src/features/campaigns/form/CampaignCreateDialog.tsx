'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonVariant } from '@genfeedai/contracts';
import { createPublishingCampaignRoute } from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isBrandResourceReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { CampaignsService } from '@services/content/campaigns.service';
import { logger } from '@services/core/logger.service';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Sparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { CampaignCreateDialogProps } from '@/features/campaigns/props/campaign-setup.props';

const EXAMPLES = ['launch', 'education', 'feature', 'stories'] as const;

export default function CampaignCreateDialog({
  onClose,
}: CampaignCreateDialogProps) {
  const t = useTranslations('pages.publishing.campaigns');
  const scope = useCollectionScope();
  const { brands } = useBrand();
  const { href } = useOrgUrl();
  const router = useRouter();
  const queryClient = useQueryClient();
  const getService = useAuthedService((token: string) =>
    CampaignsService.getInstance(token),
  );
  const [selectedBrandId, setSelectedBrandId] = useState('');
  const brandId =
    scope.pageScope === 'brand'
      ? (scope.brandId ?? '')
      : selectedBrandId || (brands.length === 1 ? (brands[0]?.id ?? '') : '');
  const [name, setName] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState('');
  const request = useRef({ fingerprint: '', key: '' });
  const isSubmitting = useRef(false);

  async function generate() {
    if (
      isSubmitting.current ||
      !name.trim() ||
      !isBrandResourceReady({ ...scope, brandId })
    )
      return;
    isSubmitting.current = true;
    setIsGenerating(true);
    setError('');
    const fingerprint = JSON.stringify([brandId, name.trim()]);
    if (request.current.fingerprint !== fingerprint)
      request.current = { fingerprint, key: crypto.randomUUID() };
    try {
      const service = await getService();
      const campaign = await service.generatePlan({
        brandId,
        name: name.trim(),
        idempotencyKey: request.current.key,
      });
      await queryClient.invalidateQueries({ queryKey: ['publish-campaigns'] });
      router.push(href(createPublishingCampaignRoute(campaign.id)));
    } catch (cause) {
      logger.error('Failed to generate campaign plan', cause);
      setError(t('setup.failed'));
    } finally {
      isSubmitting.current = false;
      setIsGenerating(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isGenerating) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={!isGenerating}
        className="sm:max-w-xl"
        onEscapeKeyDown={(event) => {
          if (isGenerating) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (isGenerating) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('newCampaign')}</DialogTitle>
        </DialogHeader>
        <Form
          className="min-h-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            void generate();
          }}
        >
          <DialogBody className="flex flex-col gap-4">
            {scope.pageScope === 'org' && brands.length !== 1 ? (
              <Field htmlFor="campaign-brand" label={t('columns.brand')}>
                <Select
                  value={brandId}
                  onValueChange={setSelectedBrandId}
                  disabled={isGenerating}
                >
                  <SelectTrigger id="campaign-brand">
                    <SelectValue placeholder={t('selectBrand')} />
                  </SelectTrigger>
                  <SelectContent>
                    {brands.map((brand) => (
                      <SelectItem
                        className="normal-case"
                        key={brand.id}
                        value={brand.id}
                      >
                        {brand.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : null}
            <Field
              helpText={t('setup.brandContext', {
                brand:
                  brands.find((brand) => brand.id === brandId)?.label ??
                  t('setup.selectedBrand'),
              })}
              htmlFor="campaign-idea"
              label={t('setup.idea')}
            >
              <Input
                autoFocus
                value={name}
                maxLength={200}
                disabled={isGenerating}
                placeholder={t('setup.placeholder')}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">{t('setup.examples')}</p>
              <OptionTileGroup
                ariaLabel={t('setup.examples')}
                className="sm:grid-cols-2"
                columns={1}
                isDisabled={isGenerating}
                onValueChange={(example) =>
                  setName(t(`setup.examplesList.${example}.idea`))
                }
                value={EXAMPLES.find(
                  (example) => t(`setup.examplesList.${example}.idea`) === name,
                )}
              >
                {EXAMPLES.map((example) => (
                  <OptionTile
                    description={t(`setup.examplesList.${example}.description`)}
                    key={example}
                    title={t(`setup.examplesList.${example}.title`)}
                    value={example}
                  />
                ))}
              </OptionTileGroup>
            </div>
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <p className="text-sm text-muted-foreground">{t('setup.next')}</p>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant={ButtonVariant.GHOST}
              isDisabled={isGenerating}
              onClick={onClose}
            >
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              isDisabled={
                isGenerating ||
                !name.trim() ||
                !isBrandResourceReady({ ...scope, brandId })
              }
            >
              <Sparkles className="size-4" />
              {t(isGenerating ? 'setup.generating' : 'setup.generate')}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
