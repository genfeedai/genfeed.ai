import type { FilmCheckoutDto } from '@api/events/dto/event-film.dto';
import { filmExtras } from '@api/events/event-film-pets';
import {
  type EventCurrency,
  type EventFilmConfig,
  type FilmAddon,
  filmAddonAllowed,
  filmAddonOpen,
  filmPrice,
} from '@genfeedai/contracts/constants';
import type { EventFilm } from '@genfeedai/prisma';
import { BadRequestException } from '@nestjs/common';

export function filmQuote(
  config: EventFilmConfig,
  film: Pick<
    EventFilm,
    'names' | 'answers' | 'addons' | 'letter' | 'filmType' | 'phase' | 'tier'
  >,
  dto: FilmCheckoutDto,
  currency: EventCurrency,
  paid: boolean,
) {
  const type = config.types.find((t) => t === film.filmType);
  const extras = filmExtras(film);
  const addons: FilmAddon[] = dto.addons.filter((key) => key !== 'extraPerson');
  if (!paid && extras) addons.push('extraPerson');
  if (
    !type ||
    (paid && (!addons.length || dto.tier !== film.tier)) ||
    addons.some(
      (key) =>
        film.addons.includes(key) ||
        !filmAddonAllowed(key, type) ||
        !filmAddonOpen(key, film.phase) ||
        (key === 'letter' && !film.letter),
    )
  ) {
    throw new BadRequestException('Unavailable film option');
  }
  const amountCents = filmPrice(
    config,
    currency,
    { isPaid: paid, tier: dto.tier },
    addons,
    extras,
  );
  return { amountCents, addons };
}
