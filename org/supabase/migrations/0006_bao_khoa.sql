-- Trợ lý CDN bản doanh nghiệp — người bị khoá biết mình bị khoá.
-- Luật RLS giấu dòng thành viên của người bị khoá, nên trang quản lý tưởng họ chưa có công ty và mời "Tạo công ty".
-- Hàm này chỉ trả tên các công ty đang khoá chính người hỏi (không lộ gì khác).
create or replace function public.my_locked_orgs()
returns table (org_name text)
language sql stable security definer set search_path = public as $$
  select o.name from public.members m join public.orgs o on o.id = m.org_id where m.user_id = auth.uid() and m.locked
$$;
revoke all on function public.my_locked_orgs() from public, anon;
grant execute on function public.my_locked_orgs() to authenticated;
