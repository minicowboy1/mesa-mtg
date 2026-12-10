"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

// Pila de modales abiertos: Escape cierra solo el de arriba.
const stack: string[] = [];

/**
 * Diálogo en portal (los .panel usan backdrop-filter, que vuelve "fixed"
 * relativo al panel). Hoja inferior en móvil, centrado en desktop.
 */
export function Modal({
  title,
  onClose,
  children,
  wide = false,
  layer = "base",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  layer?: "base" | "top";
}) {
  const id = useId();
  const close = useRef(onClose);

  useEffect(() => {
    close.current = onClose;
  });

  // Teclado y lectores de pantalla: el foco entra al diálogo (salvo que un
  // hijo ya lo tomó con autoFocus) y vuelve a donde estaba al cerrarlo.
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    stack.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && stack.at(-1) === id) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(id), 1);
    };
  }, [id]);

  return createPortal(
    <div
      className={`fixed inset-0 flex items-end justify-center bg-black/60 p-2 sm:items-center ${layer === "top" ? "z-50" : "z-40"}`}
      onClick={onClose}
    >
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`panel flex max-h-[92dvh] w-full flex-col bg-felt-950 outline-none ${wide ? "max-w-4xl" : "max-w-lg"}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <h2 className="min-w-0 truncate font-serif text-lg font-semibold">{title}</h2>
          <button type="button" className="btn btn-ghost px-3 py-1" onClick={onClose}>
            Cerrar
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto p-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
