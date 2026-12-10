-- Espectadores: entran a la sala sin sentarse. Ven lo mismo que cualquiera
-- que no sea dueño de las cartas (campo, cementerios, vidas, log), nunca manos
-- ni bibliotecas, y no pueden hacer acciones: todas las RPC de juego siguen
-- exigiendo asiento (private.lock_room_for_member mira solo public.seats).

create table public.room_spectators (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create index room_spectators_user_idx on public.room_spectators (user_id);

alter table public.room_spectators enable row level security;
revoke all on public.room_spectators from anon, authenticated;
grant select on public.room_spectators to authenticated;

-- Lectura: sentados o espectadores. Esto abre a los espectadores las políticas
-- de rooms, seats, game_events y el canal de presencia room:<uuid>.
create or replace function public.is_room_member(p_room uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.seats s
    where s.room_id = p_room and s.user_id = (select auth.uid())
  ) or exists (
    select 1 from public.room_spectators w
    where w.room_id = p_room and w.user_id = (select auth.uid())
  );
$$;

create policy "miembros ven a los espectadores"
  on public.room_spectators for select to authenticated
  using (public.is_room_member(room_id));

-- Mismo resultado que antes, pero is_member también cuenta a los espectadores
-- (así /room/CODE les abre la mesa en vez de la pantalla de unirse).
create or replace function public.room_preview(p_code text)
returns table (
  room_id uuid,
  code text,
  format text,
  status text,
  host_name text,
  player_count int,
  is_member boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.code, r.format, r.status, p.display_name,
         (select count(*)::int from public.seats s where s.room_id = r.id),
         public.is_room_member(r.id)
  from public.rooms r
  join public.profiles p on p.id = r.host_id
  where (select auth.uid()) is not null
    and r.code = upper(btrim(p_code));
$$;

-- Entrar a mirar. Si ya está sentado, no cambia nada.
create function public.spectate_room(p_code text)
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
  if (select count(*) from public.room_spectators where room_id = v_room) >= 30 then
    raise exception 'too_many_spectators' using errcode = '53400';
  end if;
  insert into public.room_spectators (room_id, user_id) values (v_room, v_uid)
  on conflict do nothing;
  return v_room;
end;
$$;

create function public.stop_spectating(p_room uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.room_spectators where room_id = p_room and user_id = (select auth.uid());
$$;

-- Levantarse de la mesa y quedarse mirando, en una sola transacción (así el
-- evento seat.left le llega por Realtime: ya es espectador cuando se confirma).
create function public.watch_room(p_room uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
begin
  perform public.leave_room(p_room);
  insert into public.room_spectators (room_id, user_id) values (p_room, v_uid)
  on conflict do nothing;
end;
$$;

-- Al sentarse (join_room o crear sala) deja de ser espectador.
create function private.seat_taken_clears_spectator()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.room_spectators where room_id = new.room_id and user_id = new.user_id;
  return new;
end;
$$;

create trigger seats_clear_spectator
  after insert on public.seats
  for each row execute function private.seat_taken_clears_spectator();

revoke all on function private.seat_taken_clears_spectator() from public, anon, authenticated;
revoke all on function public.spectate_room(text) from public, anon;
revoke all on function public.stop_spectating(uuid) from public, anon;
revoke all on function public.watch_room(uuid) from public, anon;
grant execute on function public.watch_room(uuid) to authenticated;
grant execute on function public.spectate_room(text) to authenticated;
grant execute on function public.stop_spectating(uuid) to authenticated;
