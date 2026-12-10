"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { BrowserSupabase } from "@/lib/supabase/client";
import { cardInfoSchema, type CardInfo } from "./types";

// Datos de carta en el navegador: se leen de scryfall_cache (lo llena el
// servidor al importar mazos) y se guardan en memoria para toda la pestaña.

const known = new Map<string, CardInfo | null>();
const inFlight = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
const CHUNK = 150;

function emit() {
  version++;
  for (const listener of listeners) listener();
}

// Cada componente pide solo sus cartas (p. ej. una por línea del log): se juntan
// en una sola consulta por turno en vez de lanzar una petición por componente.
const queued = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function enqueue(supabase: BrowserSupabase, ids: string[]) {
  for (const id of ids) {
    queued.add(id);
    inFlight.add(id);
  }
  flushTimer ??= setTimeout(() => {
    flushTimer = null;
    const batch = [...queued];
    queued.clear();
    void load(supabase, batch);
  }, 16);
}

// Tras un error de red, los ids fallidos se reintentan solos con espera
// creciente (antes quedaban «cargando» hasta recargar la página).
let retryDelay = 0;
const MAX_RETRY_MS = 30_000;

async function load(supabase: BrowserSupabase, ids: string[]) {
  for (const id of ids) inFlight.add(id);
  const failed: string[] = [];
  try {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const { data, error } = await supabase.from("scryfall_cache").select("id, data").in("id", chunk);
      if (error) {
        failed.push(...chunk);
        continue;
      }
      const found = new Set<string>();
      for (const row of data) {
        const parsed = cardInfoSchema.safeParse(row.data);
        known.set(row.id, parsed.success ? parsed.data : null);
        found.add(row.id);
      }
      for (const id of chunk) if (!found.has(id)) known.set(id, null);
    }
  } finally {
    const retry = new Set(failed);
    // Los fallidos siguen «en vuelo» hasta el reintento: nadie los vuelve a pedir.
    for (const id of ids) if (!retry.has(id)) inFlight.delete(id);
    if (failed.length > 0) {
      retryDelay = Math.min(MAX_RETRY_MS, retryDelay === 0 ? 2_000 : retryDelay * 2);
      setTimeout(() => void load(supabase, failed), retryDelay);
    } else {
      retryDelay = 0;
    }
    emit();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getVersion = () => version;

/**
 * Datos de las cartas pedidas. Devuelve una función de lectura: `undefined`
 * mientras carga, `null` si no hay datos.
 */
export function useCardInfo(supabase: BrowserSupabase, ids: readonly string[]): (id: string) => CardInfo | null | undefined {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  const key = [...new Set(ids)].sort().join(",");

  useEffect(() => {
    if (key === "") return;
    const missing = key.split(",").filter((id) => !known.has(id) && !inFlight.has(id));
    if (missing.length > 0) enqueue(supabase, missing);
  }, [supabase, key]);

  return (id: string) => known.get(id);
}
