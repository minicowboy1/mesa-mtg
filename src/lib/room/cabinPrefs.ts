"use client";

import { useSyncExternalStore } from "react";

/**
 * Preferencias locales de la tele de la cabaña: no viajan por el log, cada
 * quien silencia u oculta el video solo para sí. El silencio se recuerda entre
 * visitas; ocultar vale solo para el video que estaba puesto.
 */
export interface CabinPrefs {
  muted: boolean;
  /** seq del video que este navegador ocultó (uno nuevo vuelve a verse). */
  hiddenSeq: number | null;
}

const KEY = "mesamtg-tv-muted";
const listeners = new Set<() => void>();
let prefs: CabinPrefs = { muted: true, hiddenSeq: null };
let loaded = false;

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    if (window.localStorage.getItem(KEY) === "0") prefs = { ...prefs, muted: false };
  } catch {
    // Sin almacenamiento (modo privado): empieza en silencio.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): CabinPrefs {
  load();
  return prefs;
}

const SERVER: CabinPrefs = { muted: true, hiddenSeq: null };

export function useCabinPrefs(): CabinPrefs {
  return useSyncExternalStore(subscribe, getSnapshot, () => SERVER);
}

export function setCabinPrefs(change: Partial<CabinPrefs>) {
  load();
  prefs = { ...prefs, ...change };
  if (change.muted !== undefined) {
    try {
      window.localStorage.setItem(KEY, change.muted ? "1" : "0");
    } catch {
      // Ignorado: solo es una preferencia.
    }
  }
  for (const listener of listeners) listener();
}
