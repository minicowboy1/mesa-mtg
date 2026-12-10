import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { NEXT_COOKIE, safeNextPath } from "@/lib/safe-next";
import { siteOrigin } from "@/lib/site-origin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const OTP_TYPES: readonly EmailOtpType[] = ["email", "magiclink", "signup", "invite", "recovery", "email_change"];

function isOtpType(value: string | null): value is EmailOtpType {
  return value !== null && (OTP_TYPES as readonly string[]).includes(value);
}

// Destino del correo de confirmación de cuenta. Acepta las dos formas que manda Supabase:
//  - ?token_hash=...&type=signup (plantilla personalizada; funciona en otro navegador)
//  - ?code=...                   (plantilla por defecto, flujo PKCE; mismo navegador)
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const origin = siteOrigin(request);
  // request.cookies ya entrega el valor decodificado.
  const next = safeNextPath(searchParams.get("next") ?? request.cookies.get(NEXT_COOKIE)?.value);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const code = searchParams.get("code");

  const supabase = await createSupabaseServerClient();
  let failed = true;

  if (tokenHash && isOtpType(type)) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    failed = error !== null;
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    failed = error !== null;
  }

  if (failed) {
    const url = new URL("/login", origin);
    url.searchParams.set("error", "link");
    url.searchParams.set("next", next);
    return NextResponse.redirect(url);
  }
  const response = NextResponse.redirect(new URL(next, origin));
  response.cookies.delete(NEXT_COOKIE);
  return response;
}
