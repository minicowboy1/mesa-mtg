import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { Database } from "./database.types";
import { supabaseAnonKey, supabaseUrl } from "./env";

/** Cliente por request para Server Components y Route Handlers (usa la sesión del usuario). */
export async function createSupabaseServerClient() {
  // Todo lo que hace este cliente depende de la sesión, que se valida contra la
  // hora actual (expiración del JWT): nunca debe correr en un prerender.
  await connection();
  const cookieStore = await cookies();
  return createServerClient<Database>(supabaseUrl(), supabaseAnonKey(), {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Llamado desde un Server Component: no puede escribir cookies.
          // src/proxy.ts ya refresca la sesión en cada request.
        }
      },
    },
  });
}

export interface CurrentUser {
  id: string;
  email: string | null;
}

/** Usuario autenticado (JWT verificado), o null. */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data) return null;
  const { sub, email } = data.claims;
  return { id: sub, email: typeof email === "string" ? email : null };
}
