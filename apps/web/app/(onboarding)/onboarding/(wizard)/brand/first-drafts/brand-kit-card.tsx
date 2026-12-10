import { BrandPreviewSurface } from '@/features/brands/components/brand-kit/BrandKitLocalPreview';
import type { FirstDraftsBrandKitCardProps } from '@/features/onboarding/props/first-drafts.props';

/**
 * The brand kit as the scan read it: name, logo, colours and what the link says.
 * The wrapper keeps the 16:9 card inside a grid cell: a grid item with an aspect
 * ratio sizes itself to its content and spills past a phone's width.
 */
export default function BrandKitCard({
  brandName,
  link = '',
  summary,
  tone = '',
}: FirstDraftsBrandKitCardProps) {
  return (
    <div className="min-w-0">
      <BrandPreviewSurface
        colors={[
          ...(summary.primaryColor
            ? [{ key: 'primary' as const, value: summary.primaryColor }]
            : []),
          ...(summary.secondaryColor
            ? [{ key: 'secondary' as const, value: summary.secondaryColor }]
            : []),
        ]}
        description={summary.description ?? ''}
        fontFamily="inherit"
        label={summary.name || brandName}
        logoUrl={summary.logoUrl}
        sample={tone}
        slug={link}
        socialLinks={[]}
        template="cover"
      />
    </div>
  );
}
