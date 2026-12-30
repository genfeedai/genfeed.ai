import { ButtonVariant } from '@genfeedai/contracts';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { BrandsService } from '@services/social/brands.service';
import { Button } from '@ui/primitives/button';
import { Label } from '@ui/primitives/label';
import { Textarea } from '@ui/primitives/textarea';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import type { BrandGuidelinesEditorProps } from '@/features/brands/props/brand-guidelines-editor.props';

/**
 * The brand's free-text guidelines (`brand.text`), which are sent with every
 * generation. Mount it with the brand id as key so each brand gets its own draft.
 */
export default function BrandGuidelinesEditor({
  brandId,
  savedText,
  onRefreshBrand,
}: BrandGuidelinesEditorProps) {
  const t = useTranslations('pages.brandKitSettings.guidelines');
  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );
  // Null until the user types, so a refreshed brand shows through.
  const [draft, setDraft] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const text = draft ?? savedText;

  async function save() {
    setIsSaving(true);
    try {
      const service = await getBrandsService();
      await service.patch(brandId, { text: text.trim() });
      await onRefreshBrand();
      setDraft(null);
      toast.success(t('saved'));
    } catch (error) {
      logger.error('PATCH brand guidelines failed', error);
      toast.error(t('failed'));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="brand-guidelines">{t('label')}</Label>
      <p className="text-xs text-muted-foreground">{t('helper')}</p>
      <Textarea
        id="brand-guidelines"
        disabled={isSaving}
        rows={4}
        value={text}
        onChange={(event) => setDraft(event.target.value)}
      />
      <Button
        variant={ButtonVariant.SECONDARY}
        isDisabled={isSaving || text.trim() === savedText.trim()}
        onClick={save}
      >
        {isSaving ? t('saving') : t('save')}
      </Button>
    </div>
  );
}
