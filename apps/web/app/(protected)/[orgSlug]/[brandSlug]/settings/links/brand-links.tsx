'use client';

import { ButtonVariant, LinkCategory, ModalEnum } from '@genfeedai/contracts';
import type { ILink } from '@genfeedai/contracts/interfaces';
import { openModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import AppTable from '@ui/display/table/Table';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { LinkIcon, Pencil, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { LazyModalBrandLink } from '@/components/lazy/modal/LazyModal';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';

function isManualLink(link: ILink): boolean {
  return (
    !link.category ||
    link.category === LinkCategory.WEBSITE ||
    link.category === LinkCategory.OTHER
  );
}

function matchesSearch(link: ILink, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    !needle ||
    link.label.toLowerCase().includes(needle) ||
    link.url.toLowerCase().includes(needle)
  );
}

function formatLinkHost(url: string): string {
  try {
    const { host, pathname } = new URL(url);
    return pathname === '/' ? host : `${host}${pathname}`;
  } catch {
    return url;
  }
}

/**
 * A brand's website links as a table. Add link is the page's main button and
 * the pencil on a row opens the same dialog to edit or delete it. Connected
 * accounts are not links; they are on the Socials page.
 */
export default function BrandLinks() {
  const t = useTranslations('pages.brandLinks');
  const {
    brand,
    brandId,
    hasBrandId,
    isLoading,
    links,
    selectedLink,
    selectLink,
    handleRefreshBrand,
  } = useBrandDetail();

  const [search, setSearch] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const manualLinks = useMemo(() => links.filter(isManualLink), [links]);
  const rows = useMemo(
    () => manualLinks.filter((link) => matchesSearch(link, search)),
    [manualLinks, search],
  );
  const isFilteredEmpty = manualLinks.length > 0 && rows.length === 0;

  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await handleRefreshBrand();
    } finally {
      setIsRefreshing(false);
    }
  }, [handleRefreshBrand]);

  const openLinkModal = useCallback(
    (link?: ILink) => {
      selectLink(link ?? null);
      openModal(ModalEnum.BRAND_LINK);
    },
    [selectLink],
  );

  const handleConfirm = useCallback(async () => {
    selectLink(null);
    await handleRefreshBrand();
  }, [handleRefreshBrand, selectLink]);

  const columns = useMemo(
    () => [
      {
        header: t('linkColumn'),
        key: 'label',
        render: (link: ILink) => (
          <span className="flex items-center gap-2 text-sm">
            <LinkIcon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            {link.label}
          </span>
        ),
      },
      {
        header: t('urlColumn'),
        key: 'url',
        render: (link: ILink) => (
          <a
            className="text-sm text-muted-foreground hover:underline"
            href={link.url}
            rel="noopener noreferrer"
            target="_blank"
          >
            {formatLinkHost(link.url)}
          </a>
        ),
      },
    ],
    [t],
  );

  const actions = useMemo(
    () => [
      {
        icon: <Pencil aria-hidden="true" />,
        onClick: (link: ILink) => openLinkModal(link),
        tooltip: t('editLinkAction'),
      },
    ],
    [openLinkModal, t],
  );

  // A failed brand read leaves no links; that is not the same as having none.
  const isBrandMissing = !isLoading && !brand;

  if (!hasBrandId) {
    return (
      <Container icon={LinkIcon} label={t('linksTitle')}>
        <Alert variant="destructive">{t('invalidBrandId')}</Alert>
      </Container>
    );
  }

  return (
    // moduleChrome keeps search, refresh and Add link in one bar on every
    // state, like the other list pages, instead of a padded title row.
    <Container
      icon={LinkIcon}
      label={t('linksTitle')}
      leading={
        <SearchField
          ariaLabel={t('searchLinks')}
          onSearch={setSearch}
          placeholder={t('searchLinks')}
          value={search}
        />
      }
      moduleChrome
      refresh={
        <ButtonRefresh
          isRefreshing={isRefreshing}
          onClick={() => {
            void refresh();
          }}
        />
      }
      right={
        <SubbarControls
          primaryAction={
            isBrandMissing ? undefined : (
              <Button
                icon={<Plus className="size-3.5" />}
                label={t('addLink')}
                onClick={() => openLinkModal()}
                variant={ButtonVariant.DEFAULT}
              />
            )
          }
        />
      }
    >
      {isBrandMissing ? (
        <Alert variant="destructive">{t('brandNotFound')}</Alert>
      ) : (
        <AppTable<ILink>
          actions={actions}
          ariaLabel={t('linksTitle')}
          columns={columns}
          hideHeader
          empty={
            isFilteredEmpty
              ? { icon: LinkIcon, title: t('noMatchingLinks') }
              : {
                  action: {
                    icon: Plus,
                    label: t('addLink'),
                    onClick: () => openLinkModal(),
                  },
                  description: t('noWebsiteLinksDescription'),
                  icon: LinkIcon,
                  title: t('noWebsiteLinks'),
                }
          }
          getRowKey={(link) => link.id}
          isLoading={isLoading}
          items={rows}
        />
      )}

      <LazyModalBrandLink
        brandId={brandId}
        link={selectedLink}
        onConfirm={handleConfirm}
      />
    </Container>
  );
}
