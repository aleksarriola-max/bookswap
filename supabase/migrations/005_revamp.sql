-- BookSwap revamp: profiles, saved/passed swipes, synced reading shelf, richer listings.
-- Run after 004_marketplace.sql. Additive only: no existing rows are changed or removed.
-- Older listings keep imageDataUrl/photoUrls; the app derives seller photos from them.
-- Safe to re-run: every step checks whether it has already been applied.
begin;

-- Profile (display name + approximate neighborhood) so a second device can restore it.
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade, data jsonb not null
);
-- Swipe decisions. No foreign key to books: a saved interest must survive the listing
-- being removed or completed, so the shelf can say "no longer available".
create table if not exists public.book_decisions (
  user_id uuid not null references auth.users(id) on delete cascade, book_id uuid not null,
  data jsonb not null, primary key(user_id, book_id)
);
create table if not exists public.reading_entries (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, data jsonb not null
);
create index if not exists reading_entries_user on public.reading_entries(user_id);
alter table public.profiles enable row level security;
alter table public.book_decisions enable row level security;
alter table public.reading_entries enable row level security;
drop policy if exists read_own_profile on public.profiles;
drop policy if exists read_own_decisions on public.book_decisions;
drop policy if exists read_own_reading on public.reading_entries;
create policy read_own_profile on public.profiles for select to authenticated using (user_id = auth.uid());
create policy read_own_decisions on public.book_decisions for select to authenticated using (user_id = auth.uid());
create policy read_own_reading on public.reading_entries for select to authenticated using (user_id = auth.uid());
revoke all on public.profiles, public.book_decisions, public.reading_entries from anon, authenticated;
grant select on public.profiles, public.book_decisions, public.reading_entries to authenticated;

-- One listing per draft and owner, even if two publish requests race.
create unique index if not exists books_owner_draft on public.books(owner_id, (data->>'draftId')) where data->>'draftId' is not null;

do $$ begin
  if to_regprocedure('public.bookswap_action_v4(text,jsonb)') is null then
    alter function public.bookswap_action(text,jsonb) rename to bookswap_action_v4;
  end if;
end $$;
revoke all on function public.bookswap_action_v4(text,jsonb) from public, anon, authenticated;

