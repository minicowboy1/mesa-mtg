"use client";

import { useState } from "react";
import { loadSupabaseBrowserClient } from "@/lib/supabase/client-lazy";

export function NameEditor({ userId, initialName }: { userId: string; initialName: string }) {
  const [name, setName] = useState(initialName);
  const [saved, setSaved] = useState(initialName);
  const [status, setStatus] = useState<"idle" | "saving" | "error">("idle");
  const trimmed = name.trim();

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!trimmed || trimmed === saved) return;
    setStatus("saving");
    const { error } = await (await loadSupabaseBrowserClient())
      .from("profiles")
      .update({ display_name: trimmed.slice(0, 32) })
      .eq("id", userId);
    if (error) {
      setStatus("error");
      return;
    }
    setSaved(trimmed);
    setStatus("idle");
  }

  return (
    <form onSubmit={save} className="flex flex-1 flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1">
        <span className="label">Te verán como</span>
        <input
          className="field"
          value={name}
          maxLength={32}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={status === "error"}
        />
      </label>
      <button className="btn btn-ghost min-h-[42px] px-4" disabled={!trimmed || trimmed === saved || status === "saving"}>
        {status === "saving" ? "Guardando…" : "Guardar"}
      </button>
      {status === "error" && <p className="w-full text-sm text-rose-300">No se pudo guardar el nombre.</p>}
    </form>
  );
}
