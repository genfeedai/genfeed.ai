'use client';

import { CardEmptySize, ComponentSize } from '@genfeedai/contracts';
import type { WorkflowNode } from '@genfeedai/contracts/types';
import { NODE_DEFINITIONS } from '@genfeedai/contracts/types';
import { Kbd } from '@genfeedai/ui';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@genfeedai/ui/primitives/dialog';
import { EmptyState } from '@genfeedai/ui/primitives/empty-state';
import FormSearchbar from '@genfeedai/ui/primitives/searchbar';
import { SuggestionItem } from '@genfeedai/ui/primitives/suggestion-list';
import CardIcon from '@ui/card/icon/CardIcon';
import { MetaLine } from '@ui/typography/meta-line';
import { useReactFlow } from '@xyflow/react';
import { Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FIT_PADDING } from '../lib/fitPadding';
import { useUIStore } from '../stores/uiStore';
import { useWorkflowStore } from '../stores/workflow';

export function NodeSearch() {
  const { activeModal, closeModal } = useUIStore();
  const { nodes, setSelectedNodeIds } = useWorkflowStore();
  const reactFlow = useReactFlow();
  const [search, setSearch] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isOpen = activeModal === 'nodeSearch';

  // Filter nodes by search query (fuzzy match on label, type, and comment)
  const filteredNodes = useMemo(() => {
    if (!search.trim()) return nodes;

    const query = search.toLowerCase();
    return nodes.filter((node) => {
      const label = (node.data.label || '').toLowerCase();
      const type = (node.type || '').toLowerCase();
      const comment = (
        (node.data as { comment?: string }).comment || ''
      ).toLowerCase();
      const nodeDefLabel =
        NODE_DEFINITIONS[
          node.type as keyof typeof NODE_DEFINITIONS
        ]?.label?.toLowerCase() || '';

      return (
        label.includes(query) ||
        type.includes(query) ||
        comment.includes(query) ||
        nodeDefLabel.includes(query)
      );
    });
  }, [nodes, search]);

  // Scroll selected item into view
  // use-effect-audit: ignore drives a DOM element or browser API
  useEffect(() => {
    if (listRef.current) {
      const selectedItem = listRef.current.children[selectedIndex] as
        | HTMLElement
        | undefined;
      selectedItem?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  const handleSelectNode = useCallback(
    (node: WorkflowNode) => {
      setSelectedNodeIds([node.id]);

      // Fit view to the selected node with animation
      void reactFlow.fitView({
        duration: 300,
        nodes: [node],
        padding: FIT_PADDING.searchResult,
      });

      // Close the search modal
      closeModal();
      setSearch('');
    },
    [setSelectedNodeIds, reactFlow, closeModal],
  );

  const handleClose = useCallback(() => {
    closeModal();
    setSearch('');
    setSelectedIndex(0);
  }, [closeModal]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) =>
          Math.min(prev + 1, filteredNodes.length - 1),
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => Math.max(prev - 1, 0));
      } else if (e.key === 'Enter' && filteredNodes[selectedIndex]) {
        e.preventDefault();
        handleSelectNode(filteredNodes[selectedIndex]);
      }
    },
    [filteredNodes, selectedIndex, handleSelectNode],
  );

  if (!isOpen) return null;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DialogContent
        className="max-w-lg"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Search className="size-4" aria-hidden="true" />
            Find Node
          </DialogTitle>
        </DialogHeader>

        <DialogBody scrollable={false}>
          <div role="listbox" tabIndex={0} onKeyDown={handleKeyDown}>
            <FormSearchbar
              ariaLabel="Search nodes"
              className="mb-3"
              inputClassName="bg-muted border-border outline-none focus-visible:outline-hidden focus-visible:border-foreground/50"
              inputRef={inputRef}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search nodes by name, type, or comment..."
              size={ComponentSize.MD}
              value={search}
            />

            <div
              role="presentation"
              ref={listRef}
              className="max-h-[300px] overflow-y-auto space-y-1"
            >
              {filteredNodes.length === 0 ? (
                <EmptyState
                  size={CardEmptySize.SM}
                  title={
                    search
                      ? `No nodes found for "${search}"`
                      : 'No nodes in workflow'
                  }
                />
              ) : (
                filteredNodes.map((node, index) => {
                  const nodeDef =
                    NODE_DEFINITIONS[
                      node.type as keyof typeof NODE_DEFINITIONS
                    ];
                  const comment = (node.data as { comment?: string }).comment;

                  return (
                    <SuggestionItem
                      key={node.id}
                      isSelected={index === selectedIndex}
                      onClick={() => handleSelectNode(node)}
                    >
                      <CardIcon
                        tone="muted"
                        size="sm"
                        icon={nodeDef?.label?.charAt(0) || '?'}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="font-medium truncate text-sm">
                          {node.data.label}
                        </div>
                        <MetaLine
                          as="div"
                          isTruncated
                          items={[
                            nodeDef?.label || node.type,
                            comment ? comment : null,
                          ]}
                        />
                      </div>
                    </SuggestionItem>
                  );
                })
              )}
            </div>

            {filteredNodes.length > 0 && (
              <div className="mt-3 pt-3 border-t border-border text-xs text-muted-foreground flex gap-4">
                <span>
                  <Kbd variant="muted">up/down</Kbd> Navigate
                </span>
                <span>
                  <Kbd variant="muted">Enter</Kbd> Select
                </span>
                <span>
                  <Kbd variant="muted">Esc</Kbd> Close
                </span>
              </div>
            )}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
