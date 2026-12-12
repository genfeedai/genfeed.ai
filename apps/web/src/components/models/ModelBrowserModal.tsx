'use client';

import { ComponentSize, QualityTier } from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { useSettingsStore } from '@genfeedai/workflows/ui/stores';
import CardIcon from '@ui/card/icon/CardIcon';
import { Badge } from '@ui/primitives/badge';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { EmptyState } from '@ui/primitives/empty-state';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import Searchbar from '@ui/primitives/searchbar';
import Spinner from '@ui/primitives/spinner';
import { Clock, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { memo, useCallback, useMemo, useState } from 'react';
import type { ModelBrowserModalProps } from '@/props/workflows/workflow-model-picker.props';

const RECENT_LIMIT = 4;

const TIER_VARIANT: Record<QualityTier, 'default' | 'secondary'> = {
  [QualityTier.BASIC]: 'secondary',
  [QualityTier.STANDARD]: 'secondary',
  [QualityTier.HIGH]: 'secondary',
  [QualityTier.ULTRA]: 'default',
};

function matchesQuery(model: IModel, query: string): boolean {
  if (!query) {
    return true;
  }
  const needle = query.toLowerCase();
  return [model.label, model.key, model.description ?? ''].some((field) =>
    field.toLowerCase().includes(needle),
  );
}

function ModelTile({
  isRecent = false,
  model,
}: {
  isRecent?: boolean;
  model: IModel;
}) {
  const translate = useTranslations('pages.workflows.modelPicker');

  return (
    <OptionTile
      description={model.description || undefined}
      icon={<CardIcon icon={Sparkles} />}
      title={model.label}
      trailing={
        <span className="flex shrink-0 items-center gap-1.5">
          {isRecent ? (
            <Clock
              aria-hidden="true"
              className="size-3.5 text-muted-foreground"
            />
          ) : null}
          {model.qualityTier ? (
            <Badge variant={TIER_VARIANT[model.qualityTier]}>
              {translate(`tier.${model.qualityTier}`)}
            </Badge>
          ) : null}
        </span>
      }
      value={model.key}
    />
  );
}

function ModelTileGroup({
  isRecent = false,
  label,
  models,
  onSelect,
  selectedKey,
}: {
  isRecent?: boolean;
  label: string;
  models: IModel[];
  onSelect: (model: IModel) => void;
  selectedKey?: string;
}) {
  const handleValueChange = (key: string | undefined) => {
    // Pressing the current model again still picks it and closes the browser.
    const model = models.find((entry) => entry.key === (key ?? selectedKey));
    if (model) {
      onSelect(model);
    }
  };

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
      <OptionTileGroup
        ariaLabel={label}
        className="sm:grid-cols-2"
        columns={1}
        isDeselectable
        onValueChange={handleValueChange}
        value={selectedKey}
      >
        {models.map((model) => (
          <ModelTile isRecent={isRecent} key={model.key} model={model} />
        ))}
      </OptionTileGroup>
    </section>
  );
}

function ModelBrowserModalComponent({
  hasError,
  isLoading,
  isOpen,
  models,
  onClose,
  onSelect,
  selectedKey,
}: ModelBrowserModalProps) {
  const translate = useTranslations('pages.workflows.modelPicker');
  const recentModels = useSettingsStore((state) => state.recentModels);
  const addRecentModel = useSettingsStore((state) => state.addRecentModel);
  const [query, setQuery] = useState('');

  const visibleModels = useMemo(
    () => models.filter((model) => matchesQuery(model, query.trim())),
    [models, query],
  );
  const recent = useMemo(() => {
    if (query.trim()) {
      return [];
    }
    return recentModels
      .map((entry) => models.find((model) => model.key === entry.id))
      .filter((model): model is IModel => model !== undefined)
      .slice(0, RECENT_LIMIT);
  }, [models, query, recentModels]);

  const handleSelect = useCallback(
    (model: IModel) => {
      addRecentModel({
        displayName: model.label,
        id: model.key,
        provider: 'genfeed-ai',
      });
      onSelect(model);
      onClose();
    },
    [addRecentModel, onClose, onSelect],
  );

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        setQuery('');
        onClose();
      }
    },
    [onClose],
  );

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-3xl" size="xl">
        <DialogHeader>
          <DialogTitle>{translate('title')}</DialogTitle>
          <DialogDescription className="sr-only">
            {translate('description')}
          </DialogDescription>
        </DialogHeader>
        <Searchbar
          ariaLabel={translate('searchLabel')}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={translate('search')}
          size={ComponentSize.MD}
          value={query}
        />
        <DialogBody className="flex max-h-[24rem] flex-col gap-5">
          {isLoading ? (
            <div className="flex justify-center py-10">
              <Spinner
                ariaLabel={translate('loading')}
                size={ComponentSize.LG}
              />
            </div>
          ) : hasError ? (
            <EmptyState title={translate('error')} />
          ) : visibleModels.length === 0 ? (
            <EmptyState title={translate('empty')} />
          ) : (
            <>
              {recent.length > 0 ? (
                <ModelTileGroup
                  isRecent
                  label={translate('recent')}
                  models={recent}
                  onSelect={handleSelect}
                  selectedKey={selectedKey}
                />
              ) : null}
              <ModelTileGroup
                label={translate('all')}
                models={visibleModels}
                onSelect={handleSelect}
                selectedKey={selectedKey}
              />
            </>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

export const ModelBrowserModal = memo(ModelBrowserModalComponent);
