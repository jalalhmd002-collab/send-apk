begin;

alter table public.members
  add column if not exists email text,
  add column if not exists username text;

create unique index if not exists messenger_members_phone_idx on public.members (phone);
create unique index if not exists messenger_members_email_idx on public.members (lower(email))
  where email is not null and email <> '';
create unique index if not exists messenger_members_username_idx on public.members (lower(username))
  where username is not null and username <> '';

create table public.contacts (
  user_id text not null references public.members (phone) on update cascade on delete cascade,
  contact_id text not null references public.members (phone) on update cascade on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, contact_id),
  check (user_id <> contact_id)
);
create index contacts_contact_id_idx on public.contacts (contact_id);

create schema if not exists messenger_private;
create table messenger_private.sessions (
  token uuid primary key default gen_random_uuid(),
  user_id text not null references public.members (phone) on update cascade on delete cascade,
  expires_at timestamptz not null default now() + interval '30 days'
);
create index messenger_sessions_user_id_idx on messenger_private.sessions (user_id);

alter table public.contacts enable row level security;
revoke all on public.contacts, public.members from public, anon, authenticated;
grant select on public.members to service_role;
revoke all on schema messenger_private from public, anon, authenticated;

-- The existing phone/password login uses the anon PostgREST role. The RPCs derive
-- the real caller from an opaque token instead of accepting an owner from the client.
create function messenger_private.owner(p_session uuid)
returns text language sql stable set search_path = '' as $$
  select s.user_id
  from messenger_private.sessions s
  join public.members m on m.phone = s.user_id
  where s.token = p_session and s.expires_at > now() and not coalesce(m.is_suspended, false);
$$;

create function messenger_private.require_owner(p_session uuid, p_admin boolean default false)
returns text language plpgsql stable set search_path = '' as $$
declare v_owner text := messenger_private.owner(p_session);
begin
  if v_owner is null then
    raise sqlstate 'PT401' using message = 'Sign in again';
  end if;
  if p_admin and not exists (
    select 1 from public.members m where m.phone = v_owner and m.role = 'admin'
  ) then
    raise sqlstate 'PT403' using message = 'Administrator access required';
  end if;
  return v_owner;
end;
$$;

create function messenger_private.profile(m public.members)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'phone', m.phone, 'name', m.name, 'avatar_url', m.avatar_url, 'role', m.role,
    'status_text', m.status_text, 'is_suspended', m.is_suspended,
    'created_at', m.created_at, 'username', m.username
  );
$$;

