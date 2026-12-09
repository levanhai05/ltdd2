-- =====================================================================
-- FCM PUSH: lưu token thiết bị của từng tài khoản
-- Chạy SAU 001 + 002 (Supabase > SQL Editor). Chạy lại nhiều lần vẫn an toàn.
-- =====================================================================

create table if not exists push_tokens (
  token      text primary key,
  user_id    uuid not null references profiles(id) on delete cascade,
  platform   text not null default 'android' check (platform in ('android', 'ios')),
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user_idx on push_tokens (user_id);

-- Chỉ backend (service_role) được đọc/ghi: bật RLS và không tạo policy nào.
alter table push_tokens enable row level security;
