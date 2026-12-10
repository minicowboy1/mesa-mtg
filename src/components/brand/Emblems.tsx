import type { FormatId } from "@/lib/game/formats";

// Ilustraciones propias (no son los símbolos oficiales de maná): trazos simples
// en currentColor para que hereden el dorado del tema.

export const MANA = [
  { color: "#f4ecd2", ring: "#cfc29c", glyph: "M12 6.5v-2M12 19.5v-2M6.5 12h-2M19.5 12h-2M8.1 8.1 6.7 6.7M17.3 17.3l-1.4-1.4M8.1 15.9l-1.4 1.4M17.3 6.7l-1.4 1.4M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z" },
  { color: "#a9d2ec", ring: "#5f9bc4", glyph: "M12 5.5c2.6 3.4 4 5.8 4 7.7a4 4 0 0 1-8 0c0-1.9 1.4-4.3 4-7.7Z" },
  { color: "#c7bcb8", ring: "#857873", glyph: "M8 12.5a4 4 0 1 1 8 0v2.5h-1.5v2h-5v-2H8Zm2 .2h1.2m1.6 0H14" },
  { color: "#f2a98c", ring: "#d0694a", glyph: "M12 5.5c.5 2.5 3.8 3.9 3.8 7.4a3.8 3.8 0 0 1-7.6 0c0-1.6.8-2.6 1.6-3.4.2 1.2.8 1.9 1.6 2.2-.3-2.4.2-4.4.6-6.2Z" },
  { color: "#a8d5b0", ring: "#5f9e6c", glyph: "M12 5.5 16.5 12h-2.3l3 4h-10.4l3-4H7.5Zm0 10.5v2.5" },
] as const;

/** Cinco orbes de color en fila, decorativos. */
export function ManaPips({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`} aria-hidden>
      {MANA.map((mana, i) => (
        <svg key={i} viewBox="0 0 24 24" className="size-7 drop-shadow">
          <circle cx="12" cy="12" r="10.5" fill={mana.color} stroke={mana.ring} strokeWidth="1.2" />
          <path d={mana.glyph} fill="none" stroke="#1d140c" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ))}
    </div>
  );
}

const FORMAT_GLYPH: Record<FormatId, string> = {
  // Corona de comandante.
  commander: "M4 17h16l1-9-5 3.5L12 5l-4 6.5L3 8l1 9Zm0 2.5h16",
  // Dos cabezas, un cuerpo.
  two_headed_giant: "M9 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm6 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM5 20c0-5 2.5-8 7-8s7 3 7 8",
  // Torre almenada.
  rey_torre: "M7 20V9h10v11M6 9V5h2.5v2H11V5h2v2h2.5V5H18v4M10.5 20v-3.5a1.5 1.5 0 0 1 3 0V20M5 20h14",
  // Dos espadas cruzadas.
  duel: "M5 5l9.5 9.5M19 5l-9.5 9.5M13 16l3 3 1.5-1.5-3-3M11 16l-3 3-1.5-1.5 3-3M5 5h2.5v2.5M19 5h-2.5v2.5",
  // Cartas en abanico.
  free: "M6.5 7.5 10 5.8l4.5 9.5-3.5 1.7Zm4-2h4v11h-4M15 6.5l3.6 1.3-3.4 9.6",
};

export function FormatEmblem({ format, className = "" }: { format: FormatId; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d={FORMAT_GLYPH[format]} />
    </svg>
  );
}
