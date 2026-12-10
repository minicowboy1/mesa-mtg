import { Suspense } from "react";
import { Footer } from "@/components/Footer";
import { Landing } from "@/components/home/Landing";
import { Lobby } from "@/components/home/Lobby";
import { SiteNav } from "@/components/home/SiteNav";
import { isMissingMigration } from "@/lib/room/errors";
import { createSupabaseServerClient, getCurrentUser } from "@/lib/supabase/server";

export default function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <Suspense fallback={<HomeSkeleton />}>
        <HomeContent />
      </Suspense>
      <Footer />
    </div>
  );
}

function HomeSkeleton() {
  return (
    <>
      <SiteNav />
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-4 pt-10 sm:px-6">
        <div className="h-12 w-2/3 max-w-xl animate-pulse rounded-xl bg-white/5" />
        <div className="h-6 w-1/2 max-w-md animate-pulse rounded-lg bg-white/5" />
        <div className="mt-6 h-72 animate-pulse rounded-2xl bg-white/5" />
      </div>
    </>
  );
}

async function HomeContent() {
  const user = await getCurrentUser();
  if (!user) return <Landing />;

  const supabase = await createSupabaseServerClient();
  const [{ data: profile }, { data: rooms }, { data: decks, error: decksError }] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    supabase
      .from("rooms")
      .select("id, code, format, status, created_at")
      .neq("status", "finished")
      .order("created_at", { ascending: false })
      .limit(8),
    supabase.from("user_decks").select("id, name, command_label").order("updated_at", { ascending: false }).limit(5),
  ]);

  return (
    <Lobby
      userId={user.id}
      displayName={profile?.display_name ?? ""}
      rooms={rooms ?? []}
      decks={decks ?? []}
      decksError={decksError ? (isMissingMigration(decksError) ? "missing" : "error") : null}
    />
  );
}
