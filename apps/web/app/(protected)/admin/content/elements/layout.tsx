'use client';

import {
  ButtonVariant,
  IngredientCategory,
  ModalEnum,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IFiltersState } from '@genfeedai/contracts/interfaces/utils/filters.interface';
import { openModal } from '@helpers/ui/modal/modal.helper';
import type { LayoutProps } from '@props/layout/layout.props';
import { useElementsContext } from '@providers/elements/elements.context';
import ElementsProvider from '@providers/elements/elements.provider';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import { Button } from '@ui/primitives/button';
import { ELEMENT_LABELS } from '@ui-constants/element.constant';
import { Plus, Tag } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import FiltersButton from '@/components/content/filters-button/FiltersButton';
import FiltersSearch from '@/components/content/filters-button/FiltersSearch';

const ELEMENT_COPY_KEYS: Record<string, string> = {
  blacklists: 'blacklists',
  'camera-movements': 'cameraMovements',
  cameras: 'cameras',
  lenses: 'lenses',
  lightings: 'lightings',
  moods: 'moods',
  scenes: 'scenes',
  sounds: 'sounds',
  styles: 'styles',
};

function ElementsLayoutContent({ children }: LayoutProps) {
  const translate = useTranslations('pages.adminElements.layout');
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { filters, isRefreshing, refetch, setFilters } = useElementsContext();

  const elementType = useMemo(() => {
    const segments = pathname.split('/').filter(Boolean);
    return segments[segments.length - 1];
  }, [pathname]);

  const filterConfig = useMemo(() => {
    switch (elementType) {
      case 'blacklists':
        return {
          addButtonLabel: translate('add.blacklists'),
          filterOptions: {
            type: [
              {
                label: translate('categories.video'),
                value: IngredientCategory.VIDEO,
              },
              {
                label: translate('categories.image'),
                value: IngredientCategory.IMAGE,
              },
              {
                label: translate('categories.textVoice'),
                value: IngredientCategory.VOICE,
              },
              {
                label: translate('categories.music'),
                value: IngredientCategory.MUSIC,
              },
            ],
          },
          modalId: ModalEnum.BLACKLIST,
          visibleFilters: { search: true, type: true },
        };
      case 'cameras':
        return {
          addButtonLabel: translate('add.cameras'),
          filterOptions: {},
          modalId: ModalEnum.CAMERA,
          visibleFilters: { search: true },
        };
      case 'lenses':
        return {
          addButtonLabel: translate('add.lenses'),
          filterOptions: {},
          modalId: ModalEnum.LENS,
          visibleFilters: { search: true },
        };
      case 'lightings':
        return {
          addButtonLabel: translate('add.lightings'),
          filterOptions: {},
          modalId: ModalEnum.LIGHTING,
          visibleFilters: { search: true },
        };
      case 'camera-movements':
        return {
          addButtonLabel: translate('add.cameraMovements'),
          filterOptions: {},
          modalId: ModalEnum.CAMERA_MOVEMENT,
          visibleFilters: { search: true },
        };
      case 'moods':
        return {
          addButtonLabel: translate('add.moods'),
          filterOptions: {},
          modalId: ModalEnum.MOOD,
          visibleFilters: { search: true },
        };
      case 'scenes':
        return {
          addButtonLabel: translate('add.scenes'),
          filterOptions: {},
          modalId: ModalEnum.SCENE,
          visibleFilters: { search: true },
        };
      case 'styles':
        return {
          addButtonLabel: translate('add.styles'),
          filterOptions: {},
          modalId: ModalEnum.STYLE,
          visibleFilters: { search: true },
        };
      case 'sounds':
        return {
          addButtonLabel: translate('add.sounds'),
          filterOptions: {
            type: [
              {
                label: translate('categories.video'),
                value: IngredientCategory.VIDEO,
              },
              {
                label: translate('categories.image'),
                value: IngredientCategory.IMAGE,
              },
              {
                label: translate('categories.voice'),
                value: IngredientCategory.VOICE,
              },
              {
                label: translate('categories.music'),
                value: IngredientCategory.MUSIC,
              },
            ],
          },
          modalId: ModalEnum.SOUND,
          visibleFilters: { search: true, type: true },
        };
      default:
        return {
          addButtonLabel: null,
          filterOptions: {},
          modalId: null,
          visibleFilters: { search: true },
        };
    }
  }, [elementType, translate]);

  const copyKey = ELEMENT_COPY_KEYS[elementType];
  const currentElement = copyKey
    ? {
        description: translate(`tabs.${copyKey}.description`),
        label: translate(`tabs.${copyKey}.label`),
      }
    : {
        description: translate('description'),
        label: translate('title'),
      };

  const handleFiltersChange = (nextFilters: IFiltersState) => {
    setFilters(nextFilters);
    if (searchParams.has('page')) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete('page');
      const queryString = params.toString();
      router.replace(queryString ? `${pathname}?${queryString}` : pathname, {
        scroll: false,
      });
    }
  };

  return (
    <AdminPageShell
      title={currentElement.label}
      icon={Tag}
      tabs={{
        fullWidth: false,
        tabs: Object.keys(ELEMENT_LABELS).reduce<
          Array<{ href: string; label: string }>
        >((tabs, type) => {
          const tabCopyKey = ELEMENT_COPY_KEYS[type];
          if (tabCopyKey) {
            tabs.push({
              href: `${APP_ROUTES.ADMIN.CONTENT.ELEMENTS}/${type}`,
              label: translate(`tabs.${tabCopyKey}.label`),
            });
          }
          return tabs;
        }, []),
      }}
      onRefresh={() => {
        void refetch();
      }}
      isRefreshing={isRefreshing}
      search={
        filterConfig.visibleFilters.search ? (
          <FiltersSearch
            filterOptions={filterConfig.filterOptions}
            filters={filters}
            hasAdminScope
            onFiltersChange={handleFiltersChange}
            visibleFilters={filterConfig.visibleFilters}
          />
        ) : undefined
      }
      filters={
        filterConfig.visibleFilters.search ? undefined : (
          <FiltersButton
            filters={filters}
            hasAdminScope
            visibleFilters={filterConfig.visibleFilters}
            filterOptions={filterConfig.filterOptions}
            onFiltersChange={handleFiltersChange}
          />
        )
      }
      primaryAction={
        filterConfig.addButtonLabel && filterConfig.modalId ? (
          <Button
            variant={ButtonVariant.DEFAULT}
            onClick={() => {
              openModal(filterConfig.modalId);
            }}
          >
            <Plus />
            {filterConfig.addButtonLabel}
          </Button>
        ) : undefined
      }
    >
      {children}
    </AdminPageShell>
  );
}

export default function ElementsLayout({ children }: LayoutProps) {
  return (
    <ElementsProvider>
      <ElementsLayoutContent>{children}</ElementsLayoutContent>
    </ElementsProvider>
  );
}
