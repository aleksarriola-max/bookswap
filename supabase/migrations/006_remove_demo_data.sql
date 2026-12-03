-- BookSwap 006: remove the sample listings and fictional readers created by the retired
-- school-preview seed (formerly supabase/demo_seed.sql). Safe to run more than once.
--
-- Only rows created by that seed are touched. They are identified by all of:
--   * owner ids de000000-0000-4000-8000-000000000001 … 000000000006 (fixed by the seed),
--   * book ids  db000000-0000-4000-8000-000000000001 … 000000000024,
--   * data->>'demoSeed' = 'ctrl-us-v1' and data->>'isDemo' = 'true'.
-- Fictional readers are deleted only when they have no email address (they never had a
-- login) and own nothing else afterwards. Real accounts, real listings, conversations
-- between real readers and storage objects are not changed.
begin;

create temporary table bookswap_demo_owners on commit drop as
  select ('de000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid as id from generate_series(1, 6) i;
create temporary table bookswap_demo_books on commit drop as
  select b.id from public.books b
  where b.owner_id in (select id from bookswap_demo_owners)
    and b.id::text like 'db000000-0000-4000-8000-%'
    and b.data->>'demoSeed' = 'ctrl-us-v1' and b.data->>'isDemo' = 'true';

-- Saves and passes on sample books (no foreign key, so removed explicitly).
do $$ begin
  if to_regclass('public.book_decisions') is not null then
    delete from public.book_decisions where book_id in (select id from bookswap_demo_books);
  end if;
end $$;
-- Requests on sample books (and their messages, by cascade). Migration 003 blocked new
-- ones, but projects that ran the seed earlier may have a few.
delete from public.requests where book_id in (select id from bookswap_demo_books);
-- Real readers' blocks of fictional readers.
delete from public.blocks where target_id in (select id from bookswap_demo_owners)
  or user_id in (select id from bookswap_demo_owners);
delete from public.books where id in (select id from bookswap_demo_books);

-- Fictional readers: no email, nothing left that refers to them.
delete from auth.users u
where u.id in (select id from bookswap_demo_owners)
  and coalesce(to_jsonb(u)->>'email', '') = ''
  and not exists (select 1 from public.books where owner_id = u.id)
  and not exists (select 1 from public.requests where owner_id = u.id or requester_id = u.id)
  and not exists (select 1 from public.messages where sender_id = u.id)
  and not exists (select 1 from public.wishlist where user_id = u.id)
  and not exists (select 1 from public.groups where creator_id = u.id)
  and not exists (select 1 from public.group_members where user_id = u.id)
  and not exists (select 1 from public.reports where reporter_id = u.id);

do $$
declare other integer;
begin
  select count(*) into other from public.books where data->>'isDemo' = 'true';
  if other > 0 then
    raise notice 'BookSwap 006: % other listing(s) are flagged isDemo but were not created by the seed; they were left in place (the app hides them).', other;
  end if;
end $$;
commit;

-- What is left (both should be 0).
select (select count(*) from public.books where data->>'demoSeed' = 'ctrl-us-v1') as sample_listings_left,
       (select count(*) from auth.users where id::text like 'de000000-0000-4000-8000-%') as fictional_readers_left;
