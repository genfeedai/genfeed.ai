'use client';

import { MarginInputMode, parseMarginInputMode } from '@genfeedai/contracts';
import {
  DEFAULT_PLATFORM_FEATURE_SETTINGS,
  parsePlatformFeatureSettings,
  parseTypedDecisionProvider,
} from '@genfeedai/contracts/constants';
import type {
  IBrandVisionModelOptions,
  IPlatformFeatureSettings,
  IPlatformSetting,
  IXMentionAccountOption,
  TypedDecisionProviderName,
} from '@genfeedai/contracts/interfaces';
import {
  DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER,
  DEFAULT_GENERATION_MARGIN_MULTIPLIER,
} from '@genfeedai/pricing';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdminPlatformSettingsService } from '@services/admin/platform-settings.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { PlatformSettingsContextValue } from '@/features/admin/props/platform-settings.props';
import {
  liveMultiplierFor,
  marginReadout,
  percentInputFor,
  resolveFieldMultiplier,
} from './platform-settings-margin.helper';

const NO_BRAND_VISION_MODELS: IBrandVisionModelOptions = {
  detect: [],
  id: 'brand-vision-models',
  ocr: [],
};

/** How long an edit waits for the next one before it is written. */
const AUTO_SAVE_DELAY_MS = 500;

const PlatformSettingsContext =
  createContext<PlatformSettingsContextValue | null>(null);

export function usePlatformSettings(): PlatformSettingsContextValue {
  const context = useContext(PlatformSettingsContext);
  if (!context) {
    throw new Error(
      'usePlatformSettings must be used inside PlatformSettingsProvider',
    );
  }
  return context;
}

/**
 * Owns the one copy of the platform settings that every /admin/platform page
 * edits. The layout persists across those pages, so an edit survives
 * navigating between them. An edit saves itself a moment after the last
 * change, and a value that is not valid yet waits until it is.
 */
