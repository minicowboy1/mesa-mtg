// Formatos de mesa: solo definen layout, vida inicial y recordatorios.
// Nada de esto se impone como regla de juego.

export const FORMAT_IDS = ["commander", "two_headed_giant", "rey_torre", "duel", "free"] as const;
export type FormatId = (typeof FORMAT_IDS)[number];

export interface FormatInfo {
  id: FormatId;
  name: string;
  summary: string;
  minPlayers: number;
  maxPlayers: number;
  defaultLife: number;
  /** Vida compartida por equipo (Two-Headed Giant). */
  teamLife: boolean;
  defaultRulesNote: string;
}

export const REY_TORRE_NOTE =
  "El rey roba 1 carta extra y puede jugar 1 tierra extra. Los hechizos dirigidos y los ataques deben ir al rey si es posible, salvo que te apunten a ti o a tus permanentes. Globales afectan a todos. El rey puede apuntar a quien quiera.";

export const FORMATS: Record<FormatId, FormatInfo> = {
  commander: {
    id: "commander",
    name: "Commander / EDH",
    summary: "2 a 6 jugadores, todos contra todos, vida 40.",
    minPlayers: 2,
    maxPlayers: 6,
    defaultLife: 40,
    teamLife: false,
    defaultRulesNote: "",
  },
  two_headed_giant: {
    id: "two_headed_giant",
    name: "Two-Headed Giant",
    summary: "4 jugadores en 2 equipos, vida compartida 30.",
    minPlayers: 4,
    maxPlayers: 4,
    defaultLife: 30,
    teamLife: true,
    defaultRulesNote: "",
  },
  rey_torre: {
    id: "rey_torre",
    name: "Rey Torre",
    summary: "3 a 6 jugadores, un trono, reglas de casa.",
    minPlayers: 3,
    maxPlayers: 6,
    defaultLife: 30,
    teamLife: false,
    defaultRulesNote: REY_TORRE_NOTE,
  },
  duel: {
    id: "duel",
    name: "Duelo clásico",
    summary: "2 jugadores, vida 20.",
    minPlayers: 2,
    maxPlayers: 2,
    defaultLife: 20,
    teamLife: false,
    defaultRulesNote: "",
  },
  free: {
    id: "free",
    name: "Mesa libre",
    summary: "Sin formato, vida inicial a elegir.",
    minPlayers: 1,
    maxPlayers: 6,
    defaultLife: 20,
    teamLife: false,
    defaultRulesNote: "",
  },
};

export const MAX_SEATS = 6;

export function playersLabel(info: FormatInfo): string {
  return info.minPlayers === info.maxPlayers ? `${info.minPlayers} jugadores` : `${info.minPlayers}-${info.maxPlayers} jugadores`;
}

export function isFormatId(value: string): value is FormatId {
  return (FORMAT_IDS as readonly string[]).includes(value);
}

export function teamName(teamIndex: number): string {
  return `Equipo ${teamIndex === 0 ? "A" : "B"}`;
}

/** Aviso (no bloqueo) cuando el número de jugadores no encaja con el formato. */
export function playerCountWarning(format: FormatId, players: number): string | null {
  const info = FORMATS[format];
  if (players < info.minPlayers) {
    return `${info.name} está pensado para al menos ${info.minPlayers} jugadores.`;
  }
  if (players > info.maxPlayers) {
    return `${info.name} está pensado para ${info.maxPlayers === info.minPlayers ? "" : "hasta "}${info.maxPlayers} jugadores.`;
  }
  return null;
}
