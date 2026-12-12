import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type {
  CatalogSource,
  WorkflowTemplateItemActionsOptions,
} from '@/features/workflows/props/workflow-templates-page.props';
import type { SystemWorkflowCatalogEntry } from '@/features/workflows/services/workflow-api';
import WorkflowTemplateCardPreview from './WorkflowTemplateCardPreview';
import { cadenceLabel, categoryLabel } from './workflow-template-catalog';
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

  function factsLine(item: CatalogItem): (string | null)[] {
    return [
      sourceLabel(item.source),
      item.category ? categoryLabel(item.category, translate) : null,
      cadenceLabel(item.schedule, translate),
    ];
  }

  function renderPrimaryAction(item: CatalogItem) {
    if (previewOnly && !item.systemEntry?.installedWorkflowId)
      return (
        <Button
          size={ButtonSize.XS}
          variant={ButtonVariant.SECONDARY}
          onClick={() => setDetailsItem(item)}
        >
          {translate('actions.viewDetails')}
        </Button>
      );
    const { featuredWorkflowId } = item;
    if (featuredWorkflowId) {
      const isCopying = featuredWorkflowId === copyingFeaturedWorkflowId;
      return (
        <Button
          variant={ButtonVariant.SECONDARY}
          size={ButtonSize.XS}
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
          variant={ButtonVariant.SECONDARY}
          size={ButtonSize.XS}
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
        variant={ButtonVariant.SECONDARY}
        size={ButtonSize.XS}
        disabled={isInstalling}
        onClick={() => void installSystemEntry(entry, true)}
      >
        {isInstalling
          ? translate('actions.installing')
          : translate('actions.useTemplate')}
      </Button>
    );
  }

  function overflowActions(item: CatalogItem): CollectionOverflowAction[] {
    const actions: CollectionOverflowAction[] = [
      {
        id: 'details',
        label: translate('actions.viewDetails'),
        onSelect: () => setDetailsItem(item),
      },
    ];

    const entry = item.systemEntry;
    if (!previewOnly && entry && !entry.installed) {
      actions.push({
        id: 'install',
        isDisabled: entry.canonicalId === installingCanonicalId,
        label: translate('actions.install'),
        onSelect: () => void installSystemEntry(entry, false),
      });
    }

    return actions;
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

  function renderTemplateCard(item: CatalogItem) {
    return (
      <article
        className="group min-w-0"
        aria-label={item.title}
        data-testid="workflow-template-card"
      >
        <Button
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
          ariaLabel={translate('actions.preview', { name: item.title })}
          onClick={() => setDetailsItem(item)}
          className="block w-full text-left"
        >
          <WorkflowTemplateCardPreview
            name={item.title}
            previewId={item.id}
            exampleOutput={item.exampleOutput}
            nodes={item.nodes}
            edges={item.edges}
          />
        </Button>
        <div className="mt-2.5 flex items-start justify-between gap-2">
          <h3 className="line-clamp-2 min-w-0 text-sm font-semibold leading-5 text-foreground">
            {item.title}
          </h3>
          {!previewOnly ? (
            <CollectionItemActions overflow={overflowActions(item)} />
          ) : null}
        </div>
        <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">
          {item.description}
        </p>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            <MetaLine isInline items={factsLine(item)} />
          </span>
          {renderPrimaryAction(item)}
        </div>
      </article>
    );
  }

  return {
    sourceLabel,
    renderTemplateCard,

    detailsInstallAction,
  };
}
