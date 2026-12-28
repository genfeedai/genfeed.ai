'use client';

import type { GenerationHarnessReceiptProps } from '@genfeedai/props/ui/generation-setup/generation-harness.props';
import BrandModeBadge from '@ui/ingredients/brand-mode-badge';
import AutoModelNote from '@ui/ingredients/tabs/prompts/AutoModelNote';
import BrandPaletteProof from '@ui/ingredients/tabs/prompts/BrandPaletteProof';
import BrandReferencesNote from '@ui/ingredients/tabs/prompts/BrandReferencesNote';
import ProductionVocabularyList from '@ui/ingredients/tabs/prompts/ProductionVocabularyList';
import StructuredPromptBlocks from '@ui/ingredients/tabs/prompts/StructuredPromptBlocks';
import GenerationFileCheck from '@ui/ingredients/tabs/prompts/GenerationFileCheck';
import KnowledgeReceiptList from '@ui/knowledge/KnowledgeReceiptList';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';

export default function GenerationHarnessReceipt({
  onEditSlots,
  receipt,
}: GenerationHarnessReceiptProps) {
  const translate = useTranslations('ui.generationHarness');
  return (
    <section className="space-y-3 border-t border-border pt-5">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <BrandModeBadge brandMode={receipt.brandMode} />
        </div>
        {receipt.brandMode === 'provisional_brand' ? (
          <p className="text-xs text-muted-foreground">
            {translate('brandModeHint.provisional_brand')}
          </p>
        ) : null}
        {receipt.isEnhancementFailed ? (
          <InlineMessage role="none" size="xs" tone="warning">
            {translate('enhancementFailedHint')}
          </InlineMessage>
        ) : receipt.brandMode === 'raw' ? (
          <p className="text-xs text-muted-foreground">
            {translate('brandModeHint.raw')}
          </p>
        ) : null}
        <p className="text-sm font-semibold">
          {receipt.status === 'applied'
            ? translate('promptEnhanced')
            : translate('enhancementSkipped')}
        </p>
        <p className="text-xs text-muted-foreground">
          {receipt.source === 'request'
            ? translate('requestOverride')
            : receipt.source === 'default'
              ? translate('systemDefault')
              : translate('sourcePreference', { source: receipt.source })}
        </p>
      </div>
      {receipt.judge ? <GenerationFileCheck verdict={receipt.judge} /> : null}
      {receipt.autoModel ? <AutoModelNote choice={receipt.autoModel} /> : null}
      {receipt.brandReferences ? (
        <BrandReferencesNote references={receipt.brandReferences} />
      ) : null}
      {receipt.brandPalette ? (
        <BrandPaletteProof palette={receipt.brandPalette} />
      ) : null}
      {receipt.structuredPrompt ? (
        <StructuredPromptBlocks
          onEditSlots={onEditSlots}
          slotProvenance={receipt.slotProvenance}
          structuredPrompt={receipt.structuredPrompt}
          wirePrompt={receipt.enhancedPrompt}
        />
      ) : (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            {translate('submittedPrompt')}
          </p>
          <p className="whitespace-pre-wrap break-words text-sm">
            {receipt.enhancedPrompt}
          </p>
        </div>
      )}
      {receipt.vocabulary?.length ? (
        <ProductionVocabularyList vocabulary={receipt.vocabulary} />
      ) : null}
      {receipt.appliedPacks.length > 0 ? (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            {translate('appliedContext')}
          </p>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {receipt.appliedPacks.map((pack) => (
              <li key={`${pack.id}@${pack.version}`}>
                {pack.id} · {pack.version}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {receipt.knowledgeReceipts?.length ? (
        <KnowledgeReceiptList receipts={receipt.knowledgeReceipts} />
      ) : null}
    </section>
  );
}
