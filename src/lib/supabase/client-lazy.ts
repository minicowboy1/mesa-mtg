/**
 * Carga el cliente de Supabase del navegador bajo demanda. Pesa ~270 KB (68 KB
 * gzip) y las pantallas que solo lo usan al enviar un formulario (inicio,
 * login) no deben descargarlo ni evaluarlo antes de pintar.
 */
export async function loadSupabaseBrowserClient() {
  const { getSupabaseBrowserClient } = await import("./client");
  return getSupabaseBrowserClient();
}
