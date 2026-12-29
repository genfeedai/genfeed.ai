'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import ViewMenu from '@ui/navigation/view-menu/ViewMenu';
import { Button } from '@ui/primitives/button';
import { ChevronsLeft, ChevronsRight, Maximize2 } from 'lucide-react';
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useState,
} from 'react';

export interface AgentPanelShellProps {
  isOpen: boolean;
  onToggle: () => void;
  chatContent: ReactNode;
  outputsContent?: ReactNode;
  headerContent?: ReactNode;
  onExpand?: () => void;
  onTabChange?: (tab: 'chat' | 'outputs') => void;
  defaultTab?: 'chat' | 'outputs';
  title?: string;
  subtitle?: string;
}

type AgentRailTab = 'chat' | 'outputs';

function AgentPanelShell({
  isOpen,
  onToggle,
  chatContent,
  outputsContent,
  headerContent,
  onExpand,
  onTabChange,
  defaultTab = 'chat',
  title = 'Console',
}: AgentPanelShellProps): ReactElement {
  const [activeTab, setActiveTab] = useState<AgentRailTab>(defaultTab);

  const handleTabChange = useCallback(
    (tab: AgentRailTab) => {
      setActiveTab(tab);
      onTabChange?.(tab);
    },
    [onTabChange],
  );

  return (
    <div
      data-agent-console="true"
      className="gen-shell-panel gen-shell-panel--terminal flex h-full min-h-0 flex-col overflow-hidden text-foreground"
    >
      <div className="gen-shell-toolbar flex shrink-0 items-center gap-2 px-2 py-1.5">
        <div
          className={cn(
            'flex min-w-0 flex-1 items-center gap-2 transition-[width,opacity] duration-200',
            !isOpen && 'w-0 overflow-hidden opacity-0 pointer-events-none',
          )}
        >
          <span className="shrink-0 text-2xs font-semibold text-foreground">
            {title}
          </span>

          <div className="flex min-w-0 flex-1 items-center gap-2">
            {headerContent}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {isOpen && outputsContent && (
            <ViewMenu
              activeView={activeTab}
              onChange={handleTabChange}
              options={[
                { icon: null, label: 'Terminal', type: 'chat' },
                { icon: null, label: 'Outputs', type: 'outputs' },
              ]}
              trigger="label"
            />
          )}

          {isOpen && onExpand && (
            <Button
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
              onClick={onExpand}
              className="gen-shell-control flex items-center justify-center size-7 rounded-md"
              ariaLabel="Open full agent workspace"
            >
              <Maximize2 className="size-3.5" />
            </Button>
          )}

          <Button
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
            onClick={onToggle}
            className="gen-shell-control flex items-center justify-center size-7 rounded-md"
            data-active={isOpen ? 'true' : 'false'}
            aria-expanded={isOpen}
            ariaLabel={isOpen ? 'Collapse terminal' : 'Expand terminal'}
          >
            {isOpen ? (
              <ChevronsRight className="size-3.5" />
            ) : (
              <ChevronsLeft className="size-3.5" />
            )}
          </Button>
        </div>
      </div>

      <div
        data-panel-body=""
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-hidden transition-opacity duration-200',
          !isOpen && 'opacity-0 pointer-events-none',
        )}
      >
        <div
          className={cn(
            'flex-1 overflow-hidden',
            activeTab !== 'chat' && 'hidden',
          )}
        >
          {chatContent}
        </div>

        {outputsContent && (
          <div
            className={cn(
              'flex-1 overflow-hidden',
              activeTab !== 'outputs' && 'hidden',
            )}
          >
            {outputsContent}
          </div>
        )}
      </div>
    </div>
  );
}

export default AgentPanelShell;
