"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { supabaseAnonKey, supabaseUrl } from "./env";

export type BrowserSupabase = SupabaseClient<Database>;

let client: BrowserSupabase | null = null;

/**
 * Un solo cliente por pestaña: comparte sesión y conexión Realtime.
 * Durante el SSR de componentes cliente no se cachea (sería compartido entre
 * requests); ahí solo se construye, las llamadas ocurren en efectos o eventos.
 */
export function getSupabaseBrowserClient(): BrowserSupabase {
  if (typeof window === "undefined") return createBrowserClient<Database>(supabaseUrl(), supabaseAnonKey());
  client ??= createBrowserClient<Database>(supabaseUrl(), supabaseAnonKey());
  return client;
}
