-- BookSwap onboarding: reading interests and guided-tour progress, saved on the account.
-- Run after 006_remove_demo_data.sql. Additive only: no tables are created or changed.
-- Both are stored inside the reader's own profiles row (readable only by that reader),
-- so they follow the account to every device. Safe to re-run.
begin;

do $$ begin
  if to_regprocedure('public.bookswap_action_v5(text,jsonb)') is null then
    alter function public.bookswap_action(text,jsonb) rename to bookswap_action_v5;
  end if;
end $$;
revoke all on function public.bookswap_action_v5(text,jsonb) from public, anon, authenticated;

create or replace function public.bookswap_action(action text, args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  ts bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  current_data jsonb; result jsonb; prefs jsonb; progress jsonb; favorites jsonb;
begin
  if actor is null then raise exception 'Sign in first.'; end if;

  if action = 'saveProfile' then
    -- Editing the name or neighborhood keeps the reader's interests and tour progress.
    select data into current_data from public.profiles where user_id = actor;
    result := public.bookswap_action_v5(action, args);
    if current_data ? 'preferences' or current_data ? 'onboarding' then
      update public.profiles
        set data = data || jsonb_strip_nulls(jsonb_build_object('preferences', current_data->'preferences', 'onboarding', current_data->'onboarding'))
        where user_id = actor returning data into result;
    end if;
    return result;

  elsif action = 'savePreferences' then
    select data into current_data from public.profiles where user_id = actor;
    if not found then raise exception 'Set up your profile first.'; end if;
    if jsonb_typeof(coalesce(args->'genres', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(args->'genres', '[]'::jsonb)) > 10
      or exists (select 1 from jsonb_array_elements(coalesce(args->'genres', '[]'::jsonb)) g
        where g.value#>>'{}' not in ('fiction','scifi','nonfiction','selfhelp','history','romance','mystery','kids','classics','other')) then
      raise exception 'Choose genres from the list.';
    end if;
    favorites := coalesce(args->'favorites', '[]'::jsonb);
    if jsonb_typeof(favorites) <> 'array' or jsonb_array_length(favorites) > 10
      or exists (select 1 from jsonb_array_elements(favorites) f where jsonb_typeof(f.value) <> 'string' or length(trim(f.value#>>'{}')) not between 1 and 100) then
      raise exception 'Add up to 10 favorite books or authors, each up to 100 characters.';
    end if;
    if coalesce(args->>'mode', '') not in ('', 'buy', 'exchange', 'both') then raise exception 'Choose buy, exchange or both.'; end if;
    prefs := jsonb_build_object(
      'genres', coalesce((select jsonb_agg(distinct g.value) from jsonb_array_elements(coalesce(args->'genres', '[]'::jsonb)) g), '[]'::jsonb),
      'openToAnything', coalesce((args->>'openToAnything')::boolean, false),
      'favorites', coalesce((select jsonb_agg(trim(f.value#>>'{}') order by f.ordinality) from jsonb_array_elements(favorites) with ordinality f), '[]'::jsonb),
      'mode', nullif(args->>'mode', ''), 'updatedAt', ts);
    progress := coalesce(current_data->'onboarding', '{}'::jsonb)
      || jsonb_build_object('questionnaire', 'completed', 'questionnaireAt', coalesce(current_data#>'{onboarding,questionnaireAt}', to_jsonb(ts)));
    update public.profiles set data = data || jsonb_build_object('preferences', prefs, 'onboarding', progress)
      where user_id = actor returning data into result;
    return result;

  elsif action = 'saveOnboarding' then
    select data into current_data from public.profiles where user_id = actor;
    if not found then raise exception 'Set up your profile first.'; end if;
    if coalesce(args->>'questionnaire', '') not in ('', 'completed', 'skipped')
      or coalesce(args->>'tour', '') not in ('', 'completed', 'dismissed') then
      raise exception 'Invalid onboarding step.';
    end if;
    progress := coalesce(current_data->'onboarding', '{}'::jsonb);
    if coalesce(args->>'questionnaire', '') <> '' then
      progress := progress || jsonb_build_object('questionnaire', args->>'questionnaire', 'questionnaireAt', ts);
    end if;
    if coalesce(args->>'tour', '') <> '' then
      progress := progress || jsonb_build_object('tour', args->>'tour', 'tourAt', ts);
    end if;
    -- The introduction is offered to existing readers once; the first offer time is kept.
    if coalesce((args->>'introOffered')::boolean, false) and not progress ? 'introOfferedAt' then
      progress := progress || jsonb_build_object('introOfferedAt', ts);
    end if;
    update public.profiles set data = data || jsonb_build_object('onboarding', progress)
      where user_id = actor returning data into result;
    return result;
  end if;

  return public.bookswap_action_v5(action, args);
end;
$$;
revoke all on function public.bookswap_action(text,jsonb) from public, anon;
grant execute on function public.bookswap_action(text,jsonb) to authenticated;
commit;