create or replace function public.bookswap_action(action text, args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  ts bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  b public.books%rowtype;
  result jsonb; payload jsonb; legacy jsonb; photos jsonb; cover text; entry_id uuid; n int;
  photo_prefix text;
begin
  if actor is null then raise exception 'Sign in first.'; end if;

  if action = 'saveProfile' then
    if length(trim(coalesce(args->>'name', ''))) not between 1 and 60 then raise exception 'Enter a display name of 1–60 characters.'; end if;
    if args->>'lat' is null or args->>'lng' is null or (args->>'lat')::numeric not between -90 and 90 or (args->>'lng')::numeric not between -180 and 180 then raise exception 'Choose a valid neighborhood.'; end if;
    if length(coalesce(args->>'neighborhood', '')) > 80 then raise exception 'Neighborhood name is too long.'; end if;
    payload := jsonb_build_object('userId', actor, 'name', trim(args->>'name'),
      'lat', round((args->>'lat')::numeric, 2), 'lng', round((args->>'lng')::numeric, 2),
      'neighborhood', trim(coalesce(args->>'neighborhood', '')), 'updatedAt', ts);
    insert into public.profiles values (actor, payload || jsonb_build_object('createdAt', ts))
      on conflict (user_id) do update set data = payload || jsonb_build_object('createdAt', coalesce(public.profiles.data->'createdAt', to_jsonb(ts)));
    select data into result from public.profiles where user_id = actor;
    return result;

  elsif action = 'addBook' then
    -- A retried publish (e.g. the response was lost) returns the listing it already created.
    if coalesce(args->>'draftId', '') <> '' then
      if args->>'draftId' !~ '^[A-Za-z0-9-]{8,64}$' then raise exception 'Invalid draft.'; end if;
      -- Serialize publishes of the same draft so a double submit can't create two listings.
      perform pg_advisory_xact_lock(hashtextextended(actor::text || ':' || (args->>'draftId'), 0));
      select data into result from public.books where owner_id = actor and data->>'draftId' = args->>'draftId';
      if found then return result; end if;
    end if;
    photos := coalesce(args->'sellerPhotos', '[]'::jsonb);
    if jsonb_typeof(photos) <> 'array' or jsonb_array_length(photos) > 6 then raise exception 'Add up to six photos.'; end if;
    -- Seller photos must be this account's own uploads in the listing photo bucket.
    photo_prefix := 'https://%/storage/v1/object/public/book-covers/' || actor::text || '/%';
    if exists (select 1 from jsonb_array_elements(photos) p where jsonb_typeof(p.value) <> 'string' or p.value#>>'{}' not like photo_prefix) then
      raise exception 'Upload listing photos from this account.';
    end if;
    cover := nullif(trim(coalesce(args->>'catalogCoverUrl', '')), '');
    if cover is not null and (cover not like 'https://%' or length(cover) > 500) then raise exception 'Catalog cover must use a secure image URL.'; end if;
    if length(coalesce(args->>'description', '')) > 5000 then raise exception 'Description is too long.'; end if;
    if coalesce(args->>'descriptionSource', '') not in ('', 'catalog', 'seller') then raise exception 'Invalid description source.'; end if;
    if coalesce(args->>'catalogSource', '') not in ('', 'openlibrary', 'googlebooks') or length(coalesce(args->>'catalogId', '')) > 120 then raise exception 'Invalid catalog reference.'; end if;
    if length(coalesce(args->>'edition', '')) > 160 then raise exception 'Edition details are too long.'; end if;
    -- Earlier versions keep validating every original field; older clients stay compatible.
    legacy := (args - 'sellerPhotos' - 'catalogCoverUrl' - 'description' - 'descriptionSource' - 'catalogSource' - 'catalogId' - 'edition' - 'draftId')
      || jsonb_build_object('imageDataUrl', coalesce(photos->>0, cover),
        'photoUrls', coalesce((select jsonb_agg(p.value order by p.ordinality) from jsonb_array_elements(photos) with ordinality p where p.ordinality between 2 and 4), '[]'::jsonb));
    result := public.bookswap_action_v4('addBook', legacy);
    result := result || jsonb_build_object(
      'sellerPhotos', photos, 'catalogCoverUrl', cover,
      'description', trim(coalesce(args->>'description', '')), 'descriptionSource', coalesce(args->>'descriptionSource', ''),
      'catalogSource', coalesce(args->>'catalogSource', ''), 'catalogId', coalesce(args->>'catalogId', ''),
      'edition', trim(coalesce(args->>'edition', '')), 'draftId', nullif(args->>'draftId', ''));
    update public.books set data = result where id = (result->>'id')::uuid;
    return result;

  elsif action = 'decideBook' then
    if coalesce(args->>'decision', '') not in ('saved', 'passed') then raise exception 'Choose save or pass.'; end if;
    select * into b from public.books where id = (args->>'bookId')::uuid;
    if not found or public.contact_blocked(b.owner_id)
      or (b.data->>'groupId' is not null and b.owner_id <> actor and not exists(select 1 from public.group_members where group_id = (b.data->>'groupId')::uuid and user_id = actor))
      or coalesce(b.data->>'status', 'available') not in ('available', 'requested') then
      raise exception 'This listing is no longer available.';
    end if;
    if b.owner_id = actor then raise exception 'This is your own listing.'; end if;
    payload := jsonb_build_object('bookId', b.id, 'decision', args->>'decision', 'decidedAt', ts,
      'snapshot', jsonb_build_object('title', b.data->'title', 'author', b.data->'author', 'genre', b.data->'genre',
        'ownerName', b.data->'ownerName', 'exchangeMode', b.data->'exchangeMode', 'askPrice', b.data->'askPrice',
        'isDemo', coalesce(b.data->'isDemo', 'false'::jsonb),
        -- Seller photo first. Older listings may lead with catalog art and keep seller photos in photoUrls.
        'cover', coalesce(b.data->'sellerPhotos'->0,
          case when b.data->>'imageDataUrl' ~ '^https://(covers\.openlibrary\.org|books\.google)' then b.data->'photoUrls'->0 end,
          b.data->'imageDataUrl', b.data->'catalogCoverUrl')));
    insert into public.book_decisions values (actor, b.id, payload)
      on conflict (user_id, book_id) do update set data = excluded.data;
    return payload;

  elsif action = 'clearDecision' then
    delete from public.book_decisions where user_id = actor and book_id = (args->>'bookId')::uuid;
    return 'true'::jsonb;

  elsif action = 'clearPassed' then
    delete from public.book_decisions where user_id = actor and data->>'decision' = 'passed';
    get diagnostics n = row_count;
    return to_jsonb(n);

  elsif action = 'saveReading' then
    if length(trim(coalesce(args->>'title', ''))) not between 1 and 160 then raise exception 'Enter a book title.'; end if;
    if length(coalesce(args->>'author', '')) > 100 then raise exception 'Author is too long.'; end if;
    if coalesce(args->>'status', '') not in ('want', 'reading', 'finished') then raise exception 'Choose a reading status.'; end if;
    if coalesce(args->>'genre', 'other') not in ('fiction','scifi','nonfiction','selfhelp','history','romance','mystery','kids','classics','other') then raise exception 'Invalid genre.'; end if;
    if coalesce(args->>'pages', '0') !~ '^[0-9]{1,6}$' or coalesce(args->>'total', '0') !~ '^[0-9]{1,6}$' then raise exception 'Enter whole page numbers.'; end if;
    if coalesce((args->>'total')::int, 0) > 0 and coalesce((args->>'pages')::int, 0) > (args->>'total')::int then raise exception 'Pages read cannot exceed the total pages.'; end if;
    if length(coalesce(args->>'note', '')) > 500 then raise exception 'Note is too long.'; end if;
    if length(coalesce(args->>'cover', '')) > 500 or (coalesce(args->>'cover', '') <> '' and args->>'cover' not like 'https://%') then raise exception 'Cover must use a secure image URL.'; end if;
    entry_id := coalesce(nullif(args->>'id', '')::uuid, gen_random_uuid());
    if exists(select 1 from public.reading_entries where id = entry_id and user_id <> actor) then raise exception 'Reading entry not found.'; end if;
    payload := jsonb_build_object('id', entry_id, 'title', trim(args->>'title'), 'author', trim(coalesce(args->>'author', '')),
      'genre', coalesce(args->>'genre', 'other'), 'status', args->>'status',
      'pages', coalesce((args->>'pages')::int, 0), 'total', coalesce((args->>'total')::int, 0),
      'note', coalesce(args->>'note', ''), 'cover', nullif(args->>'cover', ''), 'updatedAt', ts);
    insert into public.reading_entries values (entry_id, actor, payload)
      on conflict (id) do update set data = excluded.data where public.reading_entries.user_id = actor;
    return payload;

  elsif action = 'removeReading' then
    delete from public.reading_entries where id = (args->>'id')::uuid and user_id = actor;
    return 'true'::jsonb;
  end if;

  return public.bookswap_action_v4(action, args);
end;
$$;
revoke all on function public.bookswap_action(text,jsonb) from public, anon;
grant execute on function public.bookswap_action(text,jsonb) to authenticated;

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['profiles', 'book_decisions', 'reading_entries'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
commit;
