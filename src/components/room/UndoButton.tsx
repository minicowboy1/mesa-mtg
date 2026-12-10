"use client";

import { useEffect, useState } from "react";
import { useCardOps } from "@/components/cards/TableUI";
import { lastUndoable, reverseMoveTarget, undoLabel } from "@/lib/game/undo";
import { useRoom } from "./RoomContext";

/** «Deshacer» la última acción propia (vida, daño de comandante, contadores, mover cartas). */
export function UndoButton({ className = "px-2 py-1 text-xs", compact = false }: { className?: string; compact?: boolean }) {
  const { state, me, sync, notify, lifeOverlay } = useRoom();
  const ops = useCardOps();
  const [busy, setBusy] = useState(false);
  const entry = state.status === "playing" ? lastUndoable(state, me.id) : null;
  // Toques de vida que todavía no salieron: deshacerlos es simplemente no enviarlos.
  const pendingLife = Object.keys(lifeOverlay).length > 0;
  const visible = entry !== null || pendingLife;

  async function undo() {
    if (busy) return;
    if (sync.discardQueuedLife()) return;
    // Un cambio de vida va en camino: esperar a que llegue para no deshacer el anterior.
    if (pendingLife || !entry) return;
    setBusy(true);
    const error = await sync.send("action.undone", { seq: entry.seq });
    if (error) notify(error);
    else if (entry.action.kind === "move") {
      const { cardId, faceDown } = entry.action;
      await ops.move(cardId, reverseMoveTarget(entry.action), faceDown);
    }
    setBusy(false);
  }

  // Ctrl/Cmd+Z fuera de campos de texto.
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== "z") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable]")) return;
      e.preventDefault();
      document.getElementById("undo-button")?.click();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible]);

  if (!visible) return null;
  const label = entry ? `Deshacer ${undoLabel(entry.action)}` : "Deshacer el cambio de vida";

  return (
    <button
      id="undo-button"
      type="button"
      className={`btn btn-ghost ${className}`}
      disabled={busy}
      onClick={undo}
      title={`${label} (Ctrl+Z)`}
      aria-label={label}
    >
      {compact ? <span className="text-lg leading-none">↶</span> : "↶ Deshacer"}
    </button>
  );
}
