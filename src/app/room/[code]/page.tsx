import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Footer } from "@/components/Footer";
import { JoinScreen } from "@/components/room/JoinScreen";
import { RoomClient } from "@/components/room/RoomClient";
import { createSupabaseServerClient, getCurrentUser } from "@/lib/supabase/server";

export async function generateMetadata({ params }: PageProps<"/room/[code]">): Promise<Metadata> {
  const { code } = await params;
  return { title: `Sala ${code.toUpperCase()}` };
}

export default function RoomPage({ params }: PageProps<"/room/[code]">) {
  return (
    <Suspense fallback={<RoomLoading />}>
      <RoomGate params={params} />
    </Suspense>
  );
}

function RoomLoading() {
  return (
    <div className="flex min-h-dvh items-center justify-center text-ink-muted">
      <p className="animate-pulse">Acomodando la mesa…</p>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-4 py-10">{children}</main>
      <Footer />
    </div>
  );
}

async function RoomGate({ params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/room/${code}`)}`);

  const supabase = await createSupabaseServerClient();
  // El nombre del perfil no depende de la sala: se pide a la vez que la vista previa.
  const [{ data: preview }, { data: profile }] = await Promise.all([
    supabase.rpc("room_preview", { p_code: code }),
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
  ]);
  const room = preview?.[0];

  if (!room) {
    return (
      <Centered>
        <section className="panel flex flex-col items-center gap-4 p-8 text-center">
          <p className="text-lg">
            No encontramos la sala <span className="font-mono text-gold-300">{code}</span>.
          </p>
          <Link href="/" className="btn btn-primary">
            Volver al inicio
          </Link>
        </section>
      </Centered>
    );
  }

  if (!room.is_member) {
    return (
      <Centered>
        <JoinScreen
          code={room.code}
          format={room.format}
          hostName={room.host_name}
          playerCount={room.player_count}
          playing={room.status === "playing"}
        />
      </Centered>
    );
  }

  return (
    <RoomClient roomId={room.room_id} code={room.code} me={{ id: user.id, name: profile?.display_name ?? "Jugador" }} />
  );
}
