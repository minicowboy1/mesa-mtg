/**
 * Convierte links "para compartir" en links directos a la imagen. Los de página
 * (Drive, Dropbox, Imgur) devuelven HTML y el navegador no los puede mostrar.
 * Devuelve null si no es una URL https válida.
 */
export function normalizePlaymatUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:") return null;
  const host = url.hostname.replace(/^www\./, "");

  if (host === "drive.google.com" || host === "docs.google.com") {
    const id = url.pathname.match(/\/d\/([\w-]{10,})/)?.[1] ?? url.searchParams.get("id");
    if (id) return `https://drive.google.com/thumbnail?id=${id}&sz=w2000`;
  }

  if (host === "dropbox.com" || host.endsWith(".dropbox.com")) {
    url.searchParams.delete("dl");
    url.searchParams.set("raw", "1");
    return url.toString();
  }

  if (host === "imgur.com") {
    const id = url.pathname.match(/^\/([A-Za-z0-9]{5,10})$/)?.[1];
    if (id) return `https://i.imgur.com/${id}.jpg`;
  }

  return url.toString().length <= 600 ? url.toString() : null;
}
