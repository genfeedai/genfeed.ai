import { readSelectedIdParam } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import type { Skill } from '@services/content/skills.service';

/**
 * The open skill lives in the URL as `?selected=<id>`, so a refresh, Back or a
 * shared link reopens its panel. This is the loaded skill the address names.
 */
export function skillNamedByAddress(
  skills: readonly Skill[],
): Skill | undefined {
  const id = readSelectedIdParam();
  return id ? skills.find((skill) => skill.id === id) : undefined;
}
