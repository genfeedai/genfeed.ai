import os from 'node:os';

const TRAILING_SEPARATORS_PATTERN = /[\\/]+$/;
/** Anything invisible, or able to reorder text on screen. */
const HIDDEN_CHARACTERS_PATTERN = /[^\P{C}\n\t]/u;
/** A folder name found inside a longer path is not that folder. */
const PATH_BEFORE_PATTERN = /[\w.~/\\-]$/;
const REGEXP_SYNTAX_PATTERN = /[.*+?^${}()|[\]\\]/g;
/** Also catches a home folder cut short, and one that is not this member's. */
const HOME_FOLDER_PATTERN =
  /(?:\/(?:Users|home)\/|\b[A-Za-z]:\\{1,2}Users\\{1,2})[^/\\"'\s:;,)]+/g;

/** A folder as written in plain text and inside JSON, never a longer sibling. */
function buildFolderPattern(folder: string): RegExp {
  const spellings = [folder, JSON.stringify(folder).slice(1, -1)].map(
    (spelling) => spelling.replace(REGEXP_SYNTAX_PATTERN, '\\$&'),
  );
  return new RegExp(`(?:${spellings.join('|')})([\\\\/]+|(?![\\w.-]))`, 'g');
}

/**
 * Cleans what a tool call says about itself before it leaves the computer
 * (#14336): no keys, paths in the project folder relative to it, and `~` for a
 * home folder, whose name is often the member's.
 */
export function createToolTextCleaner({
  folders,
  homeDir = os.homedir(),
  redactSecrets,
}: {
  folders: ReadonlyArray<string | null | undefined>;
  homeDir?: string;
  redactSecrets: (value: string) => string;
}): (value: string) => string {
  const projects = folders
    .filter((folder): folder is string => (folder?.length ?? 0) > 1)
    .map((folder) =>
      buildFolderPattern(folder.replace(TRAILING_SEPARATORS_PATTERN, '')),
    );
  const home = homeDir.length > 1 ? buildFolderPattern(homeDir) : null;

  return (value) => {
    let text = redactSecrets(value);
    for (const project of projects) {
      text = text.replace(project, (_match, separator: string) =>
        separator ? '' : '.',
      );
    }
    if (home) text = text.replace(home, '~$1');
    return text.replace(HOME_FOLDER_PATTERN, '~');
  };
}

/**
 * Cleans a permission request like any other tool text, and says whether the
 * reader still sees all of what would run. A shortened folder name is fine; a
 * cut text, a removed secret, somebody else's home folder, a folder name in the
 * middle of a longer path or a hidden character is not.
 */
export function createPermissionTextCleaner({
  folder,
  homeDir = os.homedir(),
  redactSecrets,
}: {
  folder: string | null;
  homeDir?: string;
  redactSecrets: (value: string) => string;
}): (value: string, maxLength: number) => { isWhole: boolean; text: string } {
  const clean = createToolTextCleaner({
    folders: [folder],
    homeDir,
    redactSecrets,
  });
  const own = [folder, homeDir]
    .filter((path): path is string => (path?.length ?? 0) > 1)
    .map((path) =>
      buildFolderPattern(path.replace(TRAILING_SEPARATORS_PATTERN, '')),
    );

  return (value, maxLength) => {
    const text = clean(value);
    let rest = value;
    let isInsideLongerPath = false;
    for (const pattern of own) {
      rest = rest.replace(
        pattern,
        (_match, _separator: string, offset: number, whole: string) => {
          isInsideLongerPath ||= PATH_BEFORE_PATTERN.test(
            whole.slice(Math.max(0, offset - 1), offset),
          );
          return ' ';
        },
      );
    }
    return {
      isWhole:
        text.length <= maxLength &&
        redactSecrets(value) === value &&
        !isInsideLongerPath &&
        !HIDDEN_CHARACTERS_PATTERN.test(value) &&
        rest.search(HOME_FOLDER_PATTERN) === -1,
      text: text.slice(0, maxLength),
    };
  };
}
