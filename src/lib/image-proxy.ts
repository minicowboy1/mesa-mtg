/**
 * URL del proxy de imágenes propio. Lo usan las texturas de la mesa 3D (WebGL
 * exige CORS y casi ningún host de imágenes lo permite) y, como respaldo, las
 * cartas que el navegador no logra cargar directo.
 */
export function proxiedImage(url: string): string {
  return `/api/image?u=${encodeURIComponent(url)}`;
}
