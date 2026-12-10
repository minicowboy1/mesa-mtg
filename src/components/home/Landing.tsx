import { ArrowRight } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { HeroCanvas, HeroMotion, MotionToggle } from "./HeroCanvas";
import { JoinRoomForm } from "./JoinRoomForm";
import { SiteNav } from "./SiteNav";

/** Portada para quien no ha entrado: una sola pantalla, la mesa animada de fondo. */
export function Landing() {
  return (
    <HeroMotion>
      <main className="relative isolate flex min-h-[100dvh] flex-col overflow-hidden">
        <div className="hero-glow absolute inset-0 -z-10" aria-hidden />
        <div className="fade-in absolute inset-0 -z-10">
          <HeroCanvas />
        </div>
        <div
          className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_top,var(--color-felt-950)_8%,transparent_55%)] lg:bg-[linear-gradient(to_right,var(--color-felt-950)_12%,transparent_58%)]"
          aria-hidden
        />

        <SiteNav>
          <MotionToggle />
          <Link href="/login" className="btn btn-ghost min-h-10 px-4 backdrop-blur">
            Entrar
          </Link>
        </SiteNav>

        <div className="pointer-events-none mx-auto flex w-full max-w-6xl flex-1 flex-col justify-end px-4 pb-10 sm:px-6 lg:justify-center lg:pb-24">
          <div className="pointer-events-auto flex max-w-xl flex-col gap-7">
            <h1 className="rise-in font-display text-5xl leading-[1.02] font-bold text-ink drop-shadow-[0_4px_24px_rgb(0_0_0/0.7)] sm:text-6xl lg:text-7xl">
              Magic con <span className="shimmer-gold whitespace-nowrap">tus amigos.</span>
            </h1>
            <div className="rise-in flex flex-col gap-4 [animation-delay:150ms] sm:flex-row sm:items-center">
              <Link href="/login" className="btn btn-primary btn-glow min-h-13 gap-2 px-8 text-base">
                Crear mesa
                <ArrowRight size={18} weight="bold" />
              </Link>
              <div className="w-full sm:max-w-[270px]">
                <JoinRoomForm submitLabel="Unirme" />
              </div>
            </div>
          </div>
        </div>
      </main>
    </HeroMotion>
  );
}
