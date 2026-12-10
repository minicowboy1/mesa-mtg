-- MesaMTG · Acciones de jugador sin lista blanca.
--
-- Antes append_event tenía una lista de tipos permitidos y cada función nueva
-- (contadores, fichas, tapete…) exigía correr otra migración; si faltaba,
-- salía «Acción no permitida». Ahora se bloquean solo los eventos que debe
-- emitir el servidor (sentarse, configurar, repartir, robar, mover cartas
-- ocultas…), porque esos no se pueden falsificar. El resto lo valida el
-- reducer de cada cliente, que ignora lo que no entiende o no corresponde.
--
-- Es la única que hace falta correr si ves «Acción no permitida»: reemplaza a
-- las versiones anteriores de append_event.

create or replace function public.append_event(p_room uuid, p_type text, p_payload jsonb)
returns public.game_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
begin
  if p_type is null
     or p_type !~ '^[a-z_]+\.[a-z_]+$'
     or p_type ~ '^(room|seat)\.'
     or p_type in (
       'game.started',
       'deck.loaded',
       'cards.drawn',
       'library.shuffled',
       'library.peeked',
       'card.moved',
       'card.flipped',
       'mulligan.taken'
     ) then
    raise exception 'event_type_not_allowed' using errcode = '22023';
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;

  if octet_length(p_payload::text) > 8192 then
    raise exception 'payload_too_large' using errcode = '54000';
  end if;

  perform private.lock_room_for_member(p_room, v_uid);
  return private.emit(p_room, v_uid, p_type, p_payload);
end;
$$;
