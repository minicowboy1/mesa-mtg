import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/lib/supabase/database.types";
import { siteOrigin } from "@/lib/site-origin";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";

// Refresca la sesión de Supabase en cada navegación y manda a /login a quien
// abra una sala sin sesión (conservando el link para volver después).
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(supabaseUrl(), supabaseAnonKey(), {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });

  // Si las Redirect URLs de Supabase no incluyen /auth/confirm, el enlace del
  // correo cae en el Site URL con ?code=…: se reenvía para completar el login.
  const code = request.nextUrl.searchParams.get("code");
  if (code && request.nextUrl.pathname !== "/auth/confirm") {
    const confirm = new URL("/auth/confirm", siteOrigin(request));
    confirm.searchParams.set("code", code);
    return NextResponse.redirect(confirm);
  }

  // No meter lógica entre createServerClient y getClaims: es lo que refresca el token.
  const { data } = await supabase.auth.getClaims();

  if (!data && request.nextUrl.pathname.startsWith("/room/")) {
    const login = new URL("/login", siteOrigin(request));
    login.searchParams.set("next", request.nextUrl.pathname);
    const redirect = NextResponse.redirect(login);
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
