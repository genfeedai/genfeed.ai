import { ButtonSize } from '@genfeedai/contracts';
import {
  FilmStart,
  type FilmStartProps,
} from '@web-components/christmas/film-start';

/**
 * Keeps the way to the film on screen on phones, where a gift page is many
 * screens long. The marker keeps it clear of the consent banner.
 */
export function GiftStartBar(props: FilmStartProps) {
  return (
    <div
      className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background md:hidden"
      data-film-navigation
    >
      <div className="flex flex-col px-6 pb-4 pt-3">
        <FilmStart {...props} size={ButtonSize.PUBLIC} />
      </div>
    </div>
  );
}
