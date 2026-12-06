'use client';

import {
  AgentCliTerminalBody,
  useAgentCliTerminal,
} from '@genfeedai/agent/components/AgentCliTerminal';
import { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { IDesktopEditingTool } from '@genfeedai/contracts/desktop';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { CopyButton } from '@ui/buttons/CopyButton';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Code } from '@ui/primitives/code';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  SkillTerminalDialogProps,
  SkillTerminalProps,
} from '@/features/settings/props/skills.props';
import { getDesktopBridge } from '@/lib/desktop/runtime';
import { buildDesktopSkillPrompt } from '@/lib/skills/build-desktop-skill-prompt';
import {
  findBlockingEditingTools,
  findRequiredEditingTools,
} from '@/lib/skills/required-editing-tools';

/**
 * A Claude Code session on this computer, opened on the skill. Mounted only
 * while the dialog is open: closing it unmounts the terminal, which ends the
 * session. Genfeed Desktop asks the member to allow the first terminal of a
 * launch, and Claude Code asks before it runs a command or writes a file.
 */
function SkillTerminal({ skill }: SkillTerminalProps) {
  const { getToken } = useAuthIdentity();
  const apiService = useMemo(
    () =>
      new AgentApiService({
        baseUrl: process.env.NEXT_PUBLIC_API_ENDPOINT ?? '',
        getToken: async (options) => resolveAuthToken(getToken, options),
      }),
    [getToken],
  );
  const terminal = useAgentCliTerminal(apiService, true, {
    kind: 'claude',
    prompt: buildDesktopSkillPrompt(skill),
  });

  return (
    <div className="h-[60vh] min-h-[24rem] overflow-hidden rounded-md">
      <AgentCliTerminalBody
        containerRef={terminal.containerRef}
        isSearchOpen={terminal.isSearchOpen}
        onCloseSearch={terminal.toggleSearch}
        onSearchQueryChange={terminal.setSearchQuery}
        searchQuery={terminal.searchQuery}
      />
    </div>
  );
}

/**
 * The programs the skill names that this computer lacks. Nothing has started
 * when this shows: the session opens once they are installed and the check
 * finds them.
 */
function MissingEditingTools({
  isChecking,
  onCheckAgain,
  tools,
}: {
  isChecking: boolean;
  onCheckAgain: () => void;
  tools: IDesktopEditingTool[];
}) {
  const translate = useTranslations('common.settings.skills');

  return (
    <div className="space-y-3" data-testid="skill-missing-tools">
      <Alert variant="warning">
        <AlertTitle>
          {translate('terminal.missingTitle', { count: tools.length })}
        </AlertTitle>
        <AlertDescription>
          {translate('terminal.missingBody', { count: tools.length })}
        </AlertDescription>
      </Alert>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {tools.map((tool) => (
          <li
            className="space-y-1 px-3 py-2.5"
            data-testid={`skill-missing-tool-${tool.key}`}
            key={tool.key}
          >
            <p className="text-sm font-medium text-foreground">
              {tool.label}
              <span className="ml-2 font-normal text-muted-foreground">
                {tool.status === 'too-old' && tool.version
                  ? translate('terminal.tooOld', {
                      minimum: tool.minimumVersion ?? '',
                      version: tool.version,
                    })
                  : translate('terminal.notInstalled')}
              </span>
            </p>
            <span className="flex items-center gap-1">
              <Code>{tool.installCommand}</Code>
              <CopyButton
                label={translate('terminal.copyCommand', { label: tool.label })}
                value={tool.installCommand}
              />
            </span>
          </li>
        ))}
      </ul>
      <Button
        isLoading={isChecking}
        label={translate('terminal.checkAgain')}
        onClick={onCheckAgain}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
        withWrapper={false}
      />
    </div>
  );
}

/**
 * Looks for the programs the skill names before the session opens. A skill that
 * names none opens at once. A failed look never blocks: the check reports what
 * it found and does not guess.
 */
function SkillTerminalGate({ skill }: SkillTerminalProps) {
  const required = useMemo(() => findRequiredEditingTools(skill), [skill]);
  const [blocking, setBlocking] = useState<IDesktopEditingTool[] | null>(
    required.length === 0 ? [] : null,
  );
  const [isChecking, setIsChecking] = useState(false);

  const check = useCallback(
    async (forceRefresh: boolean, signal?: AbortSignal) => {
      const bridge = getDesktopBridge();
      if (!bridge) {
        setBlocking([]);
        return;
      }
      setIsChecking(true);
      try {
        const readiness = await bridge.app.detectEditingTools(forceRefresh);
        if (!signal?.aborted) {
          setBlocking(findBlockingEditingTools(required, readiness));
        }
      } catch {
        if (!signal?.aborted) setBlocking([]);
      } finally {
        if (!signal?.aborted) setIsChecking(false);
      }
    },
    [required],
  );

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (required.length === 0) return;
    const controller = new AbortController();
    void check(false, controller.signal);
    return () => controller.abort();
  }, [check, required.length]);

  if (blocking === null) return null;
  if (blocking.length > 0) {
    return (
      <MissingEditingTools
        isChecking={isChecking}
        onCheckAgain={() => void check(true)}
        tools={blocking}
      />
    );
  }
  return <SkillTerminal skill={skill} />;
}

export default function SkillTerminalDialog({
  onClose,
  skill,
}: SkillTerminalDialogProps) {
  const translate = useTranslations('common.settings.skills');

  return (
    <Dialog
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      open={skill !== null}
    >
      <DialogContent className="max-w-4xl" data-testid="skill-terminal-dialog">
        <DialogHeader>
          <DialogTitle>
            {translate('terminal.title', { name: skill?.name ?? '' })}
          </DialogTitle>
          <DialogDescription>
            {translate('terminal.description')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {skill ? <SkillTerminalGate key={skill.id} skill={skill} /> : null}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
