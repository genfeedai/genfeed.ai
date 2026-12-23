import os from 'node:os';

const TRAILING_SEPARATORS_PATTERN = /[\\/]+$/;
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
