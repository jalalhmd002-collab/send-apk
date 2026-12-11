begin;

alter table public.messages add column if not exists edited_at timestamptz;

create function public.messenger_edit_message(
  p_session uuid, p_message_id text, p_expected_content text, p_content text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_owner text := messenger_private.require_owner(p_session);
  v_id public.messages.id%type := p_message_id;
  v_message public.messages;
begin
  if p_content is null or p_content !~ '[^[:space:]]' then
    raise sqlstate 'PT400' using message = 'Message text is required';
  end if;

  update public.messages m
  set content = p_content,
      edited_at = case when m.content is distinct from p_content then clock_timestamp() else m.edited_at end
  where m.id = v_id and m.sender_phone = v_owner
    and not coalesce((to_jsonb(m)->>'is_deleted')::boolean, false)
    and coalesce(m.media_url, '') = ''
    and coalesce(m.media_type, '') = ''
    and m.content ~ '[^[:space:]]'
    and m.content = p_expected_content
    and not coalesce(to_jsonb(m.deleted_by) ? v_owner, false)
  returning m.* into v_message;

  if not found then
    raise sqlstate 'PT409' using message = 'Message is no longer editable with this text';
  end if;

  return jsonb_build_object('content', v_message.content, 'edited_at', v_message.edited_at);
end;
$$;

revoke execute on function public.messenger_edit_message(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.messenger_edit_message(uuid, text, text, text) to anon, authenticated;

-- The app's other message updates, such as read receipts and reactions, still use PostgREST.
create function messenger_private.guard_message_edit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user not in ('anon', 'authenticated') then return new; end if;
  if tg_op = 'INSERT' then
    if new.edited_at is not null then
      raise insufficient_privilege using message = 'Edited timestamp is set by the server';
    end if;
  elsif new.content is distinct from old.content or new.edited_at is distinct from old.edited_at
     or new.sender_phone is distinct from old.sender_phone then
    raise insufficient_privilege using message = 'Use the message editing function';
  end if;
  return new;
end;
$$;

create trigger guard_message_edit
  before insert or update of content, edited_at, sender_phone on public.messages
  for each row execute function messenger_private.guard_message_edit();

commit;
