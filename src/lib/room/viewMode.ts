"use client";

import { useCallback, useSyncExternalStore } from "react";
import { MOBILE_QUERY } from "./hooks";

// Vista de la mesa: 3D (cámara y tapetes) o 2D (zonas en HTML). Es solo
// presentación: las dos pintan el mismo GameState.

export type ViewMode = "2d" | "3d";

export const VIEW_MODE_KEY = "mesamtg-view-mode";
const listeners = new Set<() => void>();
/** Elección de esta pestaña; sirve aunque el navegador bloquee localStorage. */
let chosen: ViewMode | null = null;

function stored(): ViewMode | null {
  try {
    const value = window.localStorage.getItem(VIEW_MODE_KEY);
    return value === "2d" || value === "3d" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Lo guardado, o por defecto 2D en pantallas chicas y 3D en escritorio. Se
 * fija al primer uso: girar el celular no cambia de vista por sorpresa.
 */
function current(): ViewMode {
  chosen ??= stored() ?? (window.matchMedia(MOBILE_QUERY).matches ? "2d" : "3d");
  return chosen;
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useViewMode(): [ViewMode, (mode: ViewMode) => void] {
  // En el servidor no hay mesa (se pinta al cargar el log), así que el valor no importa.
  const mode = useSyncExternalStore(subscribe, current, () => "3d" as const);
  const setMode = useCallback((next: ViewMode) => {
    chosen = next;
    try {
      window.localStorage.setItem(VIEW_MODE_KEY, next);
    } catch {
      // Almacenamiento bloqueado: vale para esta pestaña, no se recuerda.
    }
    for (const listener of listeners) listener();
  }, []);
  return [mode, setMode];
}
