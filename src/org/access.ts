/**
 * Phân quyền trong app khi nhân viên đăng nhập bằng email công ty.
 *
 * Mức trên từng nick Zalo: xem < cham < quan_tri. "may" = việc của cả máy (mô hình AI, cập nhật, MKT, doanh nghiệp,
 * thêm / xoá / đổi tên nick) — chỉ chủ máy (mật khẩu máy, hoặc email của người đã nối máy vào công ty).
 * Người đăng nhập bằng mật khẩu máy luôn toàn quyền như trước.
 */
export type Level = "xem" | "cham" | "quan_tri";
export type Need = "public" | "any" | "may" | Level;

const RANK: Record<Level, number> = { xem: 1, cham: 2, quan_tri: 3 };
export const atLeast = (have: Level | undefined, need: Level) => Boolean(have && RANK[have] >= RANK[need]);

/** Việc chăm khách (mức cham): nhắn, duyệt nháp, gắn nhãn, CRM, chăm sóc từng khách. */
const CHAM_PREFIXES = [
  "/api/zalo/conversations/",
  "/api/drafts/",
  "/api/contacts/",
  "/api/crm/",
  "/api/care/",
  "/api/notifications/",
  "/api/insight/assess",
];
/** Việc của cả máy: chỉ chủ máy. */
const MAY_PREFIXES = ["/api/engine", "/api/update", "/api/mkt", "/api/org", "/api/extract-text"];
/** Đọc mà vẫn cần quản trị nick (cài đặt riêng của nick). */
const QUAN_TRI_READS = ["/api/admin-zalo", "/api/owner-alerts", "/api/zalo/limits", "/api/zalo/call-words", "/api/insight/settings"];

/** Mức cần cho một yêu cầu. */
export function needFor(method: string, url: string): Need {
  const path = url.split("?")[0]!;
  const m = method.toUpperCase();
  if (path === "/api/status" || path === "/api/login" || path === "/api/setup" || path.startsWith("/api/auth/")) return "public";
  if (path === "/api/logout" || path === "/api/feedback" || path.startsWith("/api/feedback/")) return "any";
  if (MAY_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`))) return "may";
  if (path === "/api/accounts") return m === "GET" ? "any" : "may";
  if (path.startsWith("/api/accounts/")) return "may";
  if (m === "GET" || m === "HEAD") return QUAN_TRI_READS.some((p) => path === p || path.startsWith(`${p}/`)) ? "quan_tri" : "xem";
  if (CHAM_PREFIXES.some((p) => path.startsWith(p))) return path === "/api/crm/refresh" ? "quan_tri" : "cham";
  // Mặc định an toàn: mọi việc ghi khác (tính cách, lịch gửi, nhóm, kết nối Zalo, tạm dừng trợ lý…) cần quản trị nick.
  return "quan_tri";
}

/** Quyền của người đang dùng app. owner = toàn quyền (mật khẩu máy / chủ máy). */
export interface Access {
  owner: boolean;
  /** Nick (id trên máy) → mức. Bỏ qua khi owner. */
  levels: Map<number, Level>;
  /** Vai trong công ty (owner / manager / sales), "" nếu đăng nhập bằng mật khẩu máy. */
  role: string;
}

export const FULL_ACCESS: Access = { owner: true, levels: new Map(), role: "" };

/** Kết luận cho một yêu cầu: được làm, hay lý do bị chặn. */
export function decideAccess(access: Access, need: Need, accountId: number): { ok: true } | { ok: false; error: string } {
  if (need === "public" || need === "any" || access.owner) return { ok: true };
  if (need === "may") return { ok: false, error: "Việc này chỉ chủ máy làm được (đăng nhập bằng mật khẩu máy)" };
  const have = access.levels.get(accountId);
  if (!have) return { ok: false, error: "Bạn chưa được giao nick Zalo này" };
  if (!atLeast(have, need)) {
    return { ok: false, error: need === "cham" ? "Bạn chỉ được xem nick này, chưa được trả lời khách" : "Việc này cần quyền quản trị nick" };
  }
  return { ok: true };
}
