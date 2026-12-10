import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import net from "node:net";
import { type NextRequest } from "next/server";
import { BlockedAddressError, guardedLookup } from "@/lib/net-guard";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Proxy de imágenes para tapetes y cartas. Pasa la imagen tal cual con caché
// HTTP (no guarda copias). Para que no sirva de puerta a la red interna:
// solo https, sin IPs privadas (validadas al conectar, también tras cada
// redirección), solo image/*, tamaño máximo y sesión obligatoria.

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 4;
/** Solo para pruebas locales: hosts permitidos aunque sean http o locales. */
const TEST_HOSTS = (process.env.IMAGE_PROXY_ALLOW_HOSTS ?? "").split(",").filter(Boolean);
const HEADERS = {
  "User-Agent": "MesaMTG/0.2 (mesa privada entre amigos)",
  Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
};
const lookup = guardedLookup();

class Rejected extends Error {}

function checkTarget(url: URL): void {
  if (TEST_HOSTS.includes(url.hostname)) return;
  if (url.protocol !== "https:" || (url.port && url.port !== "443")) throw new Rejected("Solo https.");
  // Con una IP literal el socket no llama a `lookup`: se rechazan todas.
  if (net.isIP(url.hostname.replace(/^\[|\]$/g, "")) || url.hostname === "localhost") {
    throw new Rejected("Host no permitido.");
  }
  if (url.username || url.password) throw new Rejected("Host no permitido.");
}

function get(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  const test = TEST_HOSTS.includes(url.hostname);
  const client = test && url.protocol === "http:" ? http : https;
  return new Promise((resolve, reject) => {
    const request = client.get(url, { headers: HEADERS, signal, lookup: test ? undefined : lookup }, resolve);
    request.on("error", reject);
  });
}

async function fetchImage(start: URL, signal: AbortSignal): Promise<IncomingMessage> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    checkTarget(url);
    const response = await get(url, signal);
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (status >= 300 && status < 400 && location) {
      response.resume();
      url = new URL(location, url);
      continue;
    }
    return response;
  }
  throw new Rejected("Demasiadas redirecciones.");
}

async function readLimited(body: IncomingMessage): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) {
      body.destroy();
      throw new Rejected("La imagen pesa más de 10 MB.");
    }
    chunks.push(chunk);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function GET(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims) return new Response("Sin sesión", { status: 401 });

  let target: URL;
  try {
    target = new URL(request.nextUrl.searchParams.get("u") ?? "");
  } catch {
    return new Response("URL inválida", { status: 400 });
  }

  try {
    const upstream = await fetchImage(target, AbortSignal.timeout(20_000));
    const type = upstream.headers["content-type"]?.split(";")[0].trim() ?? "";
    const status = upstream.statusCode ?? 0;
    if (status < 200 || status >= 300) {
      upstream.resume();
      return new Response("No se pudo cargar la imagen", { status: 502 });
    }
    if (!type.startsWith("image/")) {
      upstream.resume();
      return new Response("Ese link no es una imagen (¿es la página y no la imagen?)", { status: 415 });
    }
    if (Number(upstream.headers["content-length"] ?? 0) > MAX_BYTES) {
      upstream.destroy();
      return new Response("La imagen pesa más de 10 MB.", { status: 413 });
    }
    const bytes = await readLimited(upstream);
    return new Response(bytes, {
      headers: {
        "Content-Type": type,
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
      },
    });
  } catch (error) {
    if (error instanceof Rejected || error instanceof BlockedAddressError) {
      return new Response(error.message, { status: 400 });
    }
    return new Response("No se pudo cargar la imagen", { status: 502 });
  }
}
