-- Trợ lý CDN bản doanh nghiệp — đợt C: mở nick từ xa.
-- Máy bật "Mở từ xa" (Cloudflare Tunnel) báo địa chỉ https của app trên máy; trang quản lý hiện nút "Mở" tới đúng máy.
-- Địa chỉ chỉ là lối vào: ai mở cũng phải đăng nhập (email công ty hoặc mật khẩu máy), app trên máy kiểm quyền theo nick.
alter table public.devices add column if not exists remote_url text not null default '';
