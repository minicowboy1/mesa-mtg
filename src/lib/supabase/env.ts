// Variables públicas: Next las incrusta en el bundle al hacer `next build`,
// así que deben existir también en el entorno de build (Railway).
// Se leen con acceso literal para que el inlining funcione.

export function supabaseUrl(): string {
  const value = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!value) throw new Error("Falta NEXT_PUBLIC_SUPABASE_URL (ver .env.example)");
  return value;
}

export function supabaseAnonKey(): string {
  const value = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!value) throw new Error("Falta NEXT_PUBLIC_SUPABASE_ANON_KEY (ver .env.example)");
  return value;
}
