-- MesaMTG · Fichas (y lista blanca completa de eventos de jugador).
-- Las fichas solo existen en el campo y no esconden nada: viven en el log
-- público como eventos de jugador. Esta versión de append_event incluye todos
-- los tipos (contadores, tapete, fichas): basta con correr esta migración.

create or replace function public.append_event(p_room uuid, p_type text, p_payload jsonb)
returns public.game_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
begin
  if p_type is null or p_type not in (
    'life.adjusted',
    'life.set',
    'turn.passed',
    'turn.set',
    'phase.set',
    'card.tapped',
    'cards.untapped_all',
    'card.transformed',
    'card.counter',
    'player.counter',
    'token.created',
    'token.removed',
    'playmat.set'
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

-- Volver al lobby (solo anfitrión): termina la partida para que cada quien
-- cambie de mazo; al empezar de nuevo, start_game reparte y baraja.
create function public.return_to_lobby(p_room uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room public.rooms := private.lock_room_for_member(p_room, v_uid);
begin
  if v_room.host_id <> v_uid then
    raise exception 'host_only' using errcode = '42501';
  end if;
  update public.rooms set status = 'lobby' where id = p_room;
  perform private.emit(p_room, v_uid, 'room.lobby', '{}'::jsonb);
end;
$$;

revoke all on function public.return_to_lobby(uuid) from public, anon;
grant execute on function public.return_to_lobby(uuid) to authenticated;
