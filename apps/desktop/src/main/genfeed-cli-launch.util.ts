const GENFEED_CLI_COMMAND = 'gf';
const GENFEED_CLI_PACKAGE = '@genfeedai/cli';
/**
 * Where Desktop puts the CLI when the member says yes. A folder of their own,
 * so the install needs no administrator rights, and one Desktop adds to the
 * PATH of its own Genfeed CLI sessions and checks when it looks for `gf`.
 */
export const GENFEED_CLI_PREFIX_DISPLAY = '~/.genfeedai/cli';
export const GENFEED_CLI_INSTALL_COMMAND = `npm install -g --prefix ${GENFEED_CLI_PREFIX_DISPLAY} ${GENFEED_CLI_PACKAGE}`;

export interface IGenfeedCliLaunch {
  args: string[];
  command: string;
}

// Runs inside the PTY, before the CLI starts. `sh` is the one interpreter every
// macOS and Linux machine has; the shell the user picked is only used to hand
// back a prompt, because it already carries their PATH. Nothing is installed
// unless the member types y at the question.
const POSIX_SCRIPT = [
  'GENFEED_CLI_PREFIX="$HOME/.genfeedai/cli"',
  'PATH="$GENFEED_CLI_PREFIX/bin:$PATH"',
  'export PATH',
  `if ! command -v ${GENFEED_CLI_COMMAND} >/dev/null 2>&1; then`,
  `  printf '%s\\n' 'The Genfeed CLI (${GENFEED_CLI_COMMAND}) is not installed on this computer.' ''`,
  '  if command -v npm >/dev/null 2>&1; then',
  `    printf '%s\\n' 'Genfeed can install it into ${GENFEED_CLI_PREFIX_DISPLAY} with:' '' '  ${GENFEED_CLI_INSTALL_COMMAND}' ''`,
  "    printf '%s' 'Install it now? [y/N] '",
  '    read -r GENFEED_CLI_ANSWER || GENFEED_CLI_ANSWER=n',
  '    case "$GENFEED_CLI_ANSWER" in',
  `      [yY]|[yY][eE][sS]) npm install -g --prefix "$GENFEED_CLI_PREFIX" ${GENFEED_CLI_PACKAGE} ;;`,
  '    esac',
  '  else',
  "    printf '%s\\n' 'Installing it needs Node.js and npm, and neither is on this computer.' ''",
  '  fi',
  'fi',
  `if ! command -v ${GENFEED_CLI_COMMAND} >/dev/null 2>&1; then`,
  `  printf '%s\\n' '' 'Install it with:' '' '  ${GENFEED_CLI_INSTALL_COMMAND}' '' 'Then open a new Genfeed CLI session.' ''`,
  // The sign-in the Desktop passes to `gf` must not reach a plain shell.
  '  exec env -u GENFEED_API_KEY -u GENFEED_API_URL "${SHELL:-/bin/sh}" -l',
  'fi',
  `if ${GENFEED_CLI_COMMAND} auth status 2>/dev/null | grep -q '^Logged in: yes'; then`,
  "  printf '%s\\n' 'Genfeed CLI: signed in.'",
  'else',
  `  printf '%s\\n' 'Genfeed CLI: not signed in. Run: ${GENFEED_CLI_COMMAND} auth login'`,
  'fi',
  `exec ${GENFEED_CLI_COMMAND}`,
].join('\n');

const POWERSHELL_SCRIPT = [
  "$genfeedCliPrefix = Join-Path $env:USERPROFILE '.genfeedai\\cli'",
  '$env:Path = "$genfeedCliPrefix;$env:Path"',
  `if (-not (Get-Command ${GENFEED_CLI_COMMAND} -ErrorAction SilentlyContinue)) {`,
  `  Write-Host 'The Genfeed CLI (${GENFEED_CLI_COMMAND}) is not installed on this computer.'`,
  "  Write-Host ''",
  '  if (Get-Command npm -ErrorAction SilentlyContinue) {',
  `    Write-Host 'Genfeed can install it into ${GENFEED_CLI_PREFIX_DISPLAY} with:'`,
  "    Write-Host ''",
  `    Write-Host '  ${GENFEED_CLI_INSTALL_COMMAND}'`,
  "    Write-Host ''",
  "    $genfeedCliAnswer = Read-Host 'Install it now? [y/N]'",
  "    if ($genfeedCliAnswer -match '^(y|yes)$') {",
  `      npm install -g --prefix $genfeedCliPrefix ${GENFEED_CLI_PACKAGE}`,
  '    }',
  '  } else {',
  "    Write-Host 'Installing it needs Node.js and npm, and neither is on this computer.'",
  '  }',
  '}',
  `if (-not (Get-Command ${GENFEED_CLI_COMMAND} -ErrorAction SilentlyContinue)) {`,
  "  Write-Host ''",
  "  Write-Host 'Install it with:'",
  "  Write-Host ''",
  `  Write-Host '  ${GENFEED_CLI_INSTALL_COMMAND}'`,
  "  Write-Host ''",
  "  Write-Host 'Then open a new Genfeed CLI session.'",
  '  Remove-Item Env:GENFEED_API_KEY, Env:GENFEED_API_URL -ErrorAction SilentlyContinue',
  '} else {',
  `  if ((& ${GENFEED_CLI_COMMAND} auth status 2>$null) -match '^Logged in: yes') {`,
  "    Write-Host 'Genfeed CLI: signed in.'",
  '  } else {',
  `    Write-Host 'Genfeed CLI: not signed in. Run: ${GENFEED_CLI_COMMAND} auth login'`,
  '  }',
  `  ${GENFEED_CLI_COMMAND}`,
  '}',
].join('\n');

/**
 * The Genfeed CLI session does not spawn `gf` directly. A missing binary would
 * end the PTY at once with a bare "command not found" error, so a wrapper
 * checks for it first: it prints the install command and leaves a shell open
 * when `gf` is missing (and offers to install it into a folder of the
 * member's own when npm is there, only on a yes), and otherwise reports the
 * sign-in state before it starts the CLI.
 */
export function resolveGenfeedCliLaunch(
  platform: NodeJS.Platform,
): IGenfeedCliLaunch {
  if (platform === 'win32') {
    return {
      args: ['-NoLogo', '-NoExit', '-Command', POWERSHELL_SCRIPT],
      command: 'powershell.exe',
    };
  }

  return { args: ['-c', POSIX_SCRIPT], command: '/bin/sh' };
}
