/** Id de un video de YouTube (11 caracteres). */
export const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

export interface YouTubeRef {
  id: string;
  /** Segundo desde el que empieza (el `t=` del link); 0 si no trae. */
  start: number;
}

const HOSTS = new Set([
  "youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "youtu.be",
]);

/** «90», «90s», «1m30s», «1h2m3s» → segundos. */
function parseStart(value: string | null): number {
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Math.min(Number(value), 86_400);
  const match = value.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!match || !match[0]) return 0;
  const [, h = "0", m = "0", s = "0"] = match;
  return Math.min(Number(h) * 3600 + Number(m) * 60 + Number(s), 86_400);
}

/**
 * Saca el video de un link de YouTube (watch, youtu.be, shorts, live, embed)
 * o de un id suelto. Devuelve null si no es de YouTube.
 */
export function parseYouTube(input: string): YouTubeRef | null {
  const raw = input.trim();
  if (!raw) return null;
  if (YOUTUBE_ID.test(raw)) return { id: raw, start: 0 };
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "");
  if (!HOSTS.has(host)) return null;

  let id: string | null = null;
  if (host === "youtu.be") id = url.pathname.split("/")[1] ?? null;
  else if (url.pathname === "/watch") id = url.searchParams.get("v");
  else id = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/)?.[1] ?? null;
  if (!id || !YOUTUBE_ID.test(id)) return null;
  return { id, start: parseStart(url.searchParams.get("t") ?? url.searchParams.get("start")) };
}

/**
 * Reproductor embebido. Empieza solo y en silencio (los navegadores bloquean el
 * autoplay con sonido); `enablejsapi` deja silenciarlo o no desde la mesa.
 */
export function youtubeEmbedUrl(video: YouTubeRef, muted: boolean): string {
  const params = new URLSearchParams({
    autoplay: "1",
    mute: muted ? "1" : "0",
    playsinline: "1",
    rel: "0",
    enablejsapi: "1",
  });
  if (video.start > 0) params.set("start", String(video.start));
  return `https://www.youtube-nocookie.com/embed/${video.id}?${params}`;
}

/** Miniatura del video (para la vista previa del diálogo). */
export function youtubeThumbnail(id: string): string {
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}
