import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type {
  IActionHandlers,
  ILoadingStates,
  IQuickAction,
  IQuickActionCopy,
} from '@genfeedai/contracts/interfaces/ui/quick-actions.interface';
import {
  ACTION_SECTION_BY_ID,
  buildGeneratedQuickActions,
  createDisabledPlaceholderAction,
  createDownloadAction,
  createPublishAction,
  createSeeDetailsAction,
  QUICK_ACTION_SECTION_ORDER,
  type QuickActionSection,
} from '@ui/quick-actions/config/quick-actions.config';
import { useMemo } from 'react';

type ContextActionId = 'prompt' | 'scope' | 'status';

export interface UseQuickActionsParams {
  selectedIngredient?: IIngredient | null;
  handlers: IActionHandlers;
  loadingStates: ILoadingStates;
  isVideo: boolean;
  hasPromptControl?: boolean;
  hasScopeControl?: boolean;
  hasStatusControl?: boolean;
  /** Host-translated copy; Open in Editor and Resize need it to render. */
  copy?: IQuickActionCopy;
}

function compactActions(
  actions: Array<IQuickAction | null | undefined>,
): IQuickAction[] {
  return actions.filter((action): action is IQuickAction => action != null);
}

function selectPrimaryActions(
  actionMap: Map<string, IQuickAction>,
  preferredIds: readonly string[],
  fallbackId: string | null,
  backupIds: readonly string[],
): IQuickAction[] {
  const selectedActions: IQuickAction[] = [];
  const selectedActionIds = new Set<string>();

  const tryAddAction = (actionId: string | null | undefined): boolean => {
    if (!actionId) {
      return false;
    }

    const action = actionMap.get(actionId);
    if (!action || selectedActionIds.has(action.id)) {
      return false;
    }

    selectedActions.push(action);
    selectedActionIds.add(action.id);
    return true;
  };

  for (const preferredId of preferredIds) {
    if (!tryAddAction(preferredId)) {
      tryAddAction(fallbackId);
    }

    if (selectedActions.length >= 3) {
      return selectedActions.slice(0, 3);
    }
  }

  for (const backupId of backupIds) {
    tryAddAction(backupId);

    if (selectedActions.length >= 3) {
      return selectedActions.slice(0, 3);
    }
  }

  return selectedActions;
}

function applyMenuSections(actions: IQuickAction[]): IQuickAction[] {
  const groupedActions = new Map<QuickActionSection, IQuickAction[]>(
    QUICK_ACTION_SECTION_ORDER.map((section) => [section, []]),
  );
  const ungroupedActions: IQuickAction[] = [];

  for (const action of actions) {
    const section = ACTION_SECTION_BY_ID[action.id];
    if (section) {
      groupedActions.get(section)?.push(action);
    } else {
      ungroupedActions.push(action);
    }
  }

  const orderedMenuActions: IQuickAction[] = [];
  for (const section of QUICK_ACTION_SECTION_ORDER) {
    for (const action of groupedActions.get(section) ?? []) {
      orderedMenuActions.push({ ...action, sectionLabel: section });
    }
  }

  return [...orderedMenuActions, ...ungroupedActions];
}

