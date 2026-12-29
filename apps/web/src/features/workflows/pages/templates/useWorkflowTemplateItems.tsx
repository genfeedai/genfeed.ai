import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import { Button } from '@ui/primitives/button';
import { Maximize2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import MediaTile from '@/components/media-tile/MediaTile';
import type {
  CatalogSource,
  WorkflowTemplateItemActionsOptions,
} from '@/features/workflows/props/workflow-templates-page.props';
import type { SystemWorkflowCatalogEntry } from '@/features/workflows/services/workflow-api';
import WorkflowTemplateCardPreview from './WorkflowTemplateCardPreview';
import { categoryLabel } from './workflow-template-catalog';
import type { CatalogItem } from './workflow-template-types';

export function useWorkflowTemplateItems({
  previewOnly,
  copyingFeaturedWorkflowId,
  installingCanonicalId,
  copyFeaturedWorkflow,
  installSystemEntry,
  setDetailsItem,
}: WorkflowTemplateItemActionsOptions<
  CatalogItem,
  SystemWorkflowCatalogEntry
>) {
  const translate = useTranslations('pages.workflows.templates');
  function sourceLabel(source: CatalogSource): string {
    return translate(`sources.${source}`);
  }

  function renderPrimaryAction(item: CatalogItem) {
    if (previewOnly && !item.systemEntry?.installedWorkflowId) return null;
    const { featuredWorkflowId } = item;
    if (featuredWorkflowId) {
      const isCopying = featuredWorkflowId === copyingFeaturedWorkflowId;
      return (
        <Button
          variant={ButtonVariant.DEFAULT}
          size={ButtonSize.SM}
          disabled={isCopying}
          onClick={() => void copyFeaturedWorkflow(featuredWorkflowId)}
        >
          {isCopying
            ? translate('actions.copying')
            : translate('actions.useTemplate')}
        </Button>
      );
    }

    if (item.href) {
      return (
        <Button
          asChild
          variant={ButtonVariant.DEFAULT}
          size={ButtonSize.SM}
          withWrapper={false}
        >
          <Link href={item.href}>{translate('actions.useTemplate')}</Link>
        </Button>
      );
    }

    const entry = item.systemEntry;
    if (!entry) {
      return null;
    }

    const isInstalling = entry.canonicalId === installingCanonicalId;
    return (
      <Button
        variant={ButtonVariant.DEFAULT}
        size={ButtonSize.SM}
        disabled={isInstalling}
        onClick={() => void installSystemEntry(entry, true)}
      >
        {isInstalling
          ? translate('actions.installing')
          : translate('actions.useTemplate')}
      </Button>
    );
  }

  /** Install without opening; everything else about a template is in details. */
  function overflowActions(item: CatalogItem): CollectionOverflowAction[] {
    const entry = item.systemEntry;
    if (previewOnly || !entry || entry.installed) {
      return [];
    }
    return [
      {
        id: 'install',
        isDisabled: entry.canonicalId === installingCanonicalId,
        label: translate('actions.install'),
        onSelect: () => void installSystemEntry(entry, false),
      },
    ];
  }

  /** The details panel's primary action when it is a command rather than a link. */
  function detailsInstallAction(
    item: CatalogItem | null,
  ): (() => void) | undefined {
    if (previewOnly) return undefined;
    const featuredWorkflowId = item?.featuredWorkflowId;
    if (featuredWorkflowId) {
      return () => void copyFeaturedWorkflow(featuredWorkflowId);
    }
    const entry = item?.systemEntry;
    if (entry && !item?.href) {
      return () => void installSystemEntry(entry, true);
    }
    return undefined;
  }

  function renderTemplateTile(item: CatalogItem) {
    return (
      <MediaTile
        key={item.id}
        actions={
          <>
            <Button
              ariaLabel={translate('actions.preview', { name: item.title })}
              onClick={() => setDetailsItem(item)}
              size={ButtonSize.ICON}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <Maximize2 aria-hidden="true" className="size-3.5" />
            </Button>
            {renderPrimaryAction(item)}
            <CollectionItemActions overflow={overflowActions(item)} />
          </>
        }
        kind={
          item.category
            ? categoryLabel(item.category, translate)
            : sourceLabel(item.source)
        }
        onOpen={() => setDetailsItem(item)}
        testId="workflow-template-card"
        title={item.title}
      >
        <WorkflowTemplateCardPreview
          isNaturalAspect
          name={item.title}
          previewId={item.id}
          exampleOutput={item.exampleOutput}
          nodes={item.nodes}
          edges={item.edges}
        />
      </MediaTile>
    );
  }

  return {
    sourceLabel,
    renderPrimaryAction,
    renderTemplateTile,
    detailsInstallAction,
  };
}
