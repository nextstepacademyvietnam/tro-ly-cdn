-- Trợ lý CDN bản doanh nghiệp — đợt A: nick Zalo thuộc công ty và quyền theo từng nick.
--
-- Mỗi máy (devices) báo các nick Zalo đang chạy mà chủ máy đã bật "thuộc công ty". Chủ / quản lý công ty giao cho thành viên
-- một trong 3 mức trên từng nick:
--   xem       đọc hội thoại, số liệu
--   cham      + trả lời khách, duyệt nháp, gắn nhãn, lưu CRM
--   quan_tri  + tính cách, lịch gửi, nhóm, kết nối Zalo của nick
-- Chủ máy, chủ công ty, quản lý luôn có quan_tri trên nick công ty (không cần dòng giao quyền).
-- App trên máy hỏi quyền của người đang đăng nhập qua hàm my_grants(máy) bằng chính phiên của người đó.

create table public.zalo_accounts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  device_id uuid not null references public.devices (id) on delete cascade,
  local_id integer not null,
  zalo_uid text not null default '',
  name text not null default '',
  state text not null default '',
  updated_at timestamptz not null default now(),
  unique (device_id, local_id)
);
create index zalo_accounts_org on public.zalo_accounts (org_id);

create table public.account_grants (
  account_id uuid not null references public.zalo_accounts (id) on delete cascade,
  org_id uuid not null,
  user_id uuid not null,
  level text not null check (level in ('xem', 'cham', 'quan_tri')),
  granted_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (account_id, user_id),
  -- Gỡ thành viên khỏi công ty → quyền của họ mất theo.
  foreign key (org_id, user_id) references public.members (org_id, user_id) on delete cascade
);
create index account_grants_user on public.account_grants (user_id);

-- Máy này có phải của người đang đăng nhập không.
create or replace function public.owns_device(p_device uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.devices where id = p_device and user_id = auth.uid())
$$;

alter table public.zalo_accounts enable row level security;
alter table public.account_grants enable row level security;

-- Thành viên thấy nick của công ty mình (để biết nick nào ở máy nào). Chỉ máy của chính mình mới ghi / xoá nick của máy đó.
create policy zalo_accounts_read on public.zalo_accounts for select using (public.is_member(org_id));
create policy zalo_accounts_insert on public.zalo_accounts for insert
  with check (public.owns_device(device_id) and exists (select 1 from public.devices d where d.id = device_id and d.org_id = zalo_accounts.org_id));
create policy zalo_accounts_update on public.zalo_accounts for update
  using (public.owns_device(device_id))
  with check (public.owns_device(device_id) and exists (select 1 from public.devices d where d.id = device_id and d.org_id = zalo_accounts.org_id));
create policy zalo_accounts_delete on public.zalo_accounts for delete using (public.owns_device(device_id) or public.is_manager(org_id));

-- Quyền: chủ / quản lý thấy hết; mỗi người thấy quyền của mình; chủ máy thấy ai được vào nick trên máy mình.
create policy account_grants_read on public.account_grants for select using (
  public.is_manager(org_id)
  or user_id = auth.uid()
  or exists (select 1 from public.zalo_accounts a where a.id = account_id and public.owns_device(a.device_id))
);
-- Chỉ chủ / quản lý giao, đổi, gỡ quyền; nick phải thuộc đúng công ty đó.
create policy account_grants_write on public.account_grants for insert
  with check (public.is_manager(org_id) and exists (select 1 from public.zalo_accounts a where a.id = account_id and a.org_id = account_grants.org_id));
create policy account_grants_update on public.account_grants for update
  using (public.is_manager(org_id))
  with check (public.is_manager(org_id) and exists (select 1 from public.zalo_accounts a where a.id = account_id and a.org_id = account_grants.org_id));
create policy account_grants_delete on public.account_grants for delete using (public.is_manager(org_id));

-- Quyền của người đang đăng nhập trên các nick của một máy (app trên máy gọi bằng phiên của người vào).
-- Trả mỗi nick công ty một dòng: local_id trên máy, mức quyền. Không có quyền thì không có dòng.
-- is_device_owner = người này là chủ máy (được cả việc của máy: mô hình AI, cập nhật…).
create or replace function public.my_grants(p_device uuid)
returns table (local_id integer, level text, is_device_owner boolean, role text)
language plpgsql stable security definer set search_path = public as $$
declare v_org uuid; v_owner uuid; v_role text;
begin
  if auth.uid() is null then return; end if;
  select org_id, user_id into v_org, v_owner from public.devices where id = p_device;
  if v_org is null then return; end if;
  v_role := public.my_role(v_org);
  if v_role is null then return; end if;
  if v_owner = auth.uid() or v_role in ('owner', 'manager') then
    return query select a.local_id, 'quan_tri'::text, v_owner = auth.uid(), v_role from public.zalo_accounts a where a.device_id = p_device;
  else
    return query select a.local_id, g.level, false, v_role
      from public.zalo_accounts a join public.account_grants g on g.account_id = a.id and g.user_id = auth.uid()
      where a.device_id = p_device;
  end if;
end $$;

revoke all on function public.my_grants(uuid), public.owns_device(uuid) from public, anon;
grant execute on function public.my_grants(uuid), public.owns_device(uuid) to authenticated;
grant select, insert, update, delete on public.zalo_accounts, public.account_grants to authenticated;
revoke all on public.zalo_accounts, public.account_grants from anon;
