"use client";

import { useState } from "react";

type Copied = "link" | "discord" | "code" | null;

function roomUrl(code: string): string {
  return `${window.location.origin}/room/${code}`;
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Sin permiso de portapapeles (http en la LAN, iframes…): que lo copien a mano.
    window.prompt("Copia esto:", text);
    return false;
  }
}

const minimizedKey = (code: string) => `mesamtg-invite-min:${code}`;

function readMinimized(code: string): boolean {
  try {
    return typeof window !== "undefined" && window.sessionStorage.getItem(minimizedKey(code)) === "1";
  } catch {
    return false;
  }
}

function saveMinimized(code: string, value: boolean): void {
  try {
    if (value) window.sessionStorage.setItem(minimizedKey(code), "1");
    else window.sessionStorage.removeItem(minimizedKey(code));
  } catch {
    // Sin almacenamiento: se olvida al recargar, nada grave.
  }
}

/**
 * Invitar a la sala: código grande, copiar link, WhatsApp, Discord y menú
 * nativo en móvil. En el lobby (sin `compact`), una vez copiado el link se
 * puede minimizar a una barra (se recuerda en esta pestaña).
 */
export function InviteCard({ code, title, compact = false }: { code: string; title?: string; compact?: boolean }) {
  const [copied, setCopied] = useState<Copied>(null);
  const [shared, setShared] = useState(false);
  const [minimized, setMinimized] = useState(() => !compact && readMinimized(code));
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  async function copyAs(kind: Exclude<Copied, null>, text: string) {
    if (await copy(text)) {
      setCopied(kind);
      setShared(true);
      setTimeout(() => setCopied((c) => (c === kind ? null : c)), 2000);
    }
  }

  function minimize(value: boolean) {
    setMinimized(value);
    saveMinimized(code, value);
  }

  const invite = () => `¡Siéntate en mi mesa de Magic! Código ${code} · ${roomUrl(code)}`;

  if (minimized) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-gold-400/25 bg-gold-400/5 px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate text-sm text-ink-muted">
          Sala <span className="font-mono font-bold tracking-[0.15em] text-gold-300">{code}</span>
        </span>
        <button type="button" className="btn btn-ghost min-h-10 px-3" onClick={() => copyAs("link", roomUrl(code))}>
          {copied === "link" ? "¡Copiado!" : "Copiar link"}
        </button>
        <button type="button" className="btn btn-ghost min-h-10 px-3" onClick={() => minimize(false)} aria-label="Mostrar opciones para invitar">
          Invitar ▾
        </button>
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-3 ${compact ? "" : "rounded-xl border border-gold-400/30 bg-gold-400/5 p-4"}`}>
      {(title || (!compact && shared)) && (
        <div className="flex items-start justify-between gap-2">
          {title && <p className="font-display text-lg font-semibold tracking-wide text-gold-300">{title}</p>}
          {!compact && shared && (
            <button type="button" className="btn btn-ghost ml-auto min-h-10 shrink-0 px-3" onClick={() => minimize(true)}>
              Minimizar ▴
            </button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => copyAs("code", code)}
          className="rounded-xl border border-white/10 bg-black/40 px-4 py-2 font-mono text-3xl font-bold tracking-[0.3em] text-gold-300 hover:bg-black/60 sm:text-4xl"
          title="Copiar solo el código"
          aria-label={`Código de sala ${code.split("").join(" ")}. Toca para copiarlo`}
        >
          {code}
        </button>
        <p className="min-w-0 flex-1 basis-40 text-sm text-ink-muted">
          {copied === "code" ? "¡Código copiado!" : "Tus amigos entran con este código o con el link."}
        </p>
      </div>
      <button type="button" className="btn btn-primary w-full py-3 text-base" onClick={() => copyAs("link", roomUrl(code))}>
        {copied === "link" ? "¡Link copiado!" : "Copiar link"}
      </button>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <a
          className="btn btn-ghost min-h-11"
          href={`https://wa.me/?text=${encodeURIComponent(invite())}`}
          target="_blank"
          rel="noreferrer"
          onClick={() => setShared(true)}
        >
          WhatsApp
        </a>
        <button
          type="button"
          className="btn btn-ghost min-h-11"
          onClick={() => copyAs("discord", `🃏 **Mesa de Magic** · código **${code}**\n${roomUrl(code)}`)}
          title="Copia un mensaje listo para pegar en Discord"
        >
          {copied === "discord" ? "Copiado: pégalo" : "Discord"}
        </button>
        {canShare && (
          <button
            type="button"
            className="btn btn-ghost col-span-2 min-h-11 sm:col-span-1"
            onClick={() =>
              void navigator
                .share({ title: `MesaMTG · Sala ${code}`, text: `Siéntate en mi mesa: ${code}`, url: roomUrl(code) })
                .then(() => setShared(true))
                .catch(() => {})
            }
          >
            Más opciones…
          </button>
        )}
      </div>
    </div>
  );
}
