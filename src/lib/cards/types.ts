import { z } from "zod";

// Datos de carta que guardamos en scryfall_cache.data y usa la UI.
// Las imágenes son URLs de Scryfall (hotlink): nunca se copian a nuestro storage.

const imagesSchema = z.object({
  small: z.string(),
  normal: z.string(),
  large: z.string(),
});

const faceSchema = z.object({
  name: z.string(),
  nameEs: z.string().nullable(),
  typeLine: z.string(),
  manaCost: z.string(),
  image: imagesSchema.nullable(),
});

export const cardInfoSchema = z.object({
  id: z.string(),
  oracleId: z.string().nullable(),
  name: z.string(),
  nameEs: z.string().nullable(),
  typeLine: z.string(),
  manaCost: z.string(),
  layout: z.string(),
  set: z.string(),
  collectorNumber: z.string(),
  image: imagesSchema.nullable(),
  faces: z.array(faceSchema),
  /** Ya se buscó una impresión en español (exista o no). */
  esChecked: z.boolean(),
});

export type CardImages = z.infer<typeof imagesSchema>;
export type CardFace = z.infer<typeof faceSchema>;
export type CardInfo = z.infer<typeof cardInfoSchema>;

/** Nombre para mostrar: español si Scryfall lo tiene, si no inglés. */
export function displayName(card: CardInfo, face = 0): string {
  const f = card.faces[face];
  if (f && card.faces.length > 1 && f.image) return f.nameEs ?? f.name;
  return card.nameEs ?? card.name;
}

/** Imagen de la cara pedida (cartas de dos caras) o la de la carta. */
export function cardImage(card: CardInfo, face = 0): CardImages | null {
  return card.faces[face]?.image ?? card.image ?? card.faces[0]?.image ?? null;
}

export function hasTwoFaceImages(card: CardInfo): boolean {
  return card.faces.length > 1 && card.faces.every((f) => f.image !== null);
}

export const BATTLEFIELD_GROUPS = ["creature", "artifact", "enchantment", "other", "land"] as const;
export type BattlefieldGroup = (typeof BATTLEFIELD_GROUPS)[number];

export const GROUP_LABELS: Record<BattlefieldGroup, string> = {
  creature: "Criaturas",
  artifact: "Artefactos",
  enchantment: "Encantamientos",
  other: "Otros",
  land: "Tierras",
};

/**
 * Fila del campo según la línea de tipo (en inglés, de Scryfall) de la cara
 * visible. Una criatura artefacto va con las criaturas; un artefacto tierra,
 * con las tierras. Solo ordena la vista: no es una regla.
 */
export function cardGroup(card: CardInfo, face = 0): BattlefieldGroup {
  const type = card.faces[face]?.typeLine || card.faces[0]?.typeLine || card.typeLine;
  if (/\bCreature\b/.test(type)) return "creature";
  if (/\bLand\b/.test(type)) return "land";
  if (/\b(Planeswalker|Battle)\b/.test(type)) return "other";
  if (/\bArtifact\b/.test(type)) return "artifact";
  if (/\bEnchantment\b/.test(type)) return "enchantment";
  return "other";
}
