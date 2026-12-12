'use client';

import {
  AgentCliTerminalBody,
  useAgentCliTerminal,
} from '@genfeedai/agent/components/AgentCliTerminal';
import { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  DesktopEditingToolKey,
  IDesktopEditingTool,
} from '@genfeedai/contracts/desktop';
import type { EditingToolsCheckState } from '@genfeedai/props/desktop/editing-tools-check.props';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { CopyButton } from '@ui/buttons/CopyButton';
import { ListRow, ListRowFrame } from '@ui/lists/list-row/ListRow';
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
import { useMemo, useState, useSyncExternalStore } from 'react';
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
      <ul className="flex flex-col gap-2">
        {tools.map((tool) => (
          <li key={tool.key}>
            <ListRowFrame data-testid={`skill-missing-tool-${tool.key}`}>
              <ListRow
                density="compact"
                meta={
                  <>
                    <span className="w-full">
                      {tool.status === 'too-old' && tool.version
                        ? translate('terminal.tooOld', {
                            minimum: tool.minimumVersion ?? '',
                            version: tool.version,
                          })
                        : translate('terminal.notInstalled')}
                    </span>
                    <span className="flex items-center gap-1">
                      <Code>{tool.installCommand}</Code>
                      <CopyButton
                        label={translate('terminal.copyCommand', {
                          label: tool.label,
                        })}
                        value={tool.installCommand}
                      />
                    </span>
                  </>
                }
                title={tool.label}
              />
            </ListRowFrame>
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
 * One look at the programs on this computer, started by the first subscriber
 * rather than by an effect. A failed look is `null`, which never blocks: the
 * check reports what it found and does not guess.
 */
function createEditingToolsCheck() {
  let state: EditingToolsCheckState = {
    isChecking: false,
    readiness: undefined,
  };
  let hasStarted = false;
  let isDisposed = false;
  const listeners = new Set<() => void>();
  const publish = (next: EditingToolsCheckState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const look = async (forceRefresh: boolean): Promise<void> => {
    const bridge = getDesktopBridge();
    if (!bridge) {
      publish({ isChecking: false, readiness: null });
      return;
    }

    publish({ ...state, isChecking: true });
    const readiness = await bridge.app
      .detectEditingTools(forceRefresh)
      .catch(() => null);
    if (!isDisposed) publish({ isChecking: false, readiness });
  };

  return {
    // Looking again after an install must not reuse Desktop's earlier answer.
    checkAgain: () => look(true),
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      isDisposed = false;
      if (!hasStarted) {
        hasStarted = true;
        void look(false);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) isDisposed = true;
      };
    },
  };
}

/** Holds the session back until the first look at this computer ends. */
function CheckedSkillTerminal({
  required,
  skill,
}: SkillTerminalProps & { required: DesktopEditingToolKey[] }) {
  const [check] = useState(createEditingToolsCheck);
  const { isChecking, readiness } = useSyncExternalStore(
    check.subscribe,
    check.getSnapshot,
    check.getSnapshot,
  );

  if (readiness === undefined) return null;

  const blocking = readiness
    ? findBlockingEditingTools(required, readiness)
    : [];
  if (blocking.length > 0) {
    return (
      <MissingEditingTools
        isChecking={isChecking}
        onCheckAgain={() => void check.checkAgain()}
        tools={blocking}
      />
    );
  }
  return <SkillTerminal skill={skill} />;
}

/**
 * Looks for the programs the skill names before the session opens. A skill that
 * names none opens at once, without looking.
 */
function SkillTerminalGate({ skill }: SkillTerminalProps) {
  const required = useMemo(() => findRequiredEditingTools(skill), [skill]);

  if (required.length === 0) {
    return <SkillTerminal skill={skill} />;
  }
  return <CheckedSkillTerminal required={required} skill={skill} />;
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
      <DialogContent data-testid="skill-terminal-dialog" size="xl">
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
