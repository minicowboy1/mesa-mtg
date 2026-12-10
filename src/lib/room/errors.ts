const MESSAGES: Record<string, string> = {
  not_authenticated: "Tu sesión expiró. Vuelve a entrar.",
  room_not_found: "No existe una sala con ese código.",
  room_full: "La sala está llena (6 asientos).",
  too_many_spectators: "Ya hay demasiados espectadores en esta sala.",
  not_a_member: "Estás mirando: siéntate a la mesa para jugar.",
  host_only: "Solo el anfitrión puede hacer eso.",
  invalid_format: "Formato desconocido.",
  invalid_settings: "Configuración inválida.",
  invalid_starting_life: "La vida inicial debe estar entre 1 y 999.",
  invalid_seat: "Ese asiento no existe.",
  event_type_not_allowed: "Acción no permitida.",
  invalid_payload: "Acción inválida.",
  payload_too_large: "Acción demasiado grande.",
  invalid_deck: "El mazo no tiene un formato válido.",
  deck_too_large: "El mazo es demasiado grande (máx. 600 cartas).",
  no_deck: "Todavía no cargaste un mazo en esta sala.",
  library_empty: "Tu biblioteca está vacía.",
  invalid_count: "Cantidad inválida.",
  invalid_zone: "Esa carta no puede ir ahí.",
  card_not_found: "Esa carta ya no está donde creías. Se actualizó la mesa.",
  not_card_owner: "Esa carta no la puedes mover: es de otro jugador.",
  not_in_room: "Ya no estás en esta sala.",
  invalid_message: "El mensaje debe tener entre 1 y 500 caracteres.",
  too_fast: "Vas muy rápido. Espera unos segundos.",
  deck_not_found: "Ese mazo ya no está en tu cuenta.",
  deck_name_taken: "Ya tienes otro mazo con ese nombre.",
  banned_from_room: "El anfitrión te sacó de esta sala. Pídele que te deje volver.",
  cannot_kick_self: "No puedes expulsarte a ti. Usa «Salir».",
};

/** Traduce los errores de las funciones SQL (raise exception '<código>') a español. */
export function describeError(error: { message: string } | null | undefined): string {
  if (!error) return "Algo salió mal.";
  const known = MESSAGES[error.message.trim()];
  if (known) return known;
  if (/fetch|network/i.test(error.message)) return "Sin conexión. Reintenta en un momento.";
  return `Algo salió mal: ${error.message}`;
}

/** La tabla o función todavía no existe en Supabase: falta correr una migración. */
export function isMissingMigration(error: { code?: string; message: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    error.code === "42883" ||
    /could not find the (function|table)|does not exist/i.test(error.message)
  );
}
