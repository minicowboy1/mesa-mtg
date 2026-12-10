-- MesaMTG · El anfitrión puede expulsar a alguien de la sala.
--
--   * kick_from_room: solo el anfitrión, nunca a sí mismo. Saca a la persona
--     de su asiento (sus cartas salen de la mesa, como al levantarse) o de los
--     espectadores, y la anota en room_bans para que no pueda volver a
--     sentarse ni a mirar esa sala.
--   * readmit_to_room: el anfitrión la deja volver (borra la fila de room_bans).
--   * Ambos dejan un evento en el log (room.kicked / room.readmitted), con el
--     anfitrión como autor.
--   * La persona expulsada ya no es miembro, así que no puede leer el log...
--     salvo el evento de su propia expulsión: así su cliente se entera por
--     Realtime y le muestra que la sacaron.

create table public.room_bans (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  banned_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create index room_bans_user_idx on public.room_bans (user_id);

alter table public.room_bans enable row level security;
revoke all on public.room_bans from anon, authenticated;
grant select on public.room_bans to authenticated;

create policy "miembros ven a los expulsados"
  on public.room_bans for select to authenticated
  using (public.is_room_member(room_id));

-- Quien fue expulsado ve el evento de su expulsión (y ningún otro).
create policy "expulsado ve su expulsión"
  on public.game_events for select to authenticated
  using (
    type = 'room.kicked'
    and payload ->> 'userId' = (select auth.uid())::text
  );

create function public.kick_from_room(p_room uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room public.rooms := private.lock_room_for_member(p_room, v_uid);
  v_seated boolean;
begin
  if v_room.host_id <> v_uid then
    raise exception 'host_only' using errcode = '42501';
  end if;
  if p_user is null or p_user = v_uid then
    raise exception 'cannot_kick_self' using errcode = '22023';
  end if;

  v_seated := exists (select 1 from public.seats where room_id = p_room and user_id = p_user);

  if v_seated then
    -- Igual que leave_room: sus cartas salen de la mesa y lo ajeno que
    -- controlaba vuelve al campo de su dueño (su mazo queda guardado).
    delete from public.seats where room_id = p_room and user_id = p_user;
    update public.room_cards set controller_id = null where room_id = p_room and controller_id = p_user;
    delete from public.room_cards where room_id = p_room and owner_id = p_user;
  else
    -- Espectador (o alguien conectado que ya se fue): también queda vetado.
    delete from public.room_spectators where room_id = p_room and user_id = p_user;
  end if;

  insert into public.room_bans (room_id, user_id, banned_by)
  values (p_room, p_user, v_uid)
  on conflict (room_id, user_id) do update set banned_by = excluded.banned_by, created_at = now();

  perform private.emit(p_room, v_uid, 'room.kicked', jsonb_build_object(
    'userId', p_user,
    'seated', v_seated
  ));
end;
$$;

create function public.readmit_to_room(p_room uuid, p_user uuid)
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
  delete from public.room_bans where room_id = p_room and user_id = p_user;
  if found then
    perform private.emit(p_room, v_uid, 'room.readmitted', jsonb_build_object('userId', p_user));
  end if;
end;
$$;

-- Igual que en la Fase 1, pero rechaza a quien fue expulsado.
create or replace function public.join_room(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room public.rooms;
  v_seat smallint;
  v_team smallint;
begin
  select * into v_room from public.rooms where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'room_not_found' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.seats where room_id = v_room.id and user_id = v_uid) then
    return v_room.id;
  end if;

  if exists (select 1 from public.room_bans where room_id = v_room.id and user_id = v_uid) then
    raise exception 'banned_from_room' using errcode = '42501';
  end if;

  -- Una sala vacía vuelve al lobby y quien llega primero queda de anfitrión.
  if not exists (select 1 from public.seats where room_id = v_room.id) then
    update public.rooms set status = 'lobby', host_id = v_uid where id = v_room.id;
    if v_room.host_id <> v_uid then
      perform private.emit(v_room.id, v_uid, 'room.host_changed', jsonb_build_object('hostId', v_uid));
    end if;
  end if;

  select min(i)::smallint into v_seat
  from generate_series(0, 5) as i
  where not exists (select 1 from public.seats s where s.room_id = v_room.id and s.seat_index = i);

  if v_seat is null then
    raise exception 'room_full' using errcode = '53400';
  end if;

  v_team := private.team_for_seat(v_room.format, v_seat);

  insert into public.seats (room_id, user_id, seat_index, team_index)
  values (v_room.id, v_uid, v_seat, v_team);

  perform private.emit(v_room.id, v_uid, 'seat.joined', jsonb_build_object(
    'seatIndex', v_seat,
    'teamIndex', v_team
  ));

  return v_room.id;
end;
$$;

-- Igual que en espectadores, pero rechaza a quien fue expulsado.
create or replace function public.spectate_room(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room uuid;
begin
  select id into v_room from public.rooms where code = upper(btrim(p_code));
  if not found then
    raise exception 'room_not_found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.seats where room_id = v_room and user_id = v_uid) then
    return v_room;
  end if;
  if exists (select 1 from public.room_bans where room_id = v_room and user_id = v_uid) then
    raise exception 'banned_from_room' using errcode = '42501';
  end if;
  if (select count(*) from public.room_spectators where room_id = v_room) >= 30 then
    raise exception 'too_many_spectators' using errcode = '53400';
  end if;
  insert into public.room_spectators (room_id, user_id) values (v_room, v_uid)
  on conflict do nothing;
  return v_room;
end;
$$;

revoke all on function public.kick_from_room(uuid, uuid) from public, anon;
revoke all on function public.readmit_to_room(uuid, uuid) from public, anon;
grant execute on function public.kick_from_room(uuid, uuid) to authenticated;
grant execute on function public.readmit_to_room(uuid, uuid) to authenticated;
