-- Mazos guardados en la cuenta. Sobreviven a la sala: cada quien ve solo los suyos.
-- La sala sigue usando public.decks; esto es la biblioteca personal.

create table public.user_decks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  format text not null default '' check (char_length(format) <= 40),
  source text not null check (source in ('moxfield', 'list')),
  source_ref text not null default '' check (char_length(source_ref) <= 200),
  command_label text not null default '' check (char_length(command_label) <= 240),
  cards jsonb not null check (jsonb_typeof(cards) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index user_decks_owner_name_idx on public.user_decks (user_id, lower(name));
create index user_decks_owner_updated_idx on public.user_decks (user_id, updated_at desc);

alter table public.user_decks enable row level security;

create policy "cada quien lee sus mazos guardados"
  on public.user_decks for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.user_decks from anon;
revoke insert, update, delete, truncate on public.user_decks from authenticated;
grant select on public.user_decks to authenticated;

-- Guarda o actualiza un mazo de la cuenta (mismo nombre = el mismo mazo).
create function public.save_user_deck(
  p_name text,
  p_format text,
  p_source text,
  p_source_ref text,
  p_command_label text,
  p_cards jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_name text := left(coalesce(nullif(btrim(p_name), ''), 'Mazo sin nombre'), 120);
  v_id uuid;
begin
  if p_source is null or p_source not in ('moxfield', 'list') then
    raise exception 'invalid_deck' using errcode = '22023';
  end if;
  perform private.validate_deck_cards(p_cards);

  insert into public.user_decks (user_id, name, format, source, source_ref, command_label, cards, updated_at)
  values (
    v_uid,
    v_name,
    left(coalesce(p_format, ''), 40),
    p_source,
    left(coalesce(p_source_ref, ''), 200),
    left(coalesce(p_command_label, ''), 240),
    p_cards,
    now()
  )
  on conflict (user_id, lower(name)) do update
  set format = excluded.format,
      source = excluded.source,
      source_ref = excluded.source_ref,
      command_label = excluded.command_label,
      cards = excluded.cards,
      updated_at = now()
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.save_user_deck(text, text, text, text, text, jsonb) from public, anon;
grant execute on function public.save_user_deck(text, text, text, text, text, jsonb) to authenticated;
