'use client';

import {
  createDesktopRemotePairing,
  refreshDesktopStudioGlobal,
  revokeDesktopRemoteSession,
  useDesktopStudioGlobal,
} from '@genfeedai/agent/stores/desktop-studio.store';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  DesktopRemoteSessionScope,
  IDesktopRemotePairingResult,
  IDesktopRemoteSessionRecord,
  IDesktopStudioStatus,
} from '@genfeedai/contracts/desktop';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import {
  OptionSelect,
  type OptionSelectOption,
} from '@ui/primitives/option-select';
import { StatusDot } from '@ui/primitives/status-dot';
import { Check, Copy, KeyRound, Smartphone, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo, useState } from 'react';

type CompanionScopePreset = 'decide' | 'operate' | 'read';

const SCOPE_PRESETS: Record<CompanionScopePreset, DesktopRemoteSessionScope[]> =
  {
    decide: ['studio:read', 'studio:decide'],
    operate: ['studio:read', 'studio:decide', 'studio:operate'],
    read: ['studio:read'],
  };

function isScopePreset(value: string): value is CompanionScopePreset {
  return value === 'read' || value === 'decide' || value === 'operate';
}

interface AgentRemoteCompanionButtonProps {
  /** Controlled overrides for tests. */
  onCreatePairing?: (
    scopes: DesktopRemoteSessionScope[],
  ) => Promise<IDesktopRemotePairingResult | null>;
  onRevokeSession?: (sessionId: string) => Promise<boolean>;
  sessions?: IDesktopRemoteSessionRecord[];
  status?: IDesktopStudioStatus | null;
}

/**
 * Quiet Desktop toolbar button opening the Remote Companion pairing sheet:
 * generates short-lived one-time pairing codes with narrowing-only scopes
 * (`studio:read`, `studio:decide`, `studio:operate`) and manages active paired
 * companion sessions.
 */
