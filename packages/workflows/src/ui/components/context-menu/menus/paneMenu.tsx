import {
  getNodesByCategory,
  type NodeCategory,
} from '@genfeedai/contracts/types';
import type { NodeTypes } from '@xyflow/react';
import {
  ArrowLeftFromLine,
  ArrowRightToLine,
  AudioLines,
  Brain,
  Captions,
  CircleCheckBig,
  Clipboard,
  Crop,
  FilePlay,
  FileText,
  Film,
  GitBranch,
  Grid3X3,
  Image,
  Layers,
  LayoutGrid,
  type LucideIcon,
  Maximize,
  Maximize2,
  MessageSquare,
  Mic,
  Monitor,
  Navigation,
  Pencil,
  Scissors,
  Sparkles,
  Video,
  Volume2,
  WandSparkles,
} from 'lucide-react';
import { canAddNodeType } from '../../../hooks/useAddCatalogNode';
import {
  type ContextMenuItemConfig,
  createSeparator,
} from '../context-menu-config';

// Icon mapping from node definition icon strings to Lucide components
const NODE_ICONS: Record<string, LucideIcon> = {
  ArrowLeftFromLine,
  ArrowRightToLine,
  AudioLines,
  Brain,
  CircleCheckBig,
  Crop,
  FileText,
  FilePlay,
  Film,
  GitBranch,
  Grid3X3,
  Image,
  Layers,
  Maximize,
  Maximize2,
  MessageSquare,
  Mic,
  Navigation,
  Pencil,
  Scissors,
  Sparkles,
  Captions,
  Video,
  Volume2,
  WandSparkles,
};

const CATEGORY_LABELS: Record<NodeCategory, string> = {
  ai: 'AI Generation',
  composition: 'Composition',
  input: 'Input',
  output: 'Output',
  processing: 'Processing',
};

const CATEGORY_ICONS: Record<NodeCategory, LucideIcon> = {
  ai: Sparkles,
  composition: GitBranch,
  input: Image,
  output: Monitor,
  processing: WandSparkles,
};

interface PaneMenuOptions {
  /** The node components the canvas can draw; other nodes are left out. */
  nodeTypes: NodeTypes;
  screenX: number;
  screenY: number;
  hasClipboard: boolean;
  onAddNode: (type: string, screenX: number, screenY: number) => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onFitView: () => void;
  onAutoLayout: () => void;
}

export function getPaneMenuItems({
  nodeTypes,
  screenX,
  screenY,
  hasClipboard,
  onAddNode,
  onPaste,
  onSelectAll,
  onFitView,
  onAutoLayout,
}: PaneMenuOptions): ContextMenuItemConfig[] {
  const nodesByCategory = getNodesByCategory();
  const categories = (
    ['input', 'ai', 'processing', 'output', 'composition'] as NodeCategory[]
  )
    .map((category) => ({
      category,
      nodes: nodesByCategory[category].filter((node) =>
        canAddNodeType(nodeTypes, node.type),
      ),
    }))
    .filter(({ nodes }) => nodes.length > 0);

  const addNodeItems: ContextMenuItemConfig[] = categories.map((entry) => {
    const { category, nodes } = entry;
    const CategoryIcon = CATEGORY_ICONS[category];

    return {
      icon: <CategoryIcon className="size-4" />,
      id: `add-${category}`,
      label: CATEGORY_LABELS[category],
      submenu: nodes.map((node) => {
        const NodeIcon = NODE_ICONS[node.icon] ?? Sparkles;
        return {
          icon: <NodeIcon className="size-4" />,
          id: `add-${node.type}`,
          label: node.label,
          onClick: () => onAddNode(node.type, screenX, screenY),
        };
      }),
    };
  });

  return [
    ...addNodeItems,
    createSeparator('separator-1'),
    {
      disabled: !hasClipboard,
      icon: <Clipboard className="size-4" />,
      id: 'paste',
      label: 'Paste',
      onClick: onPaste,
      shortcut: '⌘V',
    },
    createSeparator('separator-2'),
    {
      id: 'select-all',
      label: 'Select All',
      onClick: onSelectAll,
      shortcut: '⌘A',
    },
    {
      icon: <Maximize className="size-4" />,
      id: 'fit-view',
      label: 'Fit View',
      onClick: onFitView,
      shortcut: 'F',
    },
    {
      icon: <LayoutGrid className="size-4" />,
      id: 'auto-layout',
      label: 'Auto-layout Nodes',
      onClick: onAutoLayout,
      shortcut: 'L',
    },
  ];
}
