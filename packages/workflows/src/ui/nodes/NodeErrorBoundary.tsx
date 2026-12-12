'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@genfeedai/ui/primitives/button';
import { InlineMessage } from '@genfeedai/ui/primitives/inline-message';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { Component, type ReactNode } from 'react';
import { getWorkflowLogger } from '../stores/executionLogger';

interface NodeErrorBoundaryProps {
  children: ReactNode;
  nodeId: string;
  nodeType: string;
}

interface NodeErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

/**
 * Error boundary specifically for workflow nodes.
 * Catches rendering errors and displays a fallback UI instead of crashing the entire canvas.
 */
export class NodeErrorBoundary extends Component<
  NodeErrorBoundaryProps,
  NodeErrorBoundaryState
> {
  constructor(props: NodeErrorBoundaryProps) {
    super(props);
    this.state = { error: null, hasError: false };
  }

  static getDerivedStateFromError(error: Error): NodeErrorBoundaryState {
    return { error, hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    getWorkflowLogger().error(
      `Node ${this.props.nodeId} (${this.props.nodeType}) crashed:`,
      { error, errorInfo },
    );
  }

  handleRetry = (): void => {
    this.setState({ error: null, hasError: false });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center gap-3 p-4 text-center min-h-[100px]">
          <TriangleAlert className="size-8 text-destructive" />
          <div className="space-y-1">
            <InlineMessage className="font-medium" tone="error">
              Node Error
            </InlineMessage>
            <p className="text-xs text-muted-foreground max-w-[200px] truncate">
              {this.state.error?.message ?? 'An unexpected error occurred'}
            </p>
          </div>
          <Button
            withWrapper={false}
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            onClick={this.handleRetry}
          >
            <RefreshCw className="size-3.5" />
            Retry
          </Button>
        </div>
      );
    }

    return this.props.children;
  }
}
