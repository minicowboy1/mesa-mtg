"use client";

import { useState } from "react";
import { cardImage, displayName, type CardInfo } from "@/lib/cards/types";
import { proxiedImage } from "@/lib/image-proxy";

export type CardSize = "xs" | "sm" | "md" | "lg" | "xl";

// Ancho por tamaño en una variable CSS (--w) para que el contenedor de una
// carta girada pueda calcular su caja. Proporción de carta: 488 × 680.
export const CARD_WIDTH: Record<CardSize, string> = {
  xs: "[--w:2.75rem] sm:[--w:3.5rem]",
  sm: "[--w:3.5rem] sm:[--w:4.5rem]",
  md: "[--w:4.25rem] sm:[--w:5.75rem]",
  lg: "[--w:5.25rem] sm:[--w:7rem]",
  xl: "[--w:16rem] sm:[--w:19rem]",
};
export const CARD_RATIO = 680 / 488;

const SOURCE: Record<CardSize, "small" | "normal" | "large"> = {
  xs: "small",
  sm: "small",
  md: "normal",
  lg: "normal",
  xl: "large",
};

/** Dorso propio (no el oficial de Magic). */
export function CardBack({ className = "" }: { className?: string }) {
  return (
    <div
      className={`flex aspect-[488/680] w-[var(--w)] items-center justify-center rounded-[4.5%] border border-black/50 bg-[radial-gradient(ellipse_at_center,#5b3a22_0%,#2c1a0e_70%)] shadow-card ${className}`}
      aria-label="Carta boca abajo"
    >
      <div className="flex h-[78%] w-[72%] items-center justify-center rounded-[40%] border border-gold-500/40 font-serif text-[calc(var(--w)*0.22)] font-bold text-gold-400/70">
        M
      </div>
    </div>
  );
}

/**
 * Imagen de carta enlazada a Scryfall (sin copiar ni recortar: solo esquinas
 * redondeadas como las de la carta física).
 * `card`: undefined = cargando, null = sin datos.
 */
export function CardImage({
  card,
  face = 0,
  size,
  hidden = false,
  className = "",
}: {
  card: CardInfo | null | undefined;
  face?: number;
  size: CardSize;
  hidden?: boolean;
  className?: string;
}) {
  if (hidden) return <CardBack className={className} />;
  if (card === undefined) {
    return <div className={`aspect-[488/680] w-[var(--w)] animate-pulse rounded-[4.5%] bg-white/10 ${className}`} />;
  }
  const image = card ? cardImage(card, face) : null;
  if (!card || !image) {
    return (
      <div
        className={`flex aspect-[488/680] w-[var(--w)] items-center justify-center rounded-[4.5%] border border-white/20 bg-black/50 p-1 text-center text-[10px] leading-tight text-ink-muted ${className}`}
      >
        {card ? displayName(card, face) : "Carta"}
      </div>
    );
  }
  const src = image[SOURCE[size]];
  return (
    <ScryfallImg
      key={src}
      src={src}
      alt={displayName(card, face)}
      className={`aspect-[488/680] w-[var(--w)] select-none rounded-[4.5%] bg-black/40 shadow-card [-webkit-touch-callout:none] ${className}`}
    />
  );
}

/**
 * Hotlink a Scryfall sin Referer (algunos CDN rechazan enlaces desde otros
 * sitios). Si aun así falla, se reintenta una vez por /api/image, que pasa
 * la imagen sin guardar copias.
 */
function ScryfallImg({ src, alt, className }: { src: string; alt: string; className: string }) {
  const [attempt, setAttempt] = useState<"direct" | "proxy" | "failed">("direct");
  if (attempt === "failed") {
    return (
      <div className={`flex items-center justify-center p-1 text-center text-[10px] leading-tight text-ink-muted ${className}`}>
        {alt}
      </div>
    );
  }
  return (
    // Sin optimizador de Next a propósito: no guardamos copias de las imágenes.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={attempt === "direct" ? src : proxiedImage(src)}
      alt={alt}
      loading="lazy"
      draggable={false}
      referrerPolicy="no-referrer"
      onError={() => setAttempt(attempt === "direct" ? "proxy" : "failed")}
      className={className}
    />
  );
}
