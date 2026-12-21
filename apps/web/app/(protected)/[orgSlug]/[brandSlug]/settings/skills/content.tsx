'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  getBrandOrganizationId,
  getBrandOrganizationSlug,
} from '@contexts/user/brand-context/brand-context.helpers';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { ButtonSize, ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import { isModalOpen } from '@genfeedai/helpers/ui/modal/modal.helper';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { writeSelectedIdParam } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import {
  classifySkillImportFailure,
  type Skill,
  SkillImportCreatedUnavailableError,
  SkillImportRejectedError,
  SkillsService,
} from '@services/content/skills.service';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import InsetSurface from '@ui/display/inset-surface/InsetSurface';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import Loading from '@ui/loading/default/Loading';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Switch } from '@ui/primitives/switch';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { useBrandEnabledSkills } from '@/hooks/data/skills/use-brand-enabled-skills';
import { useDebounce } from '@/hooks/utils/use-debounce/use-debounce';
import SkillDetailPanel from './skill-detail-panel';
import { prepareSkillDraftPatch } from './skill-draft-patch';
import { skillsFilterQuery } from './skill-filter-options';
import SkillAgentAction, { SkillSearch } from './skill-filters';
import SkillImportForm, {
  type SkillImportFormLabels,
} from './skill-import-form';
import type { SkillImportInput } from './skill-import-input';
import { draftFromSkill, initialState, pageReducer } from './skills-page-state';
import { skillNamedByAddress } from './skills-selection-url';
import SkillsTable from './skills-table';

// xterm and the terminal socket client load only when a Desktop skill is run.
const SkillTerminalDialog = dynamic(() => import('./skill-terminal-dialog'), {
  ssr: false,
});

