import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { supabaseUrl } from "./env";

export class MissingServiceKeyError extends Error {
  constructor() {
    super("Falta SUPABASE_SERVICE_ROLE_KEY en el servidor (ver README).");
  }
}

/**
 * Cliente con la service role key: salta RLS. Solo para escribir la caché de
 * Scryfall desde rutas del servidor; nunca para datos de jugadores.
 */
export function createSupabaseAdminClient(): SupabaseClient<Database> {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new MissingServiceKeyError();
  return createClient<Database>(supabaseUrl(), key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