export function useQuickActions({
  selectedIngredient,
  handlers,
  loadingStates,
  isVideo,
  hasPromptControl = false,
  hasScopeControl = false,
  hasStatusControl = false,
  copy,
}: UseQuickActionsParams) {
  const contextActions = useMemo(() => {
    if (!selectedIngredient) {
      return [];
    }

    const nextContextActions: Array<{ id: ContextActionId }> = [];
    if (hasPromptControl) {
      nextContextActions.push({ id: 'prompt' });
    }
    if (hasStatusControl) {
      nextContextActions.push({ id: 'status' });
    }
    if (hasScopeControl) {
      nextContextActions.push({ id: 'scope' });
    }

    return nextContextActions;
  }, [hasPromptControl, hasScopeControl, hasStatusControl, selectedIngredient]);

  const generatedActions = useMemo(() => {
    if (!selectedIngredient) {
      return [];
    }

    return buildGeneratedQuickActions({
      copy,
      handlers,
      ingredient: selectedIngredient,
      isVideo,
      loadingStates,
    });
  }, [copy, selectedIngredient, handlers, isVideo, loadingStates]);

  const downloadAction = useMemo(
    () =>
      selectedIngredient
        ? createDownloadAction(
            selectedIngredient,
            handlers.onDownload,
            loadingStates.isDownloading,
          )
        : null,
    [handlers.onDownload, loadingStates.isDownloading, selectedIngredient],
  );

  const publishAction = useMemo(
    () =>
      selectedIngredient &&
      selectedIngredient.category !== IngredientCategory.MODEL_3D
        ? createPublishAction(
            selectedIngredient,
            handlers.onPublish,
            loadingStates.isPublishing,
          )
        : null,
    [handlers.onPublish, loadingStates.isPublishing, selectedIngredient],
  );

  const primaryActions = useMemo(() => {
    if (!selectedIngredient) {
      return [];
    }

    const isProcessing =
      selectedIngredient.status === IngredientStatus.PROCESSING;
    const isGif = selectedIngredient.category === IngredientCategory.GIF;
    // A GLB has no channel to publish to; it is previewed, downloaded and shared.
    const isModel3d =
      selectedIngredient.category === IngredientCategory.MODEL_3D;

    const openAction = !isGif
      ? createSeeDetailsAction(selectedIngredient, handlers.onSeeDetails)
      : null;

    const resolvedOpenAction =
      openAction ??
      createDisabledPlaceholderAction(
        'open',
        'Open',
        isGif
          ? 'Open is unavailable for this asset'
          : 'Open is available in supported scopes only',
      );

    const resolvedDownloadAction = isProcessing
      ? createDisabledPlaceholderAction(
          'download',
          'Download',
          'Download is unavailable while processing',
          downloadAction,
        )
      : (downloadAction ??
        createDisabledPlaceholderAction(
          'download',
          'Download',
          'Download is locked. Complete setup to unlock.',
        ));

    const resolvedPublishAction = isProcessing
      ? createDisabledPlaceholderAction(
          'publish',
          'Publish',
          'Publish is unavailable while processing',
          publishAction,
        )
      : (publishAction ??
        createDisabledPlaceholderAction(
          'publish',
          'Publish',
          'Publish is locked. Complete setup to unlock.',
        ));

    const actionMap = new Map(
      compactActions([
        resolvedOpenAction,
        resolvedDownloadAction,
        isModel3d ? null : resolvedPublishAction,
        ...generatedActions,
      ]).map((action) => [action.id, action]),
    );

    if (isProcessing) {
      return compactActions([
        actionMap.get(resolvedOpenAction.id),
        actionMap.get('download'),
        actionMap.get('publish'),
      ]);
    }

    if (isVideo) {
      return selectPrimaryActions(
        actionMap,
        ['see-details', 'trim', 'captions'],
        'download',
        ['download', 'publish', 'share'],
      );
    }

    if (isGif) {
      return selectPrimaryActions(
        actionMap,
        ['see-details', 'download', 'share'],
        null,
        ['favorite', 'publish'],
      );
    }

    if (isModel3d) {
      return selectPrimaryActions(
        actionMap,
        ['see-details', 'download', 'share'],
        null,
        ['favorite'],
      );
    }

    return selectPrimaryActions(
      actionMap,
      ['see-details', 'remix', 'use-as-video-reference'],
      'convert-to-video',
      ['download', 'publish', 'share'],
    );
  }, [
    downloadAction,
    generatedActions,
    handlers.onSeeDetails,
    isVideo,
    publishAction,
    selectedIngredient,
  ]);

  const menuActions = useMemo(() => {
    const primaryActionIds = new Set(primaryActions.map((action) => action.id));

    const filteredMenuActions = compactActions([
      downloadAction,
      publishAction,
      ...generatedActions,
    ]).filter((action) => {
      if (!action.showInMenu || primaryActionIds.has(action.id)) {
        return false;
      }

      if (hasPromptControl && action.id === 'copy-prompt') {
        return false;
      }

      if (hasStatusControl && action.id.startsWith('mark-')) {
        return false;
      }

      return true;
    });

    return applyMenuSections(filteredMenuActions);
  }, [
    downloadAction,
    generatedActions,
    hasPromptControl,
    hasStatusControl,
    primaryActions,
    publishAction,
  ]);

  const actions = useMemo(
    () => [...primaryActions, ...menuActions],
    [menuActions, primaryActions],
  );

  return {
    actions,
    contextActions,
    menuActions,
    primaryActions,
  };
}