const PATH_SEPARATOR_CHAR_PATTERN = /[\\/?#]/;

export default function BrandSettingsSkillsPage() {
  const translate = useTranslations('common.settings.skills');
  const translateTotal = useTranslations('ui.listTotals');
  const params = useRouteParams<{ brandSlug: string; orgSlug: string }>();
  const { push, replace } = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();
  const currentPage = Number(searchParams.get('page')) || 1;
  const { href } = useOrgUrl();
  const { getToken, userId, sessionId, isSignedIn } = useAuthIdentity();
  const routedOrganization = useRoutedOrganization();
  const { brandId, isReady, selectedBrand } = useBrand();

  const catalogRequestIdRef = useRef(0);
  const catalogScopeKeyRef = useRef('');
  const versionsRequestRef = useRef({ operationId: 0, pendingId: 0 });
  const lifecycleRef = useRef({
    isActive: true,
    epoch: 0,
    scopeKey: '',
    selectedId: '',
    operationId: 0,
    pendingId: 0,
    importSent: false,
  });

  const [state, dispatch] = useReducer(pageReducer, initialState);
  const hasRestoredFromAddressRef = useRef(false);
  const {
    error,
    isCustomizing,
    isLoading,
    isSavingSkill,
    modalityFilter,
    runsOnFilter,
    searchQuery,
    selectedSkillId,
    skillDraft,
    originalSkillDraft,
    forkCreatedForSkillId,
    skills: catalogSkillsState,
    pageTotals: catalogPageTotals,
    sourceFilter,
    stageFilter,
  } = state;

  const organizationId = getBrandOrganizationId(selectedBrand);
  const isScopeMatch = Boolean(
    isReady &&
      isSignedIn &&
      userId &&
      sessionId &&
      organizationId &&
      routedOrganization.status === 'matched' &&
      routedOrganization.isRouteConfirmed &&
      routedOrganization.confirmedOrganizationId === organizationId &&
      routedOrganization.confirmedOrganizationSlug === params.orgSlug &&
      brandId &&
      selectedBrand?.id === brandId &&
      selectedBrand.slug === params.brandSlug &&
      getBrandOrganizationSlug(selectedBrand) === params.orgSlug,
  );
  const scopeKey = JSON.stringify([
    organizationId,
    brandId,
    params.orgSlug,
    params.brandSlug,
    userId,
    sessionId,
    isSignedIn,
    isScopeMatch,
  ]);
  // Render-time invalidation prevents an old await from committing before effects run.
  if (lifecycleRef.current.scopeKey !== scopeKey) {
    lifecycleRef.current.scopeKey = scopeKey;
    lifecycleRef.current.epoch += 1;
    lifecycleRef.current.pendingId = 0;
    lifecycleRef.current.selectedId = '';
    lifecycleRef.current.importSent = false;
    versionsRequestRef.current.pendingId = 0;
    versionsRequestRef.current.operationId += 1;
  }

  const skills =
    catalogScopeKeyRef.current === scopeKey ? catalogSkillsState : [];

  const pageTotals =
    catalogScopeKeyRef.current === scopeKey
      ? catalogPageTotals
      : EMPTY_PAGE_TOTALS;

  // The table shows one server page, so the defaults come from their own query.
  const [defaultSkillSlugs, setDefaultSkillSlugs] = useState<string[]>([]);
  const [terminalSkill, setTerminalSkill] = useState<Skill | null>(null);
  const {
    enabledSlugs,
    isLoading: isTogglingSkill,
    isUsingDefaults,
    pendingSlugs,
    setUseDefaults,
    toggleSkill,
  } = useBrandEnabledSkills({ defaultSlugs: defaultSkillSlugs });

  const acquireService = useCallback(
    async (isCurrent: () => boolean) => {
      const token = await resolveAuthToken(getToken);
      if (!isCurrent()) return null;
      if (!token)
        throw new Error(translate('errors.authenticationUnavailable'));
      return SkillsService.forOrganization(token, organizationId);
    },
    [getToken, organizationId, translate],
  );

  const debouncedSearchQuery = useDebounce(searchQuery, 300);
  const filterQuery = useMemo(
    () =>
      skillsFilterQuery({
        modalityFilter,
        runsOnFilter,
        search: debouncedSearchQuery,
        sourceFilter,
        stageFilter,
      }),
    [
      debouncedSearchQuery,
      modalityFilter,
      runsOnFilter,
      sourceFilter,
      stageFilter,
    ],
  );
  const pageQuery = useMemo(
    () => ({ ...filterQuery, limit: ITEMS_PER_PAGE, page: currentPage }),
    [currentPage, filterQuery],
  );
  const pageQueryRef = useRef(pageQuery);
  pageQueryRef.current = pageQuery;
  const loadedPageQueryKeyRef = useRef('');

  const openSkill = useCallback((skill: Skill) => {
    lifecycleRef.current.epoch += 1;
    lifecycleRef.current.pendingId = 0;
    lifecycleRef.current.selectedId = skill.id;
    versionsRequestRef.current.pendingId = 0;
    versionsRequestRef.current.operationId += 1;
    dispatch({
      type: 'SELECT_SKILL',
      id: skill.id,
      draft: draftFromSkill(skill),
    });
    writeSelectedIdParam(skill.id);
  }, []);

  const refreshCatalog = useCallback(async () => {
    const lifecycle = lifecycleRef.current;
    if (lifecycle.selectedId || lifecycle.pendingId) return;
    const wasImportSent = lifecycle.importSent;
    const epoch = ++lifecycle.epoch;
    const requestId = ++catalogRequestIdRef.current;
    lifecycle.pendingId = 0;
    lifecycle.selectedId = '';
    dispatch({ type: 'RESET', importLocked: wasImportSent });
    if (!isScopeMatch) return;
    const isCurrent = () =>
      lifecycleRef.current.isActive &&
      lifecycleRef.current.epoch === epoch &&
      lifecycleRef.current.scopeKey === scopeKey &&
      requestId === catalogRequestIdRef.current;
    try {
      const service = await acquireService(isCurrent);
      if (!isCurrent() || !service) return;
      loadedPageQueryKeyRef.current = JSON.stringify([
        scopeKey,
        pageQueryRef.current,
      ]);
      const [catalogSkills, defaultSkills] = await Promise.all([
        service.listSkillsPage(pageQueryRef.current),
        service.listSkills({ isDefault: true }),
      ]);
      if (!isCurrent()) return;
      setDefaultSkillSlugs(defaultSkills.map((skill) => skill.slug));
      catalogScopeKeyRef.current = scopeKey;
      dispatch({ type: 'LOAD_SUCCESS', page: catalogSkills });
      // A refresh or shared link reopens the skill the address names.
      const named = hasRestoredFromAddressRef.current
        ? undefined
        : skillNamedByAddress(catalogSkills.items);
      hasRestoredFromAddressRef.current = true;
      if (named) openSkill(named);
      lifecycleRef.current.importSent = false;
      dispatch({ type: 'IMPORT_RECOVERED' });
    } catch {
      if (!isCurrent()) return;
      catalogScopeKeyRef.current = scopeKey;
      dispatch({ type: 'LOAD_ERROR', message: translate('errors.loadFailed') });
    }
  }, [acquireService, isScopeMatch, openSkill, scopeKey, translate]);

  // use-effect-audit: ignore loads the catalog on mount and releases request lifecycle refs on unmount
  useEffect(() => {
    lifecycleRef.current.isActive = true;
    void refreshCatalog();
    return () => {
      lifecycleRef.current.epoch += 1;
      lifecycleRef.current.isActive = false;
      lifecycleRef.current.pendingId = 0;
      versionsRequestRef.current.pendingId = 0;
      versionsRequestRef.current.operationId += 1;
    };
  }, [refreshCatalog]);

  const filterSignature = JSON.stringify(filterQuery);
  const previousFilterSignatureRef = useRef(filterSignature);
  // use-effect-audit: ignore a new search, source, modality or stage drops the page param from the route
  useEffect(() => {
    if (previousFilterSignatureRef.current === filterSignature) return;
    previousFilterSignatureRef.current = filterSignature;
    const params = new URLSearchParams(searchParamsString);
    if (!params.has('page')) return;
    params.delete('page');
    const queryString = params.toString();
    replace(queryString ? `${pathname}?${queryString}` : pathname, {
      scroll: false,
    });
  }, [filterSignature, pathname, replace, searchParamsString]);

  const [isPageLoading, setIsPageLoading] = useState(false);
  // use-effect-audit: ignore abortable table page reload on page or filter change
  useEffect(() => {
    if (!isScopeMatch || catalogScopeKeyRef.current !== scopeKey) return;
    const queryKey = JSON.stringify([scopeKey, pageQuery]);
    if (loadedPageQueryKeyRef.current === queryKey) return;
    loadedPageQueryKeyRef.current = queryKey;
    const controller = new AbortController();
    setIsPageLoading(true);
    void (async () => {
      try {
        const service = await acquireService(() => !controller.signal.aborted);
        if (!service || controller.signal.aborted) return;
        const pageSkills = await service.listSkillsPage(
          pageQuery,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        dispatch({ type: 'LOAD_SUCCESS', page: pageSkills });
      } catch {
        if (controller.signal.aborted) return;
        loadedPageQueryKeyRef.current = '';
        dispatch({
          type: 'LOAD_ERROR',
          message: translate('errors.loadFailed'),
        });
      } finally {
        if (!controller.signal.aborted) setIsPageLoading(false);
      }
    })();
    return () => controller.abort();
  }, [acquireService, isScopeMatch, pageQuery, scopeKey, translate]);

  // Derive selectedSkill from the full catalog (not the filtered list) so the
  // open detail sheet keeps showing its skill even if a filter change would
  // otherwise exclude it from the table.
  const selectedSkill = useMemo(
    () => skills.find((skill) => skill.id === selectedSkillId) ?? null,
    [selectedSkillId, skills],
  );

  const effectiveSkillDraft = skillDraft;
  const preparedPatch = prepareSkillDraftPatch(
    originalSkillDraft,
    effectiveSkillDraft,
  );
  const isPending = isSavingSkill || isCustomizing;

  const beginOperation = useCallback(() => {
    const lifecycle = lifecycleRef.current;
    if (
      !isScopeMatch ||
      !lifecycle.isActive ||
      lifecycle.scopeKey !== scopeKey ||
      lifecycle.pendingId ||
      !selectedSkill ||
      lifecycle.selectedId !== selectedSkill.id
    )
      return null;
    versionsRequestRef.current.pendingId = 0;
    versionsRequestRef.current.operationId += 1;
    dispatch({ type: 'VERSIONS_CLEAR' });
    const epoch = lifecycle.epoch;
    const id = ++lifecycle.operationId;
    const selectedId = selectedSkill.id;
    lifecycle.pendingId = id;
    const isCurrent = () =>
      lifecycleRef.current.isActive &&
      lifecycleRef.current.epoch === epoch &&
      lifecycleRef.current.scopeKey === scopeKey &&
      lifecycleRef.current.selectedId === selectedId &&
      lifecycleRef.current.pendingId === id;
    return {
      isCurrent,
      finish: () => {
        if (isCurrent()) lifecycleRef.current.pendingId = 0;
      },
    };
  }, [isScopeMatch, scopeKey, selectedSkill]);

  const handleReadVersions = useCallback(
    async (kind: 'first' | 'older' | 'detail', versionId?: string) => {
      const lifecycle = lifecycleRef.current;
      if (
        !isScopeMatch ||
        !lifecycle.isActive ||
        lifecycle.scopeKey !== scopeKey ||
        !selectedSkill ||
        selectedSkill.canRead !== true ||
        lifecycle.selectedId !== selectedSkill.id ||
        lifecycle.pendingId ||
        isPending ||
        versionsRequestRef.current.pendingId
      )
        return;
      const cursor = kind === 'older' ? state.versions.nextCursor : undefined;
      if (kind === 'older' && (!state.versions.hasMore || cursor === null))
        return;
      if (
        kind === 'detail' &&
        (!versionId ||
          !state.versions.items.some((item) => item.id === versionId))
      )
        return;
      const epoch = lifecycle.epoch;
      const selectedId = selectedSkill.id;
      const operationId = ++versionsRequestRef.current.operationId;
      versionsRequestRef.current.pendingId = operationId;
      const isCurrent = () =>
        lifecycleRef.current.isActive &&
        lifecycleRef.current.epoch === epoch &&
        lifecycleRef.current.scopeKey === scopeKey &&
        lifecycleRef.current.selectedId === selectedId &&
        versionsRequestRef.current.pendingId === operationId &&
        !lifecycleRef.current.pendingId;
      dispatch({ type: 'VERSIONS_START', skillId: selectedId });
      try {
        const service = await acquireService(isCurrent);
        if (!isCurrent() || !service) return;
        if (kind === 'detail' && versionId) {
          const detail = await service.getSkillVersion(selectedId, versionId);
          if (!isCurrent()) return;
          dispatch({ type: 'VERSIONS_DETAIL', skillId: selectedId, detail });
        } else {
          const page = await service.listSkillVersions(selectedId, {
            limit: 20,
            ...(cursor !== undefined && cursor !== null
              ? { beforeVersionNumber: cursor }
              : {}),
          });
          if (!isCurrent()) return;
          dispatch({
            type: 'VERSIONS_LIST',
            skillId: selectedId,
            items: page.items,
            hasMore: page.hasMore,
            nextCursor: page.nextCursor,
          });
        }
      } catch {
        if (!isCurrent()) return;
        dispatch({
          type: 'VERSIONS_ERROR',
          message: translate('versions.unavailable'),
        });
      } finally {
        if (isCurrent()) versionsRequestRef.current.pendingId = 0;
      }
    },
    [
      acquireService,
      isPending,
      isScopeMatch,
      scopeKey,
      selectedSkill,
      state.versions,
      translate,
    ],
  );

  const importLabels = useMemo<SkillImportFormLabels>(
    () => ({
      files: translate('import.files'),
      slug: translate('import.slug'),
      sourceUrl: translate('import.sourceUrl'),
      checksum: translate('import.checksum'),
      submit: translate('import.submit'),
      submitting: translate('import.submitting'),
      selectedFiles: translate('import.selectedFiles'),
      packageHint: translate('import.packageHint'),
      nestedHint: translate('import.nestedHint'),
      failed: translate('import.failed'),
      errors: {
        SLUG: translate('import.errors.SLUG'),
        SOURCE_URL: translate('import.errors.SOURCE_URL'),
        CHECKSUM: translate('import.errors.CHECKSUM'),
        COUNT: translate('import.errors.COUNT'),
        PATH: translate('import.errors.PATH'),
        DIRECTORY: translate('import.errors.DIRECTORY'),
        ROOT: translate('import.errors.ROOT'),
        SIZE: translate('import.errors.SIZE'),
        UTF8: translate('import.errors.UTF8'),
        READ: translate('import.errors.READ'),
      },
    }),
    [translate],
  );

  const handleImportSkill = useCallback(
    async (input: SkillImportInput) => {
      const lifecycle = lifecycleRef.current;
      const hasOpenModal = () =>
        Object.values(ModalEnum).some((modal) => isModalOpen(modal));
      if (
        !isScopeMatch ||
        !lifecycle.isActive ||
        lifecycle.scopeKey !== scopeKey ||
        lifecycle.pendingId ||
        lifecycle.selectedId ||
        selectedSkillId ||
        lifecycle.importSent ||
        state.isImportLocked ||
        isTogglingSkill ||
        pendingSlugs.size > 0 ||
        isPending ||
        hasOpenModal()
      )
        return;
      const epoch = lifecycle.epoch;
      const operationId = ++lifecycle.operationId;
      lifecycle.pendingId = operationId;
      const isCurrent = () =>
        lifecycleRef.current.isActive &&
        lifecycleRef.current.epoch === epoch &&
        lifecycleRef.current.scopeKey === scopeKey &&
        lifecycleRef.current.pendingId === operationId &&
        !lifecycleRef.current.selectedId;
      let wasCreated = false;
      dispatch({ type: 'IMPORT_START' });
      try {
        const service = await acquireService(isCurrent);
        if (!isCurrent() || !service) return;
        if (hasOpenModal()) throw new Error('Import context unavailable');
        lifecycleRef.current.importSent = true;
        dispatch({ type: 'IMPORT_SENT' });
        const created = await service.importSkill(input);
        if (!isCurrent()) return;
        wasCreated = true;
        if (hasOpenModal()) throw new SkillImportCreatedUnavailableError();
        if (
          typeof created.id !== 'string' ||
          !created.id ||
          created.id !== created.id.trim() ||
          PATH_SEPARATOR_CHAR_PATTERN.test(created.id) ||
          [...created.id].some(
            (character) =>
              character.charCodeAt(0) <= 32 ||
              (character.charCodeAt(0) >= 127 &&
                character.charCodeAt(0) <= 159),
          )
        )
          throw new SkillImportCreatedUnavailableError();
        const hydrated = await service.getSkill(created.id);
        if (!isCurrent()) return;
        if (
          hasOpenModal() ||
          hydrated.id !== created.id ||
          typeof hydrated.name !== 'string' ||
          typeof hydrated.description !== 'string' ||
          typeof hydrated.slug !== 'string' ||
          !Array.isArray(hydrated.modalities) ||
          !hydrated.modalities.every((value) => typeof value === 'string') ||
          !Array.isArray(hydrated.channels) ||
          !hydrated.channels.every((value) => typeof value === 'string') ||
          typeof hydrated.workflowStage !== 'string' ||
          typeof hydrated.source !== 'string' ||
          !Array.isArray(hydrated.requiredProviders)
        )
          throw new SkillImportCreatedUnavailableError();
        dispatch({ type: 'IMPORT_DONE' });
        dispatch({ type: 'HYDRATE_SKILL', skill: hydrated });
        writeSelectedIdParam(hydrated.id);
        lifecycleRef.current.pendingId = 0;
        lifecycleRef.current.selectedId = hydrated.id;
        lifecycleRef.current.epoch += 1;
      } catch (failure) {
        if (!isCurrent()) return;
        const classified = classifySkillImportFailure(failure);
        const rejected =
          !wasCreated && classified instanceof SkillImportRejectedError;
        if (rejected) lifecycleRef.current.importSent = false;
        dispatch({
          type: 'IMPORT_ERROR',
          locked: !rejected && lifecycleRef.current.importSent,
          message: translate(
            wasCreated ||
              classified instanceof SkillImportCreatedUnavailableError
              ? 'import.detailsUnavailable'
              : rejected
                ? `import.rejected.${classified.reason}`
                : 'import.failed',
          ),
        });
      } finally {
        if (isCurrent()) lifecycleRef.current.pendingId = 0;
      }
    },
    [
      acquireService,
      isPending,
      isScopeMatch,
      scopeKey,
      selectedSkillId,
      state.isImportLocked,
      isTogglingSkill,
      pendingSlugs,
      translate,
    ],
  );

  const handleSaveSkill = useCallback(async () => {
    if (
      selectedSkill?.canEdit !== true ||
      !preparedPatch.hasChanges ||
      preparedPatch.errors.length
    )
      return;
    const operation = beginOperation();
    if (!operation) return;
    dispatch({ type: 'SAVE_START' });
    try {
      const service = await acquireService(operation.isCurrent);
      if (!operation.isCurrent() || !service) return;
      await service.updateSkill(selectedSkill.id, preparedPatch.patch);
      if (!operation.isCurrent()) return;
      const hydrated = await service.getSkill(selectedSkill.id);
      if (!operation.isCurrent()) return;
      if (hydrated.id !== selectedSkill.id)
        throw new Error('Skill details unavailable');
      const catalog = await service.listSkillsPage(pageQueryRef.current);
      if (!operation.isCurrent()) return;
      dispatch({ type: 'LOAD_SUCCESS', page: catalog });
      dispatch({ type: 'HYDRATE_SKILL', skill: hydrated });
      writeSelectedIdParam(hydrated.id);
    } catch {
      if (!operation.isCurrent()) return;
      dispatch({
        type: 'SAVE_ERROR',
        message: translate('errors.updateFailed'),
      });
    } finally {
      operation.finish();
    }
  }, [acquireService, beginOperation, preparedPatch, selectedSkill, translate]);

  const handleCustomize = useCallback(async () => {
    if (
      selectedSkill?.canFork !== true ||
      forkCreatedForSkillId === selectedSkill.id
    )
      return;
    const operation = beginOperation();
    if (!operation) return;
    let isCreated = false;
    dispatch({ type: 'CUSTOMIZE_START' });
    try {
      const service = await acquireService(operation.isCurrent);
      if (!operation.isCurrent() || !service) return;
      const fork = await service.forkSkill(selectedSkill.id);
      if (!operation.isCurrent()) return;
      isCreated = true;
      dispatch({ type: 'FORK_CREATED', sourceId: selectedSkill.id });
      if (typeof fork.id !== 'string' || !fork.id)
        throw new Error('Fork details unavailable');
      const hydrated = await service.getSkill(fork.id);
      if (!operation.isCurrent()) return;
      if (hydrated.id !== fork.id) throw new Error('Fork details unavailable');
      dispatch({ type: 'HYDRATE_SKILL', skill: hydrated });
      writeSelectedIdParam(hydrated.id);
      operation.finish();
      lifecycleRef.current.selectedId = hydrated.id;
      lifecycleRef.current.epoch += 1;
    } catch {
      if (!operation.isCurrent()) return;
      dispatch({
        type: 'CUSTOMIZE_ERROR',
        message: translate(
          isCreated ? 'errors.forkDetailsFailed' : 'errors.forkFailed',
        ),
      });
    } finally {
      operation.finish();
    }
  }, [
    acquireService,
    beginOperation,
    forkCreatedForSkillId,
    selectedSkill,
    translate,
  ]);

  const handleExportSkill = useCallback(async () => {
    if (selectedSkill?.canExport !== true) return;
    const operation = beginOperation();
    if (!operation) return;
    dispatch({ type: 'SAVE_START' });
    try {
      const service = await acquireService(operation.isCurrent);
      if (!operation.isCurrent() || !service) return;
      const exported = await service.exportSkill(selectedSkill.id);
      if (!operation.isCurrent()) return;
      const blob = new Blob([JSON.stringify(exported, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${selectedSkill.slug}.skill.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      dispatch({ type: 'SAVE_SUCCESS' });
    } catch {
      if (!operation.isCurrent()) return;
      dispatch({
        type: 'SAVE_ERROR',
        message: translate('errors.exportFailed'),
      });
    } finally {
      operation.finish();
    }
  }, [acquireService, beginOperation, selectedSkill, translate]);

  const handleArchiveSkill = useCallback(async () => {
    if (selectedSkill?.canEdit !== true) return;
    const operation = beginOperation();
    if (!operation) return;
    dispatch({ type: 'SAVE_START' });
    try {
      const service = await acquireService(operation.isCurrent);
      if (!operation.isCurrent() || !service) return;
      await service.archiveSkill(selectedSkill.id);
      if (!operation.isCurrent()) return;
      const catalog = await service.listSkillsPage(pageQueryRef.current);
      if (!operation.isCurrent()) return;
      dispatch({ type: 'LOAD_SUCCESS', page: catalog });
      dispatch({ type: 'CLEAR_SELECTED_SKILL' });
      writeSelectedIdParam(null);
      operation.finish();
      lifecycleRef.current.selectedId = '';
      lifecycleRef.current.epoch += 1;
    } catch {
      if (!operation.isCurrent()) return;
      dispatch({
        type: 'SAVE_ERROR',
        message: translate('errors.archiveFailed'),
      });
    } finally {
      operation.finish();
    }
  }, [acquireService, beginOperation, selectedSkill, translate]);

  const handleOpenSamplePrompt = useCallback(() => {
    if (
      !isScopeMatch ||
      !selectedSkill ||
      isPending ||
      lifecycleRef.current.pendingId !== 0 ||
      lifecycleRef.current.scopeKey !== scopeKey ||
      lifecycleRef.current.selectedId !== selectedSkill.id
    )
      return;
    const prompt = translate('samplePrompt', {
      channel: selectedSkill.channels[0] ?? translate('thisChannel'),
      name: selectedSkill.name,
    });
    push(href(`${APP_ROUTES.AGENT.NEW}?prompt=${encodeURIComponent(prompt)}`));
  }, [href, push, selectedSkill, isPending, isScopeMatch, scopeKey, translate]);

  const handleRunInTerminal = useCallback(() => {
    if (!isScopeMatch || !selectedSkill || isPending) return;
    setTerminalSkill(selectedSkill);
  }, [isPending, isScopeMatch, selectedSkill]);

  const handleSkillSelect = useCallback(
    (id: string) => {
      if (!isScopeMatch || lifecycleRef.current.scopeKey !== scopeKey) return;
      const skill = skills.find((item) => item.id === id);
      if (skill) openSkill(skill);
    },
    [isScopeMatch, openSkill, scopeKey, skills],
  );

  const handleCloseDetail = useCallback(() => {
    versionsRequestRef.current.pendingId = 0;
    versionsRequestRef.current.operationId += 1;
    lifecycleRef.current.epoch += 1;
    lifecycleRef.current.pendingId = 0;
    lifecycleRef.current.selectedId = '';
    dispatch({ type: 'CLEAR_SELECTED_SKILL' });
    writeSelectedIdParam(null);
  }, []);

  if (!isReady || !brandId) {
    return <Loading isFullSize={false} />;
  }

  if (!isScopeMatch) {
    return (
      <div className="w-full">
        <Alert variant="destructive">
          {translate('errors.brandUnavailable')}
        </Alert>
      </div>
    );
  }

  if (catalogScopeKeyRef.current !== scopeKey)
    return <Loading isFullSize={false} />;

  return (
    <Container
      fullWidth
      label={translate('heading')}
      leading={
        <SkillSearch
          modalityFilter={modalityFilter}
          onModalityFilterChange={(value) =>
            dispatch({ type: 'SET_MODALITY_FILTER', value })
          }
          onRunsOnFilterChange={(value) =>
            dispatch({ type: 'SET_RUNS_ON_FILTER', value })
          }
          onSearchQueryChange={(value) =>
            dispatch({ type: 'SET_SEARCH_QUERY', value })
          }
          onSourceFilterChange={(value) =>
            dispatch({ type: 'SET_SOURCE_FILTER', value })
          }
          onStageFilterChange={(value) =>
            dispatch({ type: 'SET_STAGE_FILTER', value })
          }
          runsOnFilter={runsOnFilter}
          searchQuery={searchQuery}
          sourceFilter={sourceFilter}
          stageFilter={stageFilter}
        />
      }
      refresh={<ButtonRefresh onClick={() => void refreshCatalog()} />}
      right={
        <SubbarControls
          secondaryActions={
            <Button
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              label={translate('import.action')}
              isDisabled={
                isLoading ||
                isTogglingSkill ||
                pendingSlugs.size > 0 ||
                isPending ||
                state.isImporting ||
                state.isImportLocked ||
                Boolean(selectedSkillId)
              }
              onClick={() => {
                if (
                  isScopeMatch &&
                  !lifecycleRef.current.pendingId &&
                  !lifecycleRef.current.selectedId &&
                  !lifecycleRef.current.importSent &&
                  !Object.values(ModalEnum).some((modal) => isModalOpen(modal))
                )
                  dispatch({ type: 'IMPORT_OPEN' });
              }}
            />
          }
          primaryAction={
            <SkillAgentAction agentHref={href(APP_ROUTES.AGENT.ROOT)} />
          }
        />
      }
      titleVisibility="sr-only"
    >
      {error && !selectedSkill ? (
        <Alert className="mb-4" variant="destructive">
          {error}
        </Alert>
      ) : null}

      {(state.isImportOpen || state.isImportLocked) && !selectedSkillId ? (
        <InsetSurface className="mb-4" density="compact">
          <div className="grid gap-3">
            {state.isImportOpen ? (
              <section
                aria-label={translate('import.title')}
                className="grid gap-3"
              >
                <p className="text-sm text-muted-foreground">
                  {translate('import.description')}
                </p>
                <SkillImportForm
                  {...state.importFields}
                  labels={importLabels}
                  error={state.importError ?? undefined}
                  isDisabled={
                    state.isImportLocked ||
                    isPending ||
                    isLoading ||
                    isTogglingSkill ||
                    pendingSlugs.size > 0
                  }
                  isSubmitting={state.isImporting}
                  scopeKey={scopeKey}
                  resetKey={state.importResetKey}
                  onFilesChange={(files) => {
                    if (
                      !lifecycleRef.current.pendingId &&
                      !lifecycleRef.current.importSent
                    )
                      dispatch({ type: 'IMPORT_FIELDS', fields: { files } });
                  }}
                  onSlugChange={(slug) => {
                    if (
                      !lifecycleRef.current.pendingId &&
                      !lifecycleRef.current.importSent
                    )
                      dispatch({ type: 'IMPORT_FIELDS', fields: { slug } });
                  }}
                  onSourceUrlChange={(sourceUrl) => {
                    if (
                      !lifecycleRef.current.pendingId &&
                      !lifecycleRef.current.importSent
                    )
                      dispatch({
                        type: 'IMPORT_FIELDS',
                        fields: { sourceUrl },
                      });
                  }}
                  onChecksumChange={(checksum) => {
                    if (
                      !lifecycleRef.current.pendingId &&
                      !lifecycleRef.current.importSent
                    )
                      dispatch({ type: 'IMPORT_FIELDS', fields: { checksum } });
                  }}
                  onImport={handleImportSkill}
                />
              </section>
            ) : null}
            {state.isImportLocked ? (
              <Button
                label={translate('import.reset')}
                isDisabled={state.isImporting || isPending}
                onClick={() => void refreshCatalog()}
              />
            ) : null}
          </div>
        </InsetSurface>
      ) : null}

      <InsetSurface className="mb-4" density="compact">
        <Switch
          aria-label={translate('catalog.useDefaults')}
          checked={isUsingDefaults}
          description={translate('catalog.useDefaultsDescription')}
          isDisabled={isTogglingSkill || isLoading}
          label={translate('catalog.useDefaults')}
          onCheckedChange={(isChecked) => void setUseDefaults(isChecked)}
        />
      </InsetSurface>

      <SkillsTable
        enabledSlugs={enabledSlugs}
        isFiltered={Object.values(filterQuery).some((value) => value?.trim())}
        isLoading={isLoading || isPageLoading}
        pendingSlugs={pendingSlugs}
        onSkillSelect={handleSkillSelect}
        onToggleSkill={(slug) => void toggleSkill(slug)}
        skills={skills}
      />
      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={translateTotal('skills', { count: pageTotals.totalDocs })}
          totals={pageTotals}
        />
      </div>

      <SkillDetailPanel
        versions={{
          ...state.versions,
          isDisabled: isPending,
          onLoad: () => void handleReadVersions('first'),
          onLoadOlder: () => void handleReadVersions('older'),
          onView: (versionId) => void handleReadVersions('detail', versionId),
        }}
        customizing={isCustomizing}
        error={error}
        hasChanges={preparedPatch.hasChanges}
        draftErrors={preparedPatch.errors}
        isForkBlocked={forkCreatedForSkillId === selectedSkillId}
        onArchiveSkill={() => void handleArchiveSkill()}
        onClose={handleCloseDetail}
        onExportSkill={() => void handleExportSkill()}
        onCustomize={() => void handleCustomize()}
        onOpenSamplePrompt={handleOpenSamplePrompt}
        onRunInTerminal={handleRunInTerminal}
        onSaveSkill={() => void handleSaveSkill()}
        onSkillDraftChange={(updater) =>
          isScopeMatch &&
          !isPending &&
          lifecycleRef.current.pendingId === 0 &&
          selectedSkill?.canEdit === true &&
          dispatch({
            type: 'SET_SKILL_DRAFT',
            draft: updater(effectiveSkillDraft),
          })
        }
        savingSkill={isSavingSkill}
        selectedSkill={selectedSkill}
        skillDraft={effectiveSkillDraft}
      />
      <SkillTerminalDialog
        onClose={() => setTerminalSkill(null)}
        skill={terminalSkill}
      />
    </Container>
  );
}
