// Color por asiento para nombres, bordes, avatares y el paño 3D. Clases literales para que Tailwind las detecte.

/** Mismo orden que TEXT/BORDER; lo usan el tapete 3D y los avatares. */
export const SEAT_HEX = ["#38bdf8", "#fb7185", "#fbbf24", "#a78bfa", "#34d399", "#fb923c"];

export function seatHex(seatIndex: number | undefined): string {
  return seatIndex === undefined ? "#6b6258" : SEAT_HEX[seatIndex % SEAT_HEX.length];
}
const TEXT = ["text-sky-300", "text-rose-300", "text-amber-300", "text-violet-300", "text-emerald-300", "text-orange-300"];
const BORDER = [
  "border-sky-400/40",
  "border-rose-400/40",
  "border-amber-400/40",
  "border-violet-400/40",
  "border-emerald-400/40",
  "border-orange-400/40",
];

export function seatText(seatIndex: number | undefined): string {
  return seatIndex === undefined ? "text-ink" : TEXT[seatIndex % TEXT.length];
}

export function seatBorder(seatIndex: number | undefined): string {
  return seatIndex === undefined ? "border-white/10" : BORDER[seatIndex % BORDER.length];
}
