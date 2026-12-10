"use client";

import { useRoom } from "./RoomContext";
import { seatHex } from "./seatColors";

/** «Ana María» → «AM», «luis» → «L». */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0][0], words[1][0]] : [...(words[0] ?? "?")].slice(0, 1);
  return letters.join("").toLocaleUpperCase("es") || "?";
}

const SIZE = {
  xs: "size-5 text-[9px]",
  sm: "size-7 text-[11px]",
  md: "size-9 text-sm",
} as const;

/** Iniciales sobre el color del asiento, con punto de conexión. */
export function Avatar({ userId, size = "sm", showStatus = true }: { userId: string; size?: keyof typeof SIZE; showStatus?: boolean }) {
  const { state, online, nameOf } = useRoom();
  const name = nameOf(userId);
  const seat = state.players[userId]?.seatIndex;
  const connected = online.has(userId);

  return (
    <span className="relative inline-flex shrink-0" title={`${name}${showStatus ? (connected ? " · conectado" : " · desconectado") : ""}`}>
      <span
        className={`inline-flex items-center justify-center rounded-full font-bold text-wood-950 ring-2 ring-black/50 ${SIZE[size]} ${
          showStatus && !connected ? "opacity-45 grayscale" : ""
        }`}
        style={{ backgroundColor: seatHex(seat) }}
        aria-hidden
      >
        {initials(name)}
      </span>
      {showStatus && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-felt-950 ${connected ? "bg-emerald-400" : "bg-zinc-500"}`}
          aria-hidden
        />
      )}
    </span>
  );
}
