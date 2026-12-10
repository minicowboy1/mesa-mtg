import "server-only";

import { type HeroCard, searchHeroCards } from "./scryfall";

const TTL_MS = 12 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;

let pool: { cards: HeroCard[]; fetchedAt: number } | null = null;
let pending: Promise<HeroCard[]> | null = null;

/**
 * Lista de cartas de la portada, en memoria del proceso. Si Scryfall falla se
 * sigue usando la última lista (o ninguna: la escena tiene cartas dibujadas).
 */
export async function heroPool(): Promise<HeroCard[]> {
  const age = pool ? Date.now() - pool.fetchedAt : Infinity;
  if (pool && age < (pool.cards.length > 0 ? TTL_MS : RETRY_MS)) return pool.cards;
  pending ??= searchHeroCards()
    .catch(() => pool?.cards ?? [])
    .then((cards) => {
      pool = { cards, fetchedAt: Date.now() };
      return cards;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** ¿Es la imagen de una carta de la lista actual? Así el proxy de la portada no sirve otra cosa. */
export function isHeroImage(url: string): boolean {
  return pool?.cards.some((card) => card.image === url) ?? false;
}
