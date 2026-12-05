-- إنشاء جدول المجموعات الخاصة (Private Groups)
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  avatar_url text,
  created_by text not null,
  members text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- إضافة عمود chat_id إلى جدول الرسائل لتمييز رسائل المجموعات الخاصة (group_<id>)
alter table public.messages
  add column if not exists chat_id text;

create index if not exists idx_messages_chat_id
  on public.messages (chat_id);

-- تفعيل التحديث الفوري (Realtime) لجدول المجموعات
alter publication supabase_realtime add table public.groups;

-- سياسات الأمان (اختياري حسب إعدادات RLS في مشروعك)
alter table public.groups enable row level security;

create policy "Allow all operations on groups"
  on public.groups
  for all
  using (true)
  with check (true);
