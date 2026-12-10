"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { NEXT_COOKIE, safeNextPath } from "@/lib/safe-next";
import { loadSupabaseBrowserClient } from "@/lib/supabase/client-lazy";

const AUTH_ERRORS: [RegExp, string][] = [
  [/invalid login credentials/i, "Correo o contraseña incorrectos."],
  [/rate limit|too many/i, "Demasiados intentos. Espera unos minutos."],
  [/email not confirmed/i, "Confirma tu correo antes de entrar."],
  [/password should be at least/i, "La contraseña debe tener al menos 6 caracteres."],
  [/already registered/i, "Ese correo ya tiene cuenta. Entra con tu contraseña."],
];

function authError(message: string): string {
  return AUTH_ERRORS.find(([pattern]) => pattern.test(message))?.[1] ?? message;
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(params.get("error") === "link" ? "El enlace de confirmación no es válido o ya expiró." : null);
  const [notice, setNotice] = useState<string | null>(null);

  // Se descarga en segundo plano, ya pintada la página: el primer envío no espera.
  useEffect(() => {
    void loadSupabaseBrowserClient();
  }, []);

  const redirectTo = () => `${window.location.origin}/auth/confirm?next=${encodeURIComponent(next)}`;

  // Por si el correo de confirmación apunta a /auth/confirm sin ?next:
  // esta cookie corta recuerda a qué sala volver (mismo navegador).
  function rememberNext() {
    document.cookie = `${NEXT_COOKIE}=${encodeURIComponent(next)}; Max-Age=3600; Path=/; SameSite=Lax`;
  }

  function done() {
    router.replace(next);
    router.refresh();
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }

  const signIn = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const supabase = await loadSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) setError(authError(error.message));
      else done();
    });
  };

  const signUp = () =>
    void run(async () => {
      rememberNext();
      const supabase = await loadSupabaseBrowserClient();
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { emailRedirectTo: redirectTo() },
      });
      if (error) setError(authError(error.message));
      else if (data.session) done();
      else setNotice("Te enviamos un correo para confirmar la cuenta.");
    });

  return (
    <section className="panel flex flex-col gap-5 p-6">
      <form onSubmit={signIn} className="flex flex-col gap-4">
        <label>
          <span className="label">Correo</span>
          <input
            className="field"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label>
          <span className="label">Contraseña</span>
          <input
            className="field"
            type="password"
            autoComplete="current-password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-primary py-3" disabled={busy}>
            Entrar
          </button>
          <button
            type="button"
            className="btn btn-ghost py-3"
            disabled={busy || !email || password.length < 6}
            onClick={signUp}
          >
            Crear cuenta
          </button>
        </div>
      </form>

      {error && <p className="text-sm text-rose-300">{error}</p>}
      {notice && <p className="text-sm text-emerald-300">{notice}</p>}
    </section>
  );
}