export default function PlatformSettingsProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [marginInputMode, setMarginInputMode] = useState<MarginInputMode>(
    MarginInputMode.MARGIN,
  );
  const [generationMultiplier, setGenerationMultiplier] = useState(
    DEFAULT_GENERATION_MARGIN_MULTIPLIER,
  );
  const [agentChatMultiplier, setAgentChatMultiplier] = useState(
    DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER,
  );
  const [generationPercentInput, setGenerationPercentInput] = useState(() =>
    percentInputFor(
      DEFAULT_GENERATION_MARGIN_MULTIPLIER,
      MarginInputMode.MARGIN,
    ),
  );
  const [agentChatPercentInput, setAgentChatPercentInput] = useState(() =>
    percentInputFor(
      DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER,
      MarginInputMode.MARGIN,
    ),
  );
  const [typedDecisionProvider, setTypedDecisionProvider] =
    useState<TypedDecisionProviderName>(parseTypedDecisionProvider(undefined));
  const [featureSettings, setFeatureSettings] =
    useState<IPlatformFeatureSettings>(DEFAULT_PLATFORM_FEATURE_SETTINGS);
  const [brandVisionModels, setBrandVisionModels] =
    useState<IBrandVisionModelOptions>(NO_BRAND_VISION_MODELS);
  const [xMentionAccounts, setXMentionAccounts] = useState<
    readonly IXMentionAccountOption[]
  >([]);
  const [invalidFeatureFieldIds, setInvalidFeatureFieldIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  // Unknown counts as available: only an explicit `false` from the API marks
  // the mailer as missing (enforcement keeps its own safe default).
  const [isEmailDeliveryConfigured, setIsEmailDeliveryConfigured] =
    useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  // Every edit bumps the edit count and restarts the timer that writes it, so
  // a burst of typing is one save. The saved count is the edit count the last
  // started write covered, which tells a late response from a newer edit.
  const editCountRef = useRef(0);
  const savedCountRef = useRef(0);
  const isSaveRunningRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef<() => Promise<void>>(async () => undefined);
  const translate = useTranslations('pages.platformSettings');
  const notificationsService = NotificationsService.getInstance();
  const getPlatformSettingsService = useAuthedService((token: string) =>
    AdminPlatformSettingsService.getInstance(token),
  );

  /** Queues a write of everything on the page once the edits pause. */
  const markEdited = useCallback(() => {
    editCountRef.current += 1;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void saveRef.current();
    }, AUTO_SAVE_DELAY_MS);
  }, []);

  const handleFeatureFieldValidity = useCallback(
    (fieldId: string, isValid: boolean) => {
      setInvalidFeatureFieldIds((current) => {
        if (current.has(fieldId) !== isValid) {
          return current;
        }
        const next = new Set(current);
        if (isValid) {
          next.delete(fieldId);
        } else {
          next.add(fieldId);
        }
        return next;
      });
      // An invalid entry holds every save back. When it is fixed, or dropped
      // by leaving its page, the edits it held back are written.
      if (isValid && editCountRef.current !== savedCountRef.current) {
        markEdited();
      }
    },
    [markEdited],
  );

  const applyMargins = useCallback(
    (
      data: Pick<
        IPlatformSetting,
        | 'marginInputMode'
        | 'marginMultiplierAgentChat'
        | 'marginMultiplierGeneration'
      >,
    ) => {
      const mode = parseMarginInputMode(data.marginInputMode);
      setMarginInputMode(mode);
      setGenerationMultiplier(data.marginMultiplierGeneration);
      setAgentChatMultiplier(data.marginMultiplierAgentChat);
      setGenerationPercentInput(
        percentInputFor(data.marginMultiplierGeneration, mode),
      );
      setAgentChatPercentInput(
        percentInputFor(data.marginMultiplierAgentChat, mode),
      );
    },
    [],
  );

  const loadSettings = useCallback(
    async (signal: AbortSignal) => {
      try {
        const service = await getPlatformSettingsService();
        const [data, models, mentionAccounts] = await Promise.all([
          service.getSettings(signal),
          // The model choices are a convenience: without them the selects
          // keep showing the stored choice and the rest of the page works.
          service.getBrandVisionModels(signal).catch((error: unknown) => {
            if (!signal.aborted) {
              logger.error('Failed to load brand vision models', error);
            }
            return NO_BRAND_VISION_MODELS;
          }),
          service.getXMentionAccounts(signal).then(
            ({ accounts }) => accounts,
            (error: unknown) => {
              if (!signal.aborted) {
                logger.error('Failed to load X mention accounts', error);
              }
              return [];
            },
          ),
        ]);

        if (!signal.aborted) {
          applyMargins(data);
          setTypedDecisionProvider(
            parseTypedDecisionProvider(data.typedDecisionProvider),
          );
          setFeatureSettings(parsePlatformFeatureSettings(data));
          setBrandVisionModels(models);
          setXMentionAccounts(mentionAccounts);
          setIsEmailDeliveryConfigured(
            data.isEmailDeliveryConfigured !== false,
          );
        }
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load platform settings', error);
          notificationsService.error(translate('errors.loadFailed'));
        }
      } finally {
        if (!signal.aborted) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [applyMargins, getPlatformSettingsService, notificationsService, translate],
  );

  // use-effect-audit: ignore abortable work
  useEffect(() => {
    const controller = new AbortController();
    loadSettings(controller.signal);

    return () => controller.abort();
  }, [loadSettings]);

  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    await loadSettings(new AbortController().signal);
  }, [loadSettings]);

  // Leaving /admin/platform inside the delay must not drop the last edit.
  // use-effect-audit: ignore writes the pending edit and releases the timer on unmount
  useEffect(
    () => () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        void saveRef.current();
      }
    },
    [],
  );

  /**
   * A field the operator never touched keeps its exact committed multiplier
   * across a mode switch — only a field with a genuine edit gets re-parsed
   * (and, in the new mode, redisplayed from that freshly resolved value).
   */
  function handleModeChange(nextMode: string): void {
    const mode = parseMarginInputMode(nextMode);

    const nextGenerationMultiplier = liveMultiplierFor(
      generationPercentInput,
      marginInputMode,
      generationMultiplier,
    );
    const nextAgentChatMultiplier = liveMultiplierFor(
      agentChatPercentInput,
      marginInputMode,
      agentChatMultiplier,
    );

    setGenerationMultiplier(nextGenerationMultiplier);
    setAgentChatMultiplier(nextAgentChatMultiplier);
    setGenerationPercentInput(percentInputFor(nextGenerationMultiplier, mode));
    setAgentChatPercentInput(percentInputFor(nextAgentChatMultiplier, mode));
    setMarginInputMode(mode);
    markEdited();
  }

  const formatReadout = (values: {
    margin: number;
    markup: number;
    sell: string;
  }) => translate('margins.readout', values);
  const marginErrors = {
    marginTooHigh: translate('errors.marginTooHigh'),
    markupTooLow: translate('errors.markupTooLow'),
    notANumber: translate('errors.notANumber'),
  };
  const generationResolved = resolveFieldMultiplier(
    generationPercentInput,
    marginInputMode,
    generationMultiplier,
    marginErrors,
  );
  const agentChatResolved = resolveFieldMultiplier(
    agentChatPercentInput,
    marginInputMode,
    agentChatMultiplier,
    marginErrors,
  );

  /**
   * Writes every page's settings. A value that is not valid yet is skipped
   * without a message: its field already shows what is wrong, and the next
   * valid edit writes it.
   */
  async function save(): Promise<void> {
    if ('error' in generationResolved || 'error' in agentChatResolved) {
      return;
    }
    // A numeric field clears its own invalidity when its page unmounts, so a
    // field still flagged here is on the page the operator is looking at.
    if (invalidFeatureFieldIds.size > 0 || isSaveRunningRef.current) {
      return;
    }

    isSaveRunningRef.current = true;
    savedCountRef.current = editCountRef.current;
    // Module and feature flags are edited on Admin → Flags (#5468) and
    // Featured pins on Admin → Automation → Workflows (#5511); resending the
    // copy loaded here would undo a change made there meanwhile.
    const {
      featuredWorkflowIds: _pinsEditedElsewhere,
      flags: _flagsEditedElsewhere,
      ...switches
    } = featureSettings;

    try {
      const service = await getPlatformSettingsService();
      const updated = await service.updateSettings({
        marginInputMode,
        marginMultiplierAgentChat: agentChatResolved.multiplier,
        marginMultiplierGeneration: generationResolved.multiplier,
        typedDecisionProvider,
        ...switches,
      });
      setIsEmailDeliveryConfigured(updated.isEmailDeliveryConfigured !== false);
      // The response replaces what is on screen only while nothing was typed
      // since the write started; otherwise it would undo that typing.
      if (editCountRef.current === savedCountRef.current) {
        applyMargins(updated);
        setTypedDecisionProvider(
          parseTypedDecisionProvider(updated.typedDecisionProvider),
        );
        setFeatureSettings(parsePlatformFeatureSettings(updated));
      }
    } catch (error) {
      logger.error('Failed to save platform settings', error);
      // The API rejects a provider this deployment has no key for (typed
      // decisions or moderation); that reason is the whole point of the
      // message, so surface it rather than "failed".
      notificationsService.error(
        getJsonApiErrorMessage(error, translate('errors.saveFailed')),
      );
    } finally {
      isSaveRunningRef.current = false;
      if (editCountRef.current !== savedCountRef.current) {
        markEdited();
      }
    }
  }
  saveRef.current = save;

  const value: PlatformSettingsContextValue = {
    brandVisionModels,
    featureSettings,
    isEmailDeliveryConfigured,
    isLoading,
    isRefreshing,
    margins: {
      agentChatError:
        'error' in agentChatResolved ? agentChatResolved.error : undefined,
      agentChatPercentInput,
      agentChatReadout: marginReadout(
        liveMultiplierFor(
          agentChatPercentInput,
          marginInputMode,
          agentChatMultiplier,
        ),
        formatReadout,
      ),
      generationError:
        'error' in generationResolved ? generationResolved.error : undefined,
      generationPercentInput,
      generationReadout: marginReadout(
        liveMultiplierFor(
          generationPercentInput,
          marginInputMode,
          generationMultiplier,
        ),
        formatReadout,
      ),
      marginInputMode,
      modeUnit: marginInputMode === 'MARKUP' ? 'markup' : 'margin',
      onAgentChatPercentInputChange: (input) => {
        setAgentChatPercentInput(input);
        markEdited();
      },
      onGenerationPercentInputChange: (input) => {
        setGenerationPercentInput(input);
        markEdited();
      },
      onModeChange: handleModeChange,
    },
    onFeatureFieldValidityChange: handleFeatureFieldValidity,
    onFeatureSettingsChange: (next) => {
      setFeatureSettings(next);
      markEdited();
    },
    onTypedDecisionProviderChange: (provider) => {
      setTypedDecisionProvider(provider);
      markEdited();
    },
    refresh,
    typedDecisionProvider,
    xMentionAccounts,
  };

  return (
    <PlatformSettingsContext.Provider value={value}>
      {children}
    </PlatformSettingsContext.Provider>
  );
}
