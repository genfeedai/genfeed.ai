'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardVariant,
  ModalEnum,
} from '@genfeedai/contracts';
import type { IErrorDebugInfo } from '@genfeedai/contracts/interfaces/modals/error-debug.interface';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import { ClipboardService } from '@genfeedai/services/core/clipboard.service';
import {
  clearErrorDebugInfo,
  getErrorDebugInfo,
  subscribe,
} from '@genfeedai/services/core/error-debug-store';
import { Pre } from '@genfeedai/ui';
import { CopyButton } from '@ui/buttons/CopyButton';
import Card from '@ui/card/Card';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import {
  formatErrorDebugContext,
  formatErrorDebugForAgent,
  formatErrorDebugRequest,
  formatErrorDebugResponse,
  resolveErrorDebugSummary,
} from '@ui/modals/system/error-debug/error-debug-copy.util';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import { DialogWindowBridge } from '@ui/primitives/dialog';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { Check, Copy } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useState } from 'react';

interface ErrorSectionProps {
  children?: ReactNode;
  title: string;
  /** Present on collapsible sections: whether the body is open. */
  isExpanded?: boolean;
  onExpandedChange?: (isExpanded: boolean) => void;
  /** Section copy payload, copied by the Copy control in the header. */
  copyText: string;
  copyLabel: string;
}

function handleCancel(): void {
  closeModal(ModalEnum.ERROR_DEBUG);
}

