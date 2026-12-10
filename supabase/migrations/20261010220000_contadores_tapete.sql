-- Contadores de carta, veneno, energía y tapete. Misma función, lista blanca más larga.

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
    'playmat.set'
  ) then
    raise exception 'event_type_not_allowed' using errcode = '22023';
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;

  if octet_length(p_payload::text) > 4096 then
    raise exception 'payload_too_large' using errcode = '54000';
  end if;

  perform private.lock_room_for_member(p_room, v_uid);
  return private.emit(p_room, v_uid, p_type, p_payload);
end;
$$;
