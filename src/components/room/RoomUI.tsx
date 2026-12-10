"use client";

import { createContext, use } from "react";
import type { ViewMode } from "@/lib/room/viewMode";

/** Estado de la interfaz de la sala (no del juego): vista elegida y paneles globales. */
export interface RoomUIValue {
  view: ViewMode;
  setView: (mode: ViewMode) => void;
  openLog: () => void;
  openChat: () => void;
  openHelp: () => void;
}

export const RoomUIContext = createContext<RoomUIValue | null>(null);

export function useRoomUI(): RoomUIValue {
  const value = use(RoomUIContext);
  if (!value) throw new Error("useRoomUI debe usarse dentro de RoomClient");
  return value;
}

/** Interruptor «2D | 3D». Cambiar solo monta la otra vista; no recarga nada. */
export function ViewToggle({ className = "" }: { className?: string }) {
  const { view, setView } = useRoomUI();
  return (
    <div
      role="radiogroup"
      aria-label="Vista de la mesa"
      className={`inline-flex shrink-0 rounded-full border border-white/12 bg-black/40 p-0.5 ${className}`}
    >
      {(["2d", "3d"] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          role="radio"
          aria-checked={view === mode}
          onClick={() => setView(mode)}
          title={mode === "2d" ? "Vista 2D: zonas claras, ideal en celular" : "Vista 3D: mesa en perspectiva"}
          className={`min-h-9 min-w-10 rounded-full px-2.5 text-xs font-bold tracking-wide transition-colors ${
            view === mode ? "bg-gold-400 text-wood-950" : "text-ink-muted hover:text-ink"
          }`}
        >
          {mode.toUpperCase()}
          <span className="sr-only"> {mode === "2d" ? "(vista plana)" : "(vista en perspectiva)"}</span>
        </button>
      ))}
    </div>
  );
}
