import { ErrorFallback } from '@ui/error/ErrorFallback';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logger } from '~utils/logger.util';

interface SurfaceErrorBoundaryProps {
  children: ReactNode;
  surface: 'popup' | 'side panel';
}

interface SurfaceErrorBoundaryState {
  error: Error | null;
}

/**
 * Keeps a crashed popup or side panel readable instead of blank. The shared
 * `ErrorBoundary` reports through the app's services, which load a Node logger
 * that cannot be bundled into the extension.
 */
export class SurfaceErrorBoundary extends Component<
  SurfaceErrorBoundaryProps,
  SurfaceErrorBoundaryState
> {
  state: SurfaceErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): SurfaceErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    logger.error(`The ${this.props.surface} crashed`, error, {
      componentStack: errorInfo.componentStack,
    });
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="min-w-80 bg-background text-foreground">
        <ErrorFallback
          error={this.state.error}
          resetErrorBoundary={this.handleRetry}
          title="Genfeed ran into a problem"
          description="Try again. If it keeps happening, reload the Genfeed extension on your browser's extensions page."
        />
      </div>
    );
  }
}
