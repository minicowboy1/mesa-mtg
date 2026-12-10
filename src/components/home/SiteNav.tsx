import Link from "next/link";
import { FormatEmblem } from "@/components/brand/Emblems";

/** Marca: corona de comandante + nombre en capitulares. */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <Link href="/" className={`group inline-flex items-center gap-2.5 ${className}`} aria-label="MesaMTG, inicio">
      <span className="flex size-9 items-center justify-center rounded-full border border-gold-400/40 bg-gold-400/10 text-gold-300 transition group-hover:border-gold-400/70">
        <FormatEmblem format="commander" className="size-5" />
      </span>
      <span className="font-display text-xl font-bold tracking-[0.06em] text-gold-300">MesaMTG</span>
    </Link>
  );
}

export function SiteNav({ children }: { children?: React.ReactNode }) {
  return (
    <nav className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
      <Wordmark />
      <div className="flex items-center gap-2">{children}</div>
    </nav>
  );
}
