import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DeckLibrary } from "@/components/decks/DeckLibrary";
import { Footer } from "@/components/Footer";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Mis mazos" };

export default function DecksPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 pt-6 pb-4 sm:gap-6 sm:py-12">
        <header className="flex items-center justify-between gap-3">
          <h1 className="font-display text-3xl font-bold tracking-[0.06em] text-gold-300">Mis mazos</h1>
          <Link href="/" className="btn btn-ghost px-4">
            Inicio
          </Link>
        </header>
        <Suspense fallback={<div className="panel h-64 animate-pulse" />}>
          <DecksGate />
        </Suspense>
      </main>
      <Footer />
    </div>
  );
}

async function DecksGate() {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent("/decks")}`);
  return <DeckLibrary />;
}
