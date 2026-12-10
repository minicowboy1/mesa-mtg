/** Cookie con la ruta a la que volver después de confirmar el correo. */
export const NEXT_COOKIE = "mesa_next";

const BASE = "http://mesa.invalid";

/**
 * Solo rutas internas: evita redirecciones abiertas a otros dominios. Se
 * interpreta con el mismo parser que usará el navegador (que ignora tabs y
 * saltos de línea y trata «\» como «/»), así «/\t/evil.com» no se cuela.
 */
export function safeNextPath(value: string | null | undefined, fallback = "/"): string {
  if (!value || !value.startsWith("/")) return fallback;
  try {
    const url = new URL(value, BASE);
    if (url.origin !== BASE) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
