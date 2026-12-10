"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Hoja que sube desde abajo (pensada para el celular). Se puede minimizar a
 * su barra de título para seguir viendo la mesa, y deslizar la barra hacia
 * abajo/arriba para minimizar/expandir. Sin fondo oscuro salvo `backdrop`
 * (menús), así la mesa sigue usable con la hoja abierta.
 */
export function BottomSheet({
  title,
  onClose,
  children,
  minimizable = true,
  backdrop = false,
  maxHeight = "max-h-[72dvh]",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  minimizable?: boolean;
  backdrop?: boolean;
  maxHeight?: string;
}) {
  const [minimized, setMinimized] = useState(false);
  const drag = useRef<{ y: number; id: number } | null>(null);
  const close = useRef(onClose);

  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Si hay un diálogo encima, Escape es para ese.
      if (e.key === "Escape" && !document.querySelector('[aria-modal="true"]')) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sheet = (
    <section
      role="dialog"
      aria-label={title}
      className={`sheet-in pointer-events-auto flex w-full max-w-xl flex-col rounded-t-2xl border border-b-0 border-white/10 bg-felt-950 pb-[env(safe-area-inset-bottom)] shadow-[0_-12px_40px_-8px_rgb(0_0_0/0.7)] ${
        minimized ? "" : maxHeight
      }`}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="flex touch-none items-center gap-2 px-3 pt-1.5 pb-1"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          drag.current = { y: e.clientY, id: e.pointerId };
        }}
        onPointerUp={(e) => {
          const start = drag.current;
          drag.current = null;
          if (!start || start.id !== e.pointerId || !minimizable) return;
          const dy = e.clientY - start.y;
          if (dy > 30) setMinimized(true);
          else if (dy < -30) setMinimized(false);
        }}
      >
        <button
          type="button"
          className="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center text-left"
          onClick={() => minimizable && setMinimized((m) => !m)}
          aria-expanded={!minimized}
          disabled={!minimizable}
        >
          <span className="mx-auto mb-1 h-1 w-10 rounded-full bg-white/25" aria-hidden />
          <span className="truncate font-serif text-base font-semibold">{title}</span>
        </button>
        {minimizable && (
          <button
            type="button"
            className="btn btn-ghost min-h-11 min-w-11 px-3"
            onClick={() => setMinimized((m) => !m)}
            aria-label={minimized ? "Expandir" : "Minimizar"}
            title={minimized ? "Expandir" : "Minimizar"}
          >
            {minimized ? "▴" : "▾"}
          </button>
        )}
        <button type="button" className="btn btn-ghost min-h-11 px-3" onClick={onClose}>
          Cerrar
        </button>
      </div>
      {!minimized && <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3 pb-3">{children}</div>}
    </section>
  );

  return createPortal(
    <div
      className={`fixed inset-0 z-40 flex flex-col items-center justify-end ${
        backdrop ? "bg-black/50" : "pointer-events-none"
      }`}
      onClick={backdrop ? onClose : undefined}
    >
      {sheet}
    </div>,
    document.body,
  );
}
