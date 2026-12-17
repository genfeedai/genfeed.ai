export function sanitizeChildDiagnostics(text) {
  if (typeof text !== 'string' || !text.length) return '';
  let result = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      code === 9 ||
      code === 10 ||
      code === 13 ||
      (code >= 32 && code !== 127)
    ) {
      result += text[i];
    }
  }
  return result;
}

/**
 * Waits for the one IPC result message a forked fixture child sends back,
 * tracking optional `{ type: 'phase', phase }` progress messages along the way.
 * Fails with the child's signal or exit status, last known phase, and sanitized
 * diagnostics when the child ends first.
 *
 * The failure is built from the `close` event, not `exit`: a child can exit
 * before its stderr stream has delivered everything, and `close` fires only
 * after the streams have closed (#10942, #13069).
 */
export function awaitChildResult(
  child,
  { watchdogMs, initialPhase = 'starting', getDiagnostics = null } = {},
) {
  let stderr = '';
  let phase = initialPhase;
  let settledResult = false;
  const onStderr = (chunk) => {
    stderr += chunk;
  };
  child.stderr?.on('data', onStderr);

  const formatDiagnostics = () => {
    const cleanStderr = sanitizeChildDiagnostics(stderr);
    let extra = '';
    if (typeof getDiagnostics === 'function') {
      try {
        extra = sanitizeChildDiagnostics(String(getDiagnostics() ?? ''));
      } catch {
        extra = 'diagnostics unavailable';
      }
    }
    if (cleanStderr && extra) return `${extra}; stderr: ${cleanStderr}`;
    if (cleanStderr) return cleanStderr;
    if (extra) return `${extra} (stderr empty)`;
    return '(stderr empty)';
  };

  let watchdog;
  let onMessage;
  let onError;
  let onClose;
  const settled = new Promise((resolve, reject) => {
    watchdog = setTimeout(() => {
      child.kill('SIGKILL');
      reject(
        new Error(
          `Busy-main inspector proof exceeded child watchdog (phase ${phase}): ${formatDiagnostics()}`,
        ),
      );
    }, watchdogMs);
    onMessage = (message) => {
      if (
        message !== null &&
        typeof message === 'object' &&
        message.type === 'phase' &&
        typeof message.phase === 'string'
      ) {
        phase = message.phase;
        return;
      }
      settledResult = true;
      resolve(message);
    };
    onError = reject;
    onClose = (code, signal) => {
      if (settledResult) return;
      const diagnostics = formatDiagnostics();
      if (signal) {
        reject(
          new Error(
            `Busy-main inspector child aborted (signal ${signal}, phase ${phase}): ${diagnostics}`,
          ),
        );
        return;
      }
      if (code !== 0) {
        reject(
          new Error(
            `Busy-main inspector child failed (exit ${code}, phase ${phase}): ${diagnostics}`,
          ),
        );
        return;
      }
      reject(
        new Error(
          `Busy-main inspector child exited without result (exit 0, phase ${phase}): ${diagnostics}`,
        ),
      );
    };
    child.on('message', onMessage);
    child.once('error', onError);
    child.once('close', onClose);
  });
  return settled.finally(() => {
    clearTimeout(watchdog);
    child.removeListener('message', onMessage);
    child.removeListener('error', onError);
    child.removeListener('close', onClose);
    child.stderr?.removeListener('data', onStderr);
  });
}
