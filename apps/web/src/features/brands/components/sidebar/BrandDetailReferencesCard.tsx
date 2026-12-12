'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import type { BrandDetailReferencesCardProps } from '@props/pages/brand-detail.props';
import { EnvironmentService } from '@services/core/environment.service';
import Card from '@ui/card/Card';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { Trash2, Upload } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';

export default function BrandDetailReferencesCard({
  brand,
  deletingRefId,
  onUploadReference,
  onDeleteReference,
}: BrandDetailReferencesCardProps) {
  const translate = useTranslations('pages.brandKitSettings.references');

  const hasReferences = brand?.references && brand.references.length > 0;

  return (
    <Card label={translate('brandingReferences')}>
      {hasReferences ? (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {brand.references?.map((ref) => (
              <div key={ref.id} className="group relative aspect-square w-full">
                <Image
                  src={`${EnvironmentService.cdnUrl}/references/${ref.id}`}
                  alt={`Reference ${ref.id}`}
                  className="size-full object-cover"
                  width={300}
                  height={300}
                />

                <div
                  className={cn(
                    'absolute inset-0 flex items-start justify-end bg-black/0 p-1.5 transition-opacity [@media(hover:hover)]:group-hover:bg-black/20' /* design-system-allow-content-color -- hover scrim over a reference image */,
                    hoverRevealClassName(),
                  )}
                >
                  <Button
                    icon={<Trash2 className="size-3.5" />}
                    ariaLabel={translate('deleteReference')}
                    variant={ButtonVariant.DESTRUCTIVE}
                    size={ButtonSize.ICON}
                    className="[&_svg]:size-3.5"
                    isDisabled={deletingRefId === ref.id}
                    onClick={() => onDeleteReference(ref.id)}
                  />
                </div>
              </div>
            ))}
          </div>
          <Button
            variant={ButtonVariant.SECONDARY}
            className="w-full [&_svg]:size-3.5"
            size={ButtonSize.SM}
            wrapperClassName="w-full"
            onClick={onUploadReference}
            icon={<Upload className="size-3.5" />}
            label={translate('uploadReference')}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Alert size="sm" variant="note">
            {translate('noReferenceAssetsYet')}
          </Alert>
          <Button
            variant={ButtonVariant.DEFAULT}
            className="w-full [&_svg]:size-3.5"
            size={ButtonSize.SM}
            wrapperClassName="w-full"
            onClick={onUploadReference}
            icon={<Upload className="size-3.5" />}
            label={translate('uploadReference')}
          />
        </div>
      )}
    </Card>
  );
}
