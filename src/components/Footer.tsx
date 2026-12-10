export function Footer({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <footer className="truncate px-3 py-1 text-center text-[10px] text-ink-muted/70">
        Datos e imágenes vía{" "}
        <a href="https://scryfall.com" target="_blank" rel="noreferrer" className="underline hover:text-ink">
          Scryfall
        </a>{" "}
        · Cartas © Wizards of the Coast · Fan content no oficial, no afiliado
      </footer>
    );
  }
  return (
    <footer className="px-4 py-6 text-center text-[11px] leading-snug text-ink-muted/80">
      Datos e imágenes de cartas vía{" "}
      <a href="https://scryfall.com" target="_blank" rel="noreferrer" className="underline hover:text-ink">
        Scryfall
      </a>
      . Cartas © Wizards of the Coast. MesaMTG es contenido de fans no oficial, permitido por la Política de
      Contenido de Fans; no está aprobado ni avalado por Wizards ni afiliado a Wizards of the Coast.
    </footer>
  );
}
