"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

const CODE_CHARS = /[^A-HJ-NP-Z2-9]/g;

/** Código de 6 letras → /room/CÓDIGO (sin sesión, el proxy manda a /login y vuelve). */
export function JoinRoomForm({ label, submitLabel = "Entrar" }: { label?: string; submitLabel?: string }) {
  const router = useRouter();
  const id = useId();
  const [code, setCode] = useState("");

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (code.length === 6) router.push(`/room/${code}`);
      }}
    >
      {label && (
        <label htmlFor={id} className="text-sm text-ink-muted">
          {label}
        </label>
      )}
      <div className="flex gap-2">
        <input
          id={id}
          className="field min-w-0 text-center font-mono text-xl tracking-[0.35em] uppercase placeholder:text-ink-muted/50"
          placeholder="ABC234"
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          aria-label={label ? undefined : "Código de sala"}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(CODE_CHARS, "").slice(0, 6))}
        />
        <button className="btn btn-primary min-h-11 shrink-0 px-5" disabled={code.length !== 6}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
