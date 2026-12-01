# Trợ lý CDN — bản doanh nghiệp

Cho phòng kinh doanh: **mỗi người chạy app Trợ lý CDN trên máy mình với nick Zalo của mình** (như bản cá nhân), công ty
có thêm phần dùng chung trên **Supabase** và **trang quản lý** chạy trên **Vercel**.

```
Máy nhân viên (app + kết nối doanh nghiệp) ──┐
Máy nhân viên …                              ├── Supabase (Postgres + đăng nhập + RLS) ── Trang quản lý (Vercel)
Máy chủ công ty …                            ──┘
```

- Tin nhắn của khách **không rời máy nhân viên**. Supabase chỉ giữ: công ty, thành viên, máy đang chạy app (đợt 1); các đợt
  sau thêm kiến thức dùng chung, số liệu theo ngày, thẻ khách để giao / chuyển, cài đặt chung.
- Vì sao không chạy cả app trên Vercel: app giữ kết nối Zalo mở liên tục và gọi AI bằng gói Claude / ChatGPT cài trên máy;
  Vercel chỉ chạy từng lượt ngắn. Thêm nữa, nhiều nick Zalo cá nhân đăng nhập từ một máy chủ dễ bị Zalo hạn chế.
- Dùng một mình thì không cần phần này.

## Đã có (đợt 1)
- Supabase: bảng công ty, thành viên (chủ công ty / quản lý / nhân viên kinh doanh), mã mời, máy đang chạy app; mọi bảng khoá
  bằng Row Level Security (`supabase/migrations/0001_nen.sql`, có test chạy trên PGlite: `src/org/rls.test.ts`).
- App trên máy: **Cài đặt → Doanh nghiệp**: dán mã kết nối, nhập email, nhập mã xác nhận gửi về email → vào công ty. App báo
  "máy còn chạy" 5 phút một lần (phiên bản, nick Zalo đang chạy). Ngắt kết nối thì về bản cá nhân, dữ liệu giữ nguyên.
- Trang quản lý (`web/`): đăng nhập bằng mã email, tạo công ty, Tổng quan (thành viên, máy đang chạy, nick đang kết nối),
  Thành viên (đổi vai, gỡ người nghỉ, tạo / thu hồi mã kết nối).

### Vai trò và quyền
| Việc | Chủ công ty | Quản lý | Nhân viên kinh doanh |
|---|---|---|---|
| Xem thành viên, máy và nick Zalo đang chạy app | ✓ | ✓ | ✓ |
| Nối app trên máy mình vào công ty | ✓ | ✓ | ✓ |
| Mời nhân viên kinh doanh (tạo mã kết nối), gỡ nhân viên, thu hồi mã | ✓ | ✓ | — |
| Mời quản lý, đổi vai Quản lý ↔ Nhân viên, gỡ quản lý | ✓ | — | — |
| Chuyển quyền chủ công ty (chủ cũ thành quản lý) | ✓ | — | — |

Luật nằm ở Postgres (RLS + quyền theo cột, `supabase/migrations/0001_nen.sql`, `0002_phan_quyen.sql`), không dựa vào giao diện:
mã mời chỉ tạo qua hàm `create_invite`, không ai sửa được dòng của chủ công ty, sửa thành viên chỉ đổi được vai, gỡ ai thì máy
của người đó biến khỏi danh sách. Người chưa đăng nhập không đọc được bảng nào.

## Đợt A — phân quyền theo nick Zalo (01/12/2026)
- Supabase: `0003_nick_quyen.sql`. Bảng `zalo_accounts` (máy báo các nick bật **Thuộc công ty**), `account_grants` (người, nick, mức `xem` / `cham` / `quan_tri`), hàm `my_grants(máy)`. Chủ máy, chủ công ty, quản lý luôn quản trị mọi nick công ty. Gỡ thành viên hoặc máy ngắt kết nối thì quyền mất theo.
- App: **Cài đặt → Doanh nghiệp → Nick Zalo thuộc công ty** (chủ máy bật cho từng nick). Màn đăng nhập có thêm **Đăng nhập bằng email công ty** khi máy đã nối công ty: nhân viên nhận mã 6 số, chỉ thấy nick được giao; mức Chỉ xem không nhắn, không duyệt nháp; Lịch gửi, Nhóm, Tính cách cần Quản trị nick; Cài đặt máy (mô hình AI, cập nhật, MKT, doanh nghiệp) chỉ chủ máy. App hỏi quyền bằng phiên của chính người đó, nhớ 60 giây. Hộp thư ghi tên nhân viên gửi tin / duyệt nháp.
- Phải dán `0003_nick_quyen.sql` vào SQL Editor trước khi bật nick thuộc công ty (không có bảng thì app báo lỗi đồng bộ).

