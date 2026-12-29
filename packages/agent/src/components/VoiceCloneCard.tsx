import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import {
  CardGap,
  CardVariant,
  VoiceCloneStatus,
  VoiceProvider,
} from '@genfeedai/contracts';
import type { AgentExistingVoice } from '@genfeedai/contracts/interfaces';
import { getJsonApiErrorMessage } from '@genfeedai/services/core/json-api-error-message';
import { useVisiblePolling } from '@hooks/ui/use-visible-polling/use-visible-polling';
import { useSocketManager } from '@hooks/utils/use-socket-manager/use-socket-manager';
import Card from '@ui/card/Card';
import MediaPlayer from '@ui/media-player/MediaPlayer';
import { InlineMessage } from '@ui/primitives/inline-message';
import { CircleAlert, Mic } from 'lucide-react';
import {
  type ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { VoiceCloneDoneState } from './VoiceCloneDoneState';
import { VoiceCloneDropzone } from './VoiceCloneDropzone';
import { VoiceCloneExistingVoiceSelector } from './VoiceCloneExistingVoiceSelector';
import { VoiceCloneProgress } from './VoiceCloneProgress';

const FILE_EXTENSION_PATTERN = /\.[^.]+$/;

interface VoiceCloneCardProps {
  action: AgentUiActionOf<'voice_clone_card'>;
  apiService: AgentApiService;
}

type CardStatus = 'idle' | 'uploading' | 'cloning' | 'done' | 'error';

const EMPTY_EXISTING_VOICES: AgentExistingVoice[] = [];
const MAX_VOICE_RECONCILIATION_FAILURES = 10;
const MAX_VOICE_RECONCILIATION_ATTEMPTS = 360;
/** Fallback cadence while the websocket is the primary progress channel. */
const VOICE_RECONCILIATION_INTERVAL_MS = 5000;

export function VoiceCloneCard({
  action,
  apiService,
}: VoiceCloneCardProps): ReactElement {
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<CardStatus>('idle');
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(
    action.recommendedVoiceId ?? '',
  );
  const [activeVoiceId, setActiveVoiceId] = useState<string | null>(null);
  const [progress, setProgress] = useState<number>(action.cloneProgress ?? 0);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { isReady, subscribe } = useSocketManager();

  const existingVoices = action.existingVoices ?? EMPTY_EXISTING_VOICES;
  const canUseExisting = action.canUseExisting ?? existingVoices.length > 0;
  const canUpload = action.canUpload ?? true;

  // Prefer explicit selection; fall back to recommended without an effect.
  const effectiveSelectedVoiceId =
    selectedVoiceId || action.recommendedVoiceId || '';

  // use-effect-audit: ignore subscribes to voice clone socket events
  useEffect(() => {
    if (!isReady || !activeVoiceId) {
      return;
    }

    const dispose = subscribe<{
      assetId?: string;
      status?: string;
      metadata?: Record<string, unknown>;
    }>('asset-status', (payload) => {
      if (payload.assetId !== activeVoiceId) {
        return;
      }

      // cloneStatus is a Prisma enum (SCREAMING labels); normalize the
      // socket payload once and compare with enum members only.
      const nextStatus = payload.status?.toUpperCase();
      if (nextStatus === VoiceCloneStatus.READY) {
        setProgress(100);
        setStatus('done');
      } else if (nextStatus === VoiceCloneStatus.FAILED) {
        setStatus('error');
        setError('Voice clone failed. Please try again.');
      } else if (nextStatus === VoiceCloneStatus.CLONING) {
        setStatus('cloning');
        const nextProgress = Number(payload.metadata?.progress ?? 40);
        if (Number.isFinite(nextProgress)) {
          setProgress(Math.max(0, Math.min(99, nextProgress)));
        }
      }
    });

    return () => {
      dispose();
    };
  }, [activeVoiceId, isReady, subscribe]);

  const reconciliationAbortRef = useRef<AbortController | null>(null);
  const reconciliationVoiceIdRef = useRef<string | null>(null);
  const reconciliationFailuresRef = useRef(0);
  const reconciliationAttemptsRef = useRef(0);

  // Each cloned voice gets its own attempt budget, and switching voices aborts
  // the request still in flight for the previous one.
  // use-effect-audit: ignore abortable reconciliation polling
  useEffect(() => {
    const controller = new AbortController();

    reconciliationAbortRef.current = controller;
    reconciliationVoiceIdRef.current = activeVoiceId;
    reconciliationFailuresRef.current = 0;
    reconciliationAttemptsRef.current = 0;

    return () => {
      controller.abort();
    };
  }, [activeVoiceId]);

  const reconcileVoiceClone = useCallback(async () => {
    const signal = reconciliationAbortRef.current?.signal;

    if (!activeVoiceId) {
      return;
    }

    // A response for a voice the card has moved on from must not resolve the
    // one on screen; the abort signal only covers the request that carries it.
    const isStillReconciling = (): boolean =>
      reconciliationVoiceIdRef.current === activeVoiceId;

    if (action.voiceoverText) {
      reconciliationAttemptsRef.current += 1;

      try {
        const asset = await apiService.getGeneratedAsset(activeVoiceId, signal);

        if (!isStillReconciling()) {
          return;
        }

        reconciliationFailuresRef.current = 0;
        const nextStatus = asset.status.toUpperCase();

        if (nextStatus === 'GENERATED' || nextStatus === 'VALIDATED') {
          setProgress(100);
          setStatus('done');
        } else if (
          ['ARCHIVED', 'CANCELLED', 'FAILED', 'REJECTED'].includes(nextStatus)
        ) {
          setStatus('error');
          setError('Voice generation failed. Please try again.');
        } else if (
          reconciliationAttemptsRef.current >= MAX_VOICE_RECONCILIATION_ATTEMPTS
        ) {
          setStatus('error');
          setError(
            'Voice generation is taking longer than expected. Please try again.',
          );
        }
      } catch {
        if (!isStillReconciling()) {
          return;
        }

        reconciliationFailuresRef.current += 1;

        if (
          reconciliationFailuresRef.current >= MAX_VOICE_RECONCILIATION_FAILURES
        ) {
          setStatus('error');
          setError('Unable to reconcile voice generation. Please try again.');
        }
      }

      return;
    }

    try {
      const voices = await apiService.getClonedVoices();

      if (!isStillReconciling()) {
        return;
      }

      const voice = voices.find((item) => item.id === activeVoiceId);

      if (!voice?.cloneStatus) {
        return;
      }

      if (voice.cloneStatus === VoiceCloneStatus.READY) {
        setProgress(100);
        setStatus('done');
        return;
      }

      if (voice.cloneStatus === VoiceCloneStatus.FAILED) {
        setStatus('error');
        setError('Voice clone failed. Please try again.');
      }
    } catch {
      // Intentionally ignored — websocket updates are primary, polling is fallback.
    }
  }, [action.voiceoverText, activeVoiceId, apiService]);

  useVisiblePolling(reconcileVoiceClone, {
    intervalMs: VOICE_RECONCILIATION_INTERVAL_MS,
    isEnabled: status === 'cloning' && Boolean(activeVoiceId),
  });

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const selected = e.target.files?.[0];
      if (selected) {
        setFile(selected);
        setError(null);
      }
    },
    [],
  );

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const dropped = e.dataTransfer.files?.[0];
    if (dropped?.type.startsWith('audio/')) {
      setFile(dropped);
      setError(null);
    } else {
      setError('Please drop an audio file');
    }
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);

  const handleUseExisting = useCallback(async () => {
    if (!effectiveSelectedVoiceId) {
      setError('Select a voice first.');
      return;
    }

    if (!action.brandId && !action.voiceoverText) {
      setError('No active brand found. Select a brand and retry.');
      return;
    }

    setStatus('uploading');
    setError(null);

    try {
      if (action.brandId) {
        await apiService.setBrandVoiceDefaults(action.brandId, {
          defaultVoiceId: effectiveSelectedVoiceId,
        });
      }
      if (action.voiceoverText) {
        const accepted = await apiService.generateVoice({
          sourceActionId: action.id,
          text: action.voiceoverText,
          voiceId: effectiveSelectedVoiceId,
          waitForCompletion: false,
        });
        setActiveVoiceId(accepted.id);
        setProgress(10);
        setStatus('cloning');
        return;
      }
      setStatus('done');
    } catch (err: unknown) {
      setStatus('error');
      setError(
        getJsonApiErrorMessage(
          err,
          'Failed to set default voice for this brand.',
        ),
      );
    }
  }, [
    action.brandId,
    action.id,
    action.voiceoverText,
    apiService,
    effectiveSelectedVoiceId,
  ]);

  const handleClone = useCallback(async () => {
    if (!file) {
      return;
    }
    setStatus('uploading');
    setError(null);

    try {
      const formData = new FormData();
      formData.append(
        'name',
        file.name.replace(FILE_EXTENSION_PATTERN, '') || 'My Voice',
      );
      formData.append('provider', VoiceProvider.ELEVENLABS);
      formData.append('file', file);
      const voice = await apiService.cloneVoice(formData);
      setActiveVoiceId(voice.id);

      if (action.brandId) {
        await apiService.setBrandVoiceDefaults(action.brandId, {
          defaultVoiceId: voice.id,
        });
      }

      if (voice.cloneStatus === VoiceCloneStatus.READY) {
        setProgress(100);
        setStatus('done');
        return;
      }

      setProgress(30);
      setStatus('cloning');
    } catch (err: unknown) {
      setStatus('error');
      setError(getJsonApiErrorMessage(err, 'Failed to start voice cloning.'));
    }
  }, [action.brandId, apiService, file]);

  if (status === 'done') {
    return <VoiceCloneDoneState />;
  }

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <Mic className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold">
          {action.title || 'Clone Voice'}
        </h3>
      </div>

      {action.description && (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      )}

      {action.audioUrl && (
        <div className="mb-3">
          <MediaPlayer src={action.audioUrl} label="Voice preview" />
        </div>
      )}

      {canUseExisting && (
        <VoiceCloneExistingVoiceSelector
          existingVoices={existingVoices}
          selectedVoiceId={effectiveSelectedVoiceId}
          status={status}
          onValueChange={(value) => setSelectedVoiceId(value)}
          onUseExisting={handleUseExisting}
        />
      )}

      {canUpload && (
        <VoiceCloneDropzone
          file={file}
          status={status}
          fileInputRef={fileInputRef}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onFileChange={handleFileChange}
          onClone={handleClone}
        />
      )}

      {/* Progress (when cloning is in progress from server) */}
      {status === 'cloning' && progress > 0 && progress < 100 && (
        <VoiceCloneProgress progress={progress} />
      )}

      {error && (
        <InlineMessage
          size="xs"
          tone="error"
          className="mt-3 flex items-center gap-1"
        >
          <CircleAlert className="size-4" />
          {error}
        </InlineMessage>
      )}
    </Card>
  );
}
