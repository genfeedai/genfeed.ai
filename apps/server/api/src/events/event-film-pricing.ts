import type { FilmCheckoutDto } from '@api/events/dto/event-film.dto';
import { filmExtras } from '@api/events/event-film-pets';
import {
  CHRISTMAS_FILM,
  type EventCurrency,
  FILM_TYPES,
  type FilmAddon,
  filmAddonAllowed,
  filmPrice,
} from '@genfeedai/contracts/constants';
import type { EventFilm } from '@genfeedai/prisma';
import { BadRequestException } from '@nestjs/common';

export function filmQuote(
  film: Pick<
    EventFilm,
    'names' | 'answers' | 'addons' | 'letter' | 'filmType' | 'tier'
  >,
  dto: FilmCheckoutDto,
  currency: EventCurrency,
  paid: boolean,
) {
  const type = FILM_TYPES.find((t) => t === film.filmType);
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
        (key === 'letter' && !film.letter),
    )
  ) {
    throw new BadRequestException('Unavailable film option');
  }
  const amountCents = filmPrice(
    CHRISTMAS_FILM,
    currency,
    paid ? null : dto.tier,
    addons,
    extras,
  );
  return { amountCents, addons };
}