export function AgentRemoteCompanionButton({
  onCreatePairing,
  onRevokeSession,
  sessions: controlledSessions,
  status: controlledStatus,
}: AgentRemoteCompanionButtonProps): ReactElement | null {
  const translate = useTranslations('agent.remoteCompanion');
  const studioGlobal = useDesktopStudioGlobal();
  const [isOpen, setIsOpen] = useState(false);
  const [scopePreset, setScopePreset] =
    useState<CompanionScopePreset>('decide');
  const [pairing, setPairing] = useState<IDesktopRemotePairingResult | null>(
    null,
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const hasStudio = Boolean(
    controlledSessions || onCreatePairing || getGenfeedDesktopBridge()?.studio,
  );

  const sessions = controlledSessions ?? studioGlobal.remoteSessions;
  const status =
    controlledStatus !== undefined ? controlledStatus : studioGlobal.status;
  const activeSessions = sessions.filter((session) => !session.revokedAt);

  const scopeOptions = useMemo<OptionSelectOption[]>(
    () => [
      { label: translate('scopeRead'), value: 'read' },
      { label: translate('scopeDecide'), value: 'decide' },
      { label: translate('scopeOperate'), value: 'operate' },
    ],
    [translate],
  );

  if (!hasStudio) {
    return null;
  }

  const handleGenerate = async (): Promise<void> => {
    if (isGenerating) {
      return;
    }
    setIsGenerating(true);
    setCopiedCode(false);
    try {
      const scopes = SCOPE_PRESETS[scopePreset];
      const result = onCreatePairing
        ? await onCreatePairing(scopes)
        : await createDesktopRemotePairing(scopes);
      if (result) {
        setPairing(result);
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRevoke = async (sessionId: string): Promise<void> => {
    if (revokingId === sessionId) {
      return;
    }
    setRevokingId(sessionId);
    try {
      if (onRevokeSession) {
        await onRevokeSession(sessionId);
      } else {
        await revokeDesktopRemoteSession(sessionId);
      }
    } finally {
      setRevokingId((current) => (current === sessionId ? null : current));
    }
  };

  const handleCopyCode = (): void => {
    if (!pairing) {
      return;
    }
    void navigator.clipboard
      ?.writeText(pairing.code)
      .then(() => setCopiedCode(true))
      .catch(() => undefined);
  };

  return (
    <>
      <Button
        ariaLabel={translate('buttonAria')}
        data-testid="agent-remote-companion-button"
        onClick={() => {
          setIsOpen(true);
          refreshDesktopStudioGlobal();
        }}
        size={ButtonSize.SM}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      >
        <Smartphone aria-hidden="true" className="mr-1 size-3.5" />
        {translate('button')}
        {activeSessions.length > 0 ? <StatusDot tone="success" /> : null}
      </Button>

      <Dialog onOpenChange={setIsOpen} open={isOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{translate('title')}</DialogTitle>
            <DialogDescription>{translate('description')}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="space-y-4">
              {status ? (
                <div className="rounded-card border border-border bg-secondary/40 px-3 py-2">
                  <p className="text-2xs font-medium uppercase tracking-label text-muted-foreground">
                    {translate('endpointLabel')}
                  </p>
                  <p
                    className="mt-0.5 font-mono text-xs text-foreground"
                    data-testid="remote-companion-endpoint"
                  >
                    {`${status.baseUrl}/companion`}
                  </p>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <OptionSelect
                  ariaLabel={translate('scopeAria')}
                  className="h-8 flex-1 text-xs"
                  onValueChange={(value) => {
                    if (isScopePreset(value)) {
                      setScopePreset(value);
                    }
                  }}
                  options={scopeOptions}
                  testId="remote-companion-scope-select"
                  value={scopePreset}
                />
                <Button
                  data-testid="remote-companion-generate-button"
                  disabled={isGenerating}
                  onClick={() => void handleGenerate()}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.DEFAULT}
                  withWrapper={false}
                >
                  <KeyRound aria-hidden="true" className="mr-1 size-3.5" />
                  {translate('generateCode')}
                </Button>
              </div>

              {pairing ? (
                <div
                  className="rounded-card border border-primary/40 bg-primary/5 p-3"
                  data-testid="remote-companion-pairing-card"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-2xs font-medium uppercase tracking-label text-muted-foreground">
                        {translate('oneTimeCode')}
                      </p>
                      <p
                        className="mt-1 font-mono text-lg font-semibold tracking-label text-foreground"
                        data-testid="remote-companion-pairing-code"
                      >
                        {pairing.code}
                      </p>
                    </div>
                    <Button
                      onClick={handleCopyCode}
                      size={ButtonSize.SM}
                      variant={ButtonVariant.SECONDARY}
                      withWrapper={false}
                    >
                      {copiedCode ? (
                        <>
                          <Check aria-hidden="true" className="mr-1 size-3.5" />
                          {translate('copied')}
                        </>
                      ) : (
                        <>
                          <Copy aria-hidden="true" className="mr-1 size-3.5" />
                          {translate('copyCode')}
                        </>
                      )}
                    </Button>
                  </div>
                  <p className="mt-2 text-2xs text-muted-foreground">
                    {translate('expiresHint', {
                      scopes: pairing.scopes.join(', '),
                    })}
                  </p>
                </div>
              ) : null}

              <div>
                <p className="text-2xs font-semibold uppercase tracking-label text-muted-foreground">
                  {translate('pairedDevices', { count: activeSessions.length })}
                </p>
                {activeSessions.length === 0 ? (
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    {translate('noPairedDevices')}
                  </p>
                ) : (
                  <ul
                    className="mt-2 divide-y divide-border/50"
                    data-testid="remote-companion-sessions-list"
                  >
                    {activeSessions.map((session) => (
                      <li
                        className="flex items-center justify-between gap-3 py-2"
                        key={session.sessionId}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-foreground">
                            {session.label}
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {session.scopes.map((scope) => (
                              <Badge
                                casing="normal"
                                key={scope}
                                shape="pill"
                                size="sm"
                                variant="secondary"
                              >
                                {scope}
                              </Badge>
                            ))}
                          </div>
                        </div>
                        <Button
                          disabled={revokingId === session.sessionId}
                          onClick={() => void handleRevoke(session.sessionId)}
                          size={ButtonSize.SM}
                          variant={ButtonVariant.GHOST}
                          withWrapper={false}
                        >
                          <Trash2
                            aria-hidden="true"
                            className="mr-1 size-3.5"
                          />
                          {translate('revoke')}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