create function public.messenger_login(p_phone text, p_password text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_member public.members; v_session uuid;
begin
  select * into v_member from public.members where phone = p_phone and password = p_password;
  if not found then return null; end if;
  if v_member.is_suspended then return jsonb_build_object('suspended', true); end if;
  delete from messenger_private.sessions where user_id = v_member.phone and expires_at <= now();
  insert into messenger_private.sessions (user_id) values (v_member.phone) returning token into v_session;
  return jsonb_build_object('session', v_session, 'user', messenger_private.profile(v_member));
end;
$$;

create function public.messenger_contacts(p_session uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user', messenger_private.profile(owner_member),
    'contacts', coalesce((
      select jsonb_agg(messenger_private.profile(m) order by c.created_at, c.contact_id)
      from public.contacts c join public.members m on m.phone = c.contact_id
      where c.user_id = owner_member.phone and not coalesce(m.is_suspended, false)
    ), '[]'::jsonb)
  )
  from public.members owner_member where owner_member.phone = messenger_private.require_owner(p_session);
$$;

create function public.messenger_add_contact(p_session uuid, p_identifier text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_owner text := messenger_private.require_owner(p_session);
  v_query text := trim(p_identifier);
  v_matches text[];
  v_contact public.members;
  v_added boolean;
begin
  if v_query is null or char_length(v_query) not between 1 and 254 then
    raise sqlstate 'PT400' using message = 'Invalid identifier';
  end if;
  select array_agg(m.phone) into v_matches
  from public.members m
  where not coalesce(m.is_suspended, false) and (
    m.phone = regexp_replace(v_query, '[[:space:]]+', '', 'g')
    or (m.email <> '' and lower(m.email) = lower(v_query))
    or (m.username <> '' and lower(m.username) = lower(v_query))
  );
  if v_matches is null then return jsonb_build_object('result', 'not_found'); end if;
  if cardinality(v_matches) > 1 then return jsonb_build_object('result', 'ambiguous'); end if;
  if v_matches[1] = v_owner then return jsonb_build_object('result', 'self'); end if;
  select * into v_contact from public.members where phone = v_matches[1];
  insert into public.contacts (user_id, contact_id) values (v_owner, v_contact.phone)
    on conflict do nothing;
  v_added := found;
  return jsonb_build_object(
    'result', case when v_added then 'added' else 'exists' end,
    'contact', messenger_private.profile(v_contact)
  );
end;
$$;

create function public.messenger_admin_members(p_session uuid, p_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform messenger_private.require_owner(p_session, true);
  return coalesce((
    select jsonb_agg(
      messenger_private.profile(m.member) || jsonb_build_object('email', m.email) order by m.created_at, m.phone
    )
    from (
      select member, email, created_at, phone from public.members member
      order by created_at, phone offset greatest(0, p_offset) limit 500
    ) m
  ), '[]'::jsonb);
end;
$$;

create function public.messenger_admin_save_member(
  p_session uuid, p_previous_phone text, p_phone text, p_name text, p_role text,
  p_password text, p_email text, p_username text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_role public.members.role%type;
begin
  perform messenger_private.require_owner(p_session, true);
  if p_role is null or p_role not in ('admin', 'member')
    or nullif(trim(p_phone), '') is null or nullif(trim(p_name), '') is null then
    raise sqlstate 'PT400' using message = 'Invalid member details';
  end if;
  v_role := p_role;
  if p_previous_phone is null then
    if nullif(p_password, '') is null then
      raise sqlstate 'PT400' using message = 'Password required';
    end if;
    insert into public.members (phone, name, role, password, email, username, is_suspended)
    values (p_phone, p_name, v_role, p_password, nullif(trim(p_email), ''), nullif(trim(p_username), ''), false);
  else
    update public.members
    set phone = p_phone, name = p_name, role = v_role, password = coalesce(nullif(p_password, ''), password),
        email = nullif(trim(p_email), ''), username = nullif(trim(p_username), '')
    where phone = p_previous_phone;
  end if;
  return found;
end;
$$;

create function public.messenger_admin_member_action(p_session uuid, p_phone text, p_action text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_owner text := messenger_private.require_owner(p_session, true);
begin
  if p_phone = v_owner then raise sqlstate 'PT403' using message = 'Cannot suspend or delete your own account'; end if;
  if p_action = 'delete' then
    delete from public.members where phone = p_phone;
  elsif p_action in ('suspend', 'restore') then
    update public.members set is_suspended = (p_action = 'suspend') where phone = p_phone;
  else
    raise sqlstate 'PT400' using message = 'Invalid member action';
  end if;
  return found;
end;
$$;

create function public.messenger_save_profile(p_session uuid, p_name text, p_status text, p_password text, p_avatar text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_owner text := messenger_private.require_owner(p_session);
begin
  update public.members
  set name = coalesce(nullif(trim(p_name), ''), name), status_text = coalesce(left(p_status, 60), status_text),
      password = coalesce(nullif(p_password, ''), password), avatar_url = coalesce(p_avatar, avatar_url)
  where phone = v_owner;
end;
$$;

create function public.messenger_register_push(p_session uuid, p_token text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_owner text := messenger_private.require_owner(p_session);
begin
  update public.members set fcm_token = p_token
  where phone = v_owner and fcm_token is distinct from p_token;
end;
$$;

create function public.messenger_logout(p_session uuid, p_device_token text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_user text;
begin
  delete from messenger_private.sessions where token = p_session returning user_id into v_user;
  update public.members set fcm_token = null where phone = v_user and fcm_token = p_device_token;
end;
$$;

create function public.messenger_public_push_tokens(p_session uuid)
returns text[] language plpgsql stable security definer set search_path = '' as $$
declare v_owner text := messenger_private.require_owner(p_session);
begin
  return array(
    select distinct fcm_token from public.members
    where phone <> v_owner and not coalesce(is_suspended, false) and fcm_token is not null and fcm_token <> ''
  );
end;
$$;

revoke execute on function public.messenger_login(text, text), public.messenger_contacts(uuid),
  public.messenger_add_contact(uuid, text), public.messenger_admin_members(uuid, integer),
  public.messenger_admin_save_member(uuid, text, text, text, text, text, text, text),
  public.messenger_admin_member_action(uuid, text, text), public.messenger_save_profile(uuid, text, text, text, text),
  public.messenger_register_push(uuid, text), public.messenger_logout(uuid, text)
  from public, anon, authenticated;
grant execute on function public.messenger_login(text, text), public.messenger_contacts(uuid),
  public.messenger_add_contact(uuid, text), public.messenger_admin_members(uuid, integer),
  public.messenger_admin_save_member(uuid, text, text, text, text, text, text, text),
  public.messenger_admin_member_action(uuid, text, text), public.messenger_save_profile(uuid, text, text, text, text),
  public.messenger_register_push(uuid, text), public.messenger_logout(uuid, text)
  to anon, authenticated;

revoke execute on function public.messenger_public_push_tokens(uuid) from public, anon, authenticated;
grant execute on function public.messenger_public_push_tokens(uuid) to service_role;

commit;
