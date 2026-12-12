'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { ClipboardService } from '@genfeedai/services/core/clipboard.service';
import { Pre } from '@genfeedai/ui';
import { Badge } from '@genfeedai/ui/primitives/badge';
import { Button } from '@genfeedai/ui/primitives/button';
import { EmptyState } from '@genfeedai/ui/primitives/empty-state';
import { MetaLine } from '@ui/typography/meta-line';
import { Bug, ChevronDown, ChevronRight, Copy, Trash2, X } from 'lucide-react';
import { memo, useCallback, useState } from 'react';
import { useExecutionStore } from '../stores/execution';
import type { DebugPayload } from '../stores/execution/types';
import { useUIStore } from '../stores/uiStore';
import { PanelContainer } from './PanelContainer';

interface PayloadCardProps {
  payload: DebugPayload;
}

function PayloadCard({ payload }: PayloadCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      const didCopy = await ClipboardService.getInstance().copyToClipboard(
        JSON.stringify(payload.input, null, 2),
        { isSilent: true },
      );
      setCopied(didCopy);
      if (didCopy) {
        setTimeout(() => setCopied(false), 2000);
      }
    },
    [payload.input],
  );

  return (
    <div className="border border-border overflow-hidden">
      <Button
        withWrapper={false}
        variant={ButtonVariant.GHOST}
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex items-center gap-2 p-3 text-left hover:bg-muted/50 h-auto"
      >
        {isExpanded ? (
          <ChevronDown className="size-4 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="size-4 text-muted-foreground shrink-0" />
        )}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-foreground truncate">
              {payload.nodeName || payload.nodeId}
            </span>
            <Badge casing="normal" variant="secondary">
              {payload.nodeType}
            </Badge>
          </div>
          <MetaLine
            as="div"
            className="mt-0.5"
            size="2xs"
            items={[payload.model, formatShortDate(payload.timestamp)]}
          />
        </div>
      </Button>

      {isExpanded && (
        <div className="border-t border-border p-3 bg-muted/20">
          <div className="flex items-center justify-between mb-2">
            <span className="text-2xs font-medium text-muted-foreground uppercase">
              Payload
            </span>
            <Button
              withWrapper={false}
              variant={ButtonVariant.LINK}
              size={ButtonSize.INLINE}
              onClick={handleCopy}
            >
              <Copy className="size-3.5" />
              {copied ? 'Copied!' : 'Copy'}
            </Button>
          </div>
          <Pre variant="debug" size="xs" className="text-2xs">
            {JSON.stringify(payload.input, null, 2)}
          </Pre>
        </div>
      )}
    </div>
  );
}

function DebugPanelComponent() {
  const debugPayloads = useExecutionStore((s) => s.debugPayloads);
  const clearDebugPayloads = useExecutionStore((s) => s.clearDebugPayloads);
  const setShowDebugPanel = useUIStore((s) => s.setShowDebugPanel);

  const handleClose = useCallback(() => {
    setShowDebugPanel(false);
  }, [setShowDebugPanel]);

  return (
    <PanelContainer className="w-80 h-full border-l border-border bg-background flex flex-col">
      <div className="flex items-center justify-between p-3 border-b border-border">
        <div className="flex items-center gap-2">
          <Bug className="size-4 text-muted-foreground" />
          <span className="font-medium text-sm">Debug Console</span>
          {debugPayloads.length > 0 && (
            <Badge
              shape="pill"
              value={debugPayloads.length}
              variant="secondary"
            />
          )}
        </div>
        <div className="flex items-center gap-1">
          {debugPayloads.length > 0 && (
            <Button
              withWrapper={false}
              variant={ButtonVariant.GHOST}
              size={ButtonSize.ICON}
              onClick={clearDebugPayloads}
              title="Clear all payloads"
            >
              <Trash2 className="size-4 text-muted-foreground" />
            </Button>
          )}
          <Button
            withWrapper={false}
            variant={ButtonVariant.GHOST}
            size={ButtonSize.ICON}
            onClick={handleClose}
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {debugPayloads.length === 0 ? (
          <EmptyState
            description="Run a workflow with debug mode enabled to capture API payloads."
            icon={Bug}
            title="No payloads captured"
          />
        ) : (
          debugPayloads.map((payload) => (
            <PayloadCard
              key={`${payload.nodeId}-${payload.timestamp}-${payload.nodeType}`}
              payload={payload}
            />
          ))
        )}
      </div>

      {/* Footer info */}
      {debugPayloads.length > 0 && (
        <div className="p-3 border-t border-border bg-muted/20">
          <p className="text-2xs text-muted-foreground">
            {debugPayloads.length} payload
            {debugPayloads.length !== 1 ? 's' : ''} captured. Click to expand
            and view details.
          </p>
        </div>
      )}
    </PanelContainer>
  );
}

const MemoizedDebugPanel = memo(DebugPanelComponent);

export function DebugPanel() {
  return <MemoizedDebugPanel />;
}