## Đợt B — trang quản lý giao nick
- Trang **Nick Zalo**: nick thuộc công ty theo máy, giao nhân viên theo mức, đổi mức, gỡ. Trang **Thành viên** có cột nick được giao.

## Đợt C — mở nick từ xa (Cloudflare Tunnel)
- Supabase: `0004_mo_tu_xa.sql` (cột `devices.remote_url`). Chưa chạy thì app vẫn đồng bộ, chỉ thiếu nút **Mở**.
- App: **Cài đặt → Doanh nghiệp → Mở từ xa**. Bật lần đầu app tải `cloudflared` bản chính thức từ GitHub của Cloudflare (kiểm SHA256 theo ghi chú phát hành) vào `data/bin`, chạy tunnel trỏ vào `127.0.0.1:<cổng>`. App vẫn chỉ nghe trong máy, không mở cổng modem.
  - **Địa chỉ tạm** `*.trycloudflare.com`: không cần tài khoản, đổi mỗi lần chạy lại (app báo địa chỉ mới lên trang quản lý). Cloudflare giới hạn số lần xin địa chỉ tạm (lỗi 429): app thử lại giãn dần 1, 2, 5, 10, 30 phút.
  - **Địa chỉ cố định**: tạo tunnel trong Cloudflare Zero Trust (Networks → Tunnels), trỏ hostname (VD `cskh.congty.vn`) về `http://127.0.0.1:3000`, dán token + địa chỉ vào app. Nên dùng cho máy chung chạy lâu dài.
- Gia cố khi qua tunnel: không tạo được tài khoản quản trị lần đầu; chặn dò mật khẩu theo IP thật (`Cf-Connecting-Ip`); cookie `Secure`; nhật ký đăng nhập từ xa (50 lần gần nhất) ở thẻ Mở từ xa.
- Trang quản lý → Nick Zalo: nút **Mở** khi máy đang chạy và có địa chỉ.

## Phân quyền kiểu Pancake — ô quyền và khoá (01/12/2026)
- Supabase: `0005_o_quyen_khoa.sql`. `account_grants.perms` (ô quyền riêng, null = mặc định của mức, hàm `default_perms`), `members.locked`. `my_grants` trả thêm `perms`, `locked` (đổi kiểu trả về nên file tự xoá hàm cũ). Người bị khoá: `my_role` / `is_member` trả rỗng nên mọi luật chặn theo, `my_grants` trả một dòng báo khoá. Không ai khoá được chủ công ty hay tự khoá mình.
- Sáu ô: **Xem SĐT** (`so_dien_thoai`), **Xuất dữ liệu** (`xuat_du_lieu`), **Số liệu** (`so_lieu`), **Lưu CRM** (`luu_crm`), **Tính cách** (`tinh_cach`), **Lịch gửi** (`lich_gui`). Mặc định: Chỉ xem = Số liệu; Chăm khách = Xem SĐT, Số liệu, Lưu CRM; Quản trị nick = cả sáu. Chủ máy, chủ công ty, quản lý luôn đủ.
- App (`src/org/access.ts` `permFor`): mỗi đường dẫn API cần mức và có thể cần một ô. Tính cách, Lịch gửi giao riêng được cho người chỉ có mức Xem / Chăm khách. Không có ô Xem SĐT: mọi phản hồi JSON / CSV của nick đó bị che số (`src/org/mask.ts`, VD 091••••678) ngay trên máy chủ, và gửi lại số đã che (VD lưu CRM) bị từ chối để không ghi đè số thật.
- Trang quản lý → **Nick Zalo**: mỗi nick một bảng, nhóm Toàn quyền ở trên, người được giao ở dưới với mức và hàng ô tick; nút **+ Thêm mới** có 2 thẻ: thêm người trong công ty / tạo mã kết nối. **Thành viên**: nút **Khoá / Mở khoá**. Đổi quyền, khoá có hiệu lực trên máy trong khoảng một phút (app nhớ quyền 60 giây).
- Supabase `0006_bao_khoa.sql`: hàm `my_locked_orgs()` để trang quản lý báo "đang bị tạm khoá" thay vì mời tạo công ty mới.
- Giao diện trang Nick Zalo: mỗi người một dòng (mức + nút bật / tắt việc được làm thêm, bấm là lưu, có thông báo nhỏ); người toàn quyền gom một dòng; hướng dẫn mức / việc thu gọn ở đầu trang.
- Chưa chạy 0005 thì trang quản lý ẩn ô tick và nút khoá, app dùng mặc định theo mức.