function ErrorSection({
  children,
  title,
  isExpanded,
  onExpandedChange,
  copyText,
  copyLabel,
}: ErrorSectionProps) {
  const copyControl = copyText ? (
    <CopyButton value={copyText} label={copyLabel} />
  ) : null;

  if (!onExpandedChange) {
    return (
      <Card variant={CardVariant.BORDERED} gap={CardGap.NONE}>
        <div className="flex items-center gap-2">
          <h3 className="min-w-0 flex-1 text-sm font-medium">{title}</h3>
          {copyControl}
        </div>
        {children}
      </Card>
    );
  }

  return (
    <Card variant={CardVariant.BORDERED} gap={CardGap.NONE}>
      <Collapsible open={isExpanded} onOpenChange={onExpandedChange}>
        <div className="flex items-center gap-2">
          <h3 className="min-w-0 flex-1">
            <CollapsibleTrigger className="gap-2 py-1 hover:no-underline">
              {title}
            </CollapsibleTrigger>
          </h3>
          {copyControl}
        </div>
        <CollapsibleContent>{children}</CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

export default function ModalErrorDebug() {
  const clipboardService = ClipboardService.getInstance();

  const [errorInfo, setErrorInfo] = useState<IErrorDebugInfo | null>(null);
  const [isResponseExpanded, setIsResponseExpanded] = useState(true);
  const [isStackExpanded, setIsStackExpanded] = useState(false);
  const [isContextExpanded, setIsContextExpanded] = useState(false);
  const [didCopyAgent, setDidCopyAgent] = useState(false);
  const { refresh } = useRouter();

  // use-effect-audit: ignore subscribes to the error debug store
  useEffect(() => {
    const existing = getErrorDebugInfo();
    if (existing) {
      setErrorInfo(existing);
    }
    return subscribe((info) => setErrorInfo(info));
  }, []);

  const handleModalClosed = () => {
    setErrorInfo(null);
    clearErrorDebugInfo();
    setIsResponseExpanded(true);
    setIsStackExpanded(false);
    setIsContextExpanded(false);
    setDidCopyAgent(false);
  };

  const handleCopyForAgent = useCallback(async () => {
    if (!errorInfo) {
      return;
    }
    await clipboardService.copyToClipboard(formatErrorDebugForAgent(errorInfo));
    setDidCopyAgent(true);
    window.setTimeout(() => setDidCopyAgent(false), 2000);
  }, [clipboardService, errorInfo]);

  const requestCopy = errorInfo ? formatErrorDebugRequest(errorInfo) : '';
  const responseCopy = errorInfo ? formatErrorDebugResponse(errorInfo) : '';
  const contextCopy = errorInfo ? formatErrorDebugContext(errorInfo) : '';

  const summary = errorInfo ? resolveErrorDebugSummary(errorInfo) : null;

  return (
    <DialogWindowBridge>
      <Modal
        id={ModalEnum.ERROR_DEBUG}
        title="Request failed"
        error={summary}
        onClose={handleModalClosed}
      >
        {errorInfo && (
          <>
            <div className="space-y-3 text-foreground">
              <ErrorSection
                title="Request"
                copyText={requestCopy}
                copyLabel="Copy request"
              >
                <DefinitionList variant="properties" className="mt-3">
                  {errorInfo.url && (
                    <DefinitionRow>
                      <DefinitionTerm>URL</DefinitionTerm>
                      <SimpleTooltip label={errorInfo.url}>
                        <DefinitionDetail className="truncate font-mono">
                          {errorInfo.url}
                        </DefinitionDetail>
                      </SimpleTooltip>
                    </DefinitionRow>
                  )}

                  {errorInfo.method && (
                    <DefinitionRow>
                      <DefinitionTerm>Method</DefinitionTerm>
                      <DefinitionDetail className="font-mono uppercase">
                        {errorInfo.method}
                      </DefinitionDetail>
                    </DefinitionRow>
                  )}

                  {errorInfo.status && (
                    <DefinitionRow>
                      <DefinitionTerm>Status</DefinitionTerm>
                      <DefinitionDetail className="font-mono">
                        {errorInfo.status} {errorInfo.statusText || ''}
                      </DefinitionDetail>
                    </DefinitionRow>
                  )}

                  {errorInfo.errorCode && (
                    <DefinitionRow>
                      <DefinitionTerm>Code</DefinitionTerm>
                      <DefinitionDetail className="font-mono">
                        {errorInfo.errorCode}
                      </DefinitionDetail>
                    </DefinitionRow>
                  )}

                  <DefinitionRow>
                    <DefinitionTerm>Time</DefinitionTerm>
                    <DefinitionDetail className="font-mono">
                      {errorInfo.timestamp}
                    </DefinitionDetail>
                  </DefinitionRow>
                </DefinitionList>
              </ErrorSection>

              {responseCopy ? (
                <ErrorSection
                  title="Response"
                  isExpanded={isResponseExpanded}
                  onExpandedChange={setIsResponseExpanded}
                  copyText={responseCopy}
                  copyLabel="Copy response"
                >
                  <Pre variant="debug" size="xs" className="mt-2">
                    {responseCopy}
                  </Pre>
                </ErrorSection>
              ) : null}

              {errorInfo.stack ? (
                <ErrorSection
                  title="Stack"
                  isExpanded={isStackExpanded}
                  onExpandedChange={setIsStackExpanded}
                  copyText={errorInfo.stack}
                  copyLabel="Copy stack"
                >
                  <Pre variant="debug" size="xs" className="mt-2">
                    {errorInfo.stack}
                  </Pre>
                </ErrorSection>
              ) : null}

              {contextCopy ? (
                <ErrorSection
                  title="Context"
                  isExpanded={isContextExpanded}
                  onExpandedChange={setIsContextExpanded}
                  copyText={contextCopy}
                  copyLabel="Copy context"
                >
                  <Pre variant="debug" size="xs" className="mt-2">
                    {contextCopy}
                  </Pre>
                </ErrorSection>
              ) : null}
            </div>

            <ModalActions>
              <Button
                label="Reload"
                variant={ButtonVariant.GHOST}
                size={ButtonSize.LG}
                className="md:h-9 md:px-4 md:py-2"
                onClick={() => {
                  handleCancel();
                  refresh();
                }}
              />

              {errorInfo.errorCode === 'ERROR_BOUNDARY' && errorInfo.onRetry ? (
                <Button
                  label="Try Again"
                  variant={ButtonVariant.SECONDARY}
                  size={ButtonSize.LG}
                  className="md:h-9 md:px-4 md:py-2"
                  onClick={() => {
                    errorInfo.onRetry?.();
                    handleCancel();
                  }}
                />
              ) : null}

              <Button
                label={didCopyAgent ? 'Copied for agent' : 'Copy for agent'}
                variant={ButtonVariant.DEFAULT}
                size={ButtonSize.LG}
                className="md:h-9 md:gap-2 md:px-4 md:py-2"
                icon={
                  didCopyAgent ? (
                    <Check className="size-4" />
                  ) : (
                    <Copy className="size-4" />
                  )
                }
                onClick={() => {
                  void handleCopyForAgent();
                }}
              />
            </ModalActions>
          </>
        )}
      </Modal>
    </DialogWindowBridge>
  );
}
