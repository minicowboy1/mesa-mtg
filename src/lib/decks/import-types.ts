import type { Json } from "@/lib/supabase/database.types";

// Respuesta de POST /api/decks/import.

export type ImportErrorCode =
  | "unauthorized"
  | "invalid_request"
  | "not_a_member"
  | "empty_deck"
  | "deck_too_large"
  | "scryfall_unavailable"
  | "server_config"
  | "save_failed";

export interface ImportSuccess {
  ok: true;
  deck: {
    name: string;
    format: string;
    main: number;
    sideboard: number;
    command: string[];
    saved: boolean;
    /** Por qué no se guardó en la cuenta, si falló. */
    accountError?: string;
  };
  warnings: string[];
  events: Json[];
}

// Respuesta de POST/PATCH /api/decks/library («Mis mazos»).

export interface LibrarySaveSuccess {
  ok: true;
  deck: { id: string; name: string; main: number; sideboard: number; command: string[] };
  warnings: string[];
}

export type LibraryErrorCode = ImportErrorCode | "deck_not_found" | "deck_name_taken" | "missing_migration";

export interface LibraryFailure {
  ok: false;
  code: LibraryErrorCode;
  message: string;
}

export interface ImportFailure {
  ok: false;
  code: ImportErrorCode;
  message: string;
}
