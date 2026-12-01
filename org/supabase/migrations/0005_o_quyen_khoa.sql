-- Trợ lý CDN bản doanh nghiệp — phân quyền kiểu Pancake (đợt 1 của kế hoạch 01/12/2026).
--
-- 1. Ô quyền trên từng người, từng nick (ngoài 3 mức Xem / Chăm khách / Quản trị nick):
--      so_dien_thoai  xem số điện thoại khách (tắt thì app che số: 091•••••678)
--      xuat_du_lieu   tải file dữ liệu (CSV nhóm, xuất phân tích khách)
--      so_lieu        xem số liệu, phân tích khách, thống kê nhóm
--      luu_crm        lưu / sửa khách trong CRM
--      tinh_cach      sửa tính cách trợ lý, kiến thức, câu hỏi thường gặp
--      lich_gui       lịch gửi, chào thành viên mới, theo dõi nhóm
--    perms = null nghĩa là theo mặc định của mức (hàm default_perms). Chủ, quản lý, chủ máy luôn có đủ.
-- 2. Khoá thành viên: tạm chặn một người mà không gỡ khỏi công ty (giữ nguyên nick được giao để mở lại).
--    Người bị khoá không vào được trang quản lý, không đăng nhập app bằng email công ty.

alter table public.account_grants add column if not exists perms text[];
alter table public.account_grants drop constraint if exists account_grants_perms_valid;
alter table public.account_grants add constraint account_grants_perms_valid
  check (perms is null or perms <@ array['so_dien_thoai', 'xuat_du_lieu', 'so_lieu', 'luu_crm', 'tinh_cach', 'lich_gui']::text[]);

alter table public.members add column if not exists locked boolean not null default false;
grant update (locked) on public.members to authenticated;

-- Người bị khoá: không còn vai (mọi luật dựa trên my_role / is_member / is_manager chặn theo).
create or replace function public.my_role(p_org uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from public.members where org_id = p_org and user_id = auth.uid() and not locked
$$;

create or replace function public.is_member(p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where org_id = p_org and user_id = auth.uid() and not locked)
$$;

-- Không ai tự khoá chính mình (tránh tự nhốt quản lý ngoài cửa).
create or replace function public.members_no_self_lock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.locked and not old.locked and new.user_id = auth.uid() then raise exception 'Không tự khoá chính mình được'; end if;
  return new;
end $$;
drop trigger if exists members_no_self_lock on public.members;
create trigger members_no_self_lock before update on public.members for each row execute function public.members_no_self_lock();

create or replace function public.default_perms(p_level text) returns text[]
language sql immutable as $$
  select case p_level
    when 'quan_tri' then array['so_dien_thoai', 'xuat_du_lieu', 'so_lieu', 'luu_crm', 'tinh_cach', 'lich_gui']
    when 'cham' then array['so_dien_thoai', 'so_lieu', 'luu_crm']
    else array['so_lieu']
  end::text[]
$$;

-- Đổi kiểu trả về nên phải xoá hàm cũ trước.
drop function if exists public.my_grants(uuid);
create function public.my_grants(p_device uuid)
returns table (local_id integer, level text, perms text[], is_device_owner boolean, role text, locked boolean)
language plpgsql stable security definer set search_path = public as $$
declare v_org uuid; v_owner uuid; v_role text; v_locked boolean;
begin
  if auth.uid() is null then return; end if;
  select org_id, user_id into v_org, v_owner from public.devices where id = p_device;
  if v_org is null then return; end if;
  select m.locked into v_locked from public.members m where m.org_id = v_org and m.user_id = auth.uid();
  if v_locked is null then return; end if;
  -- Bị khoá: một dòng báo khoá để app nói rõ lý do thay vì "chưa được giao nick".
  if v_locked then
    return query select null::integer, null::text, null::text[], v_owner = auth.uid(), null::text, true;
    return;
  end if;
  v_role := public.my_role(v_org);
  if v_owner = auth.uid() or v_role in ('owner', 'manager') then
    return query select a.local_id, 'quan_tri'::text, public.default_perms('quan_tri'), v_owner = auth.uid(), v_role, false
      from public.zalo_accounts a where a.device_id = p_device;
  else
    return query select a.local_id, g.level, coalesce(g.perms, public.default_perms(g.level)), false, v_role, false
      from public.zalo_accounts a join public.account_grants g on g.account_id = a.id and g.user_id = auth.uid()
      where a.device_id = p_device;
  end if;
end $$;

revoke all on function public.my_grants(uuid) from public, anon;
grant execute on function public.my_grants(uuid), public.default_perms(text) to authenticated;
