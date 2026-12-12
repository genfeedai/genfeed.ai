'use client';

import type { TerminalDemoProps } from '@props/website/terminal-demo.props';
import { StatusDot } from '@ui/primitives/status-dot';
import { WindowFrame } from '@ui/primitives/window-frame';
import { useEffect, useState } from 'react';

export default function TerminalDemo({
  lines,
}: TerminalDemoProps): React.ReactElement {
  const [currentLine, setCurrentLine] = useState(0);
  const isTyping = currentLine < lines.length;

  // use-effect-audit: ignore typing animation timer outside React
  useEffect(() => {
    if (!isTyping) {
      return;
    }

    const delay = currentLine === 0 ? 800 : currentLine <= 1 ? 600 : 300;
    const timer = setTimeout(() => setCurrentLine((prev) => prev + 1), delay);

    return () => clearTimeout(timer);
  }, [currentLine, isTyping]);

  return (
    <WindowFrame label="terminal">
      <div className="p-6 font-mono text-sm space-y-1.5 min-h-card">
        {lines.slice(0, currentLine).map((line) => (
          <div key={line.command} className="flex flex-wrap gap-2">
            {line.prompt && (
              <span className="text-muted-foreground">{line.prompt}</span>
            )}
            {line.prompt && <span className="text-muted-foreground">$</span>}
            {/* ui-guard-allow:inline-message-hand-built -- terminal output syntax colouring, not a message */}
            <span
              className={
                line.command.startsWith('#')
                  ? 'text-success/60'
                  : line.command.startsWith('✓')
                    ? 'text-success/40'
                    : line.command.startsWith('...')
                      ? 'text-muted-foreground'
                      : 'text-foreground'
              }
            >
              {line.command}
            </span>
          </div>
        ))}
        {isTyping && (
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground">
              {lines[currentLine]?.prompt || ''}
            </span>
            {lines[currentLine]?.prompt && (
              <span className="text-muted-foreground">$</span>
            )}
            <StatusDot isPulsing shape="caret" tone="muted" />
          </div>
        )}
      </div>
    </WindowFrame>
  );
}