Các đợt tiếp (theo kế hoạch tham khảo Pancake): chia hội thoại / xoay vòng · ca làm việc · thống kê nhân viên, nhật ký thay đổi.

Các đợt cũ còn để ngỏ: 2 kiến thức dùng chung · 3 bảng số liệu cả phòng · 4 giao / chuyển khách · 5 cài đặt dùng chung.

## Cài đặt (làm một lần)

### 1. Supabase
1. Tạo project mới (gói trả phí sẵn có dùng được). Vùng gần Việt Nam nhất: Singapore.
2. **SQL Editor** → dán lần lượt từng file trong `supabase/migrations/` theo thứ tự (`0001_nen.sql` … `0005_o_quyen_khoa.sql`) → Run.
   Dùng chung project có sẵn cũng được (không tốn thêm phí): các bảng mới tên `orgs`, `members`, `invites`, `devices` — kiểm
   trước là project chưa có bảng trùng tên.
3. **Authentication → Providers → Email**: bật Email, bật "Confirm email".
4. **Authentication → Email Templates**: app và trang quản lý đăng nhập bằng **mã 6 số**, nên thêm dòng
   `Mã đăng nhập: {{ .Token }}` vào **cả hai** mẫu **Confirm signup** (người mới) và **Magic Link** (người đã có tài khoản).
   Có thể sửa tiêu đề thành "Mã đăng nhập Trợ lý CDN".
5. (Nên) **Authentication → SMTP Settings**: nối SMTP riêng (VD Gmail Workspace, Resend) vì email mặc định của Supabase
   bị giới hạn vài thư mỗi giờ.
6. **Project Settings → API**: lấy **Project URL** và **anon public key**. Không dùng `service_role` key ở đâu cả.

### 2. Vercel
1. New Project → chọn repo GitHub `tro-ly-cdn` → **Root Directory: `org/web`** (Framework: Next.js).
2. Environment Variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (giá trị ở bước 1.6).
3. Deploy. Muốn tên miền riêng (VD `team.congty.vn`): Settings → Domains.
4. Supabase **Authentication → URL Configuration**: thêm địa chỉ trang quản lý vào **Redirect URLs** (VD `https://ten-trang.vercel.app/**`). Đăng nhập dùng mã số gửi qua email nên không cần đổi Site URL; project Supabase dùng chung với web khác thì giữ nguyên Site URL của web đó.

Cách khác, không cần nối GitHub: trong `org/web` chạy `npx vercel login`, `npx vercel link`, khai hai biến bằng `npx vercel env add <TÊN> --environment production --value <giá trị> --no-sensitive`, rồi `npx vercel deploy --prod`. File `org/web/vercel.json` báo Vercel đây là Next.js (thiếu nó thì deploy lỗi "No Output Directory named public").

### 3. Dùng
1. Chủ công ty mở trang quản lý → đăng nhập bằng email → **Tạo công ty**.
2. **Thành viên → Tạo mã kết nối** → gửi đoạn `CDN1.…` cho nhân viên.
3. Nhân viên mở app Trợ lý CDN trên máy → **Cài đặt → Doanh nghiệp** → dán mã, nhập email, nhập mã xác nhận.
4. Trang quản lý → Tổng quan: thấy máy của nhân viên và nick Zalo đang chạy.

## Chạy thử trên máy
```
cd org/web
cp .env.example .env.local   # điền URL + anon key
npm install
npm run dev                   # http://localhost:3100
```
