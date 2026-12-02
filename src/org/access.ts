/**
 * Phân quyền trong app khi nhân viên đăng nhập bằng email công ty.
 *
 * Mức trên từng nick Zalo: xem < cham < quan_tri. "may" = việc của cả máy (mô hình AI, cập nhật, MKT, doanh nghiệp,
 * thêm / xoá / đổi tên nick) — chỉ chủ máy (mật khẩu máy, hoặc email của người đã nối máy vào công ty).
 * Người đăng nhập bằng mật khẩu máy luôn toàn quyền như trước.
 */
export type Level = "xem" | "cham" | "quan_tri";
/** quan_ly = chủ máy, chủ công ty hoặc quản lý (VD trang Trợ lý nhân sự). */
export type Need = "public" | "any" | "may" | "quan_ly" | Level;

/**
 * Ô quyền trên từng người, từng nick (giống ô tick của Pancake), đi kèm mức. Mặc định theo mức (default_perms trên
 * Supabase); chủ / quản lý công ty, chủ máy có đủ.
 */
export const PERMS = ["so_dien_thoai", "xuat_du_lieu", "so_lieu", "luu_crm", "tinh_cach", "lich_gui"] as const;
export type Perm = (typeof PERMS)[number];
export const DEFAULT_PERMS: Record<Level, Perm[]> = {
  xem: ["so_lieu"],
  cham: ["so_dien_thoai", "so_lieu", "luu_crm"],
  quan_tri: [...PERMS],
};
const PERM_DENIED: Record<Perm, string> = {
  so_dien_thoai: "Bạn chưa được xem số điện thoại khách trên nick này",
  xuat_du_lieu: "Bạn chưa được tải dữ liệu của nick này",
  so_lieu: "Bạn chưa được xem số liệu của nick này",
  luu_crm: "Bạn chưa được lưu khách vào CRM trên nick này",
  tinh_cach: "Bạn chưa được sửa tính cách trợ lý của nick này",
  lich_gui: "Bạn chưa được làm lịch gửi, chào thành viên trên nick này",
};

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

const isWrite = (m: string) => m !== "GET" && m !== "HEAD";
const under = (path: string, p: string) => path === p || path.startsWith(`${p}/`);

/** Ô quyền cần cho một yêu cầu (ngoài mức), null nếu không cần ô nào. */
export function permFor(method: string, url: string): Perm | null {
  const path = url.split("?")[0]!;
  const m = method.toUpperCase();
  if (m === "GET" && (path === "/api/insight/export" || /^\/api\/groups\/[^/]+\/events\.csv$/.test(path))) return "xuat_du_lieu";
  if (m === "GET" && (path === "/api/insight" || path.startsWith("/api/insight/topics/") || /^\/api\/groups\/[^/]+\/stats$/.test(path))) return "so_lieu";
  if (isWrite(m) && path.startsWith("/api/crm/") && path !== "/api/crm/refresh") return "luu_crm";
  if (isWrite(m) && (under(path, "/api/profiles") || under(path, "/api/profile-files") || /^\/api\/groups\/[^/]+\/persona$/.test(path))) return "tinh_cach";
  if (
    (isWrite(m) && (under(path, "/api/schedules") || under(path, "/api/schedule-runs") || /^\/api\/groups\/[^/]+\/(welcome|track|reconcile)(\/|$)/.test(path))) ||
    (m === "GET" && path === "/api/groups/scan")
  )
    return "lich_gui";
  return null;
}

/** Mức cần cho một yêu cầu. */
export function needFor(method: string, url: string): Need {
  const path = url.split("?")[0]!;
  const m = method.toUpperCase();
  if (path === "/api/status" || path === "/api/login" || path === "/api/setup" || path.startsWith("/api/auth/")) return "public";
  if (path === "/api/logout" || path === "/api/feedback" || path.startsWith("/api/feedback/")) return "any";
  if (MAY_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`))) return "may";
  if (path === "/api/agent" || path.startsWith("/api/agent/") || path === "/api/tasks" || path.startsWith("/api/tasks/")) return "quan_ly";
  if (path === "/api/accounts") return m === "GET" ? "any" : "may";
  if (path.startsWith("/api/accounts/")) return "may";
  if (m === "GET" || m === "HEAD") return QUAN_TRI_READS.some((p) => path === p || path.startsWith(`${p}/`)) ? "quan_tri" : "xem";
  if (CHAM_PREFIXES.some((p) => path.startsWith(p))) return path === "/api/crm/refresh" ? "quan_tri" : "cham";
  // Tính cách, lịch gửi: ô quyền quyết định (quản lý có thể giao riêng cho người chỉ có mức Xem / Chăm khách).
  const perm = permFor(m, path);
  if (perm === "tinh_cach" || perm === "lich_gui") return "xem";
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
  /** Nick → ô quyền. Thiếu nick trong map: theo mặc định của mức. */
  perms?: Map<number, Set<Perm>>;
  /** Quản lý đã khoá người này (không dùng được nick nào). */
  locked?: boolean;
}

export const FULL_ACCESS: Access = { owner: true, levels: new Map(), role: "" };
export const NO_ACCESS: Access = { owner: false, levels: new Map(), role: "" };

/** Người này có ô quyền này trên nick này không. */
export function hasPerm(access: Access, accountId: number, perm: Perm): boolean {
  if (access.owner) return true;
  const level = access.levels.get(accountId);
  if (!level) return false;
  const set = access.perms?.get(accountId);
  return set ? set.has(perm) : DEFAULT_PERMS[level].includes(perm);
}

/** Kết luận cho một yêu cầu: được làm, hay lý do bị chặn. */
export function decideAccess(access: Access, need: Need, accountId: number, perm: Perm | null = null): { ok: true } | { ok: false; error: string } {
  if (need === "public" || need === "any" || access.owner) return { ok: true };
  if (access.locked) return { ok: false, error: "Tài khoản của bạn đang bị quản lý tạm khoá" };
  if (need === "may") return { ok: false, error: "Việc này chỉ chủ máy làm được (đăng nhập bằng mật khẩu máy)" };
  if (need === "quan_ly") return access.role === "owner" || access.role === "manager" ? { ok: true } : { ok: false, error: "Trợ lý chỉ dành cho chủ và quản lý công ty" };
  const have = access.levels.get(accountId);
  if (!have) return { ok: false, error: "Bạn chưa được giao nick Zalo này" };
  if (!atLeast(have, need)) {
    return { ok: false, error: need === "cham" ? "Bạn chỉ được xem nick này, chưa được trả lời khách" : "Việc này cần quyền quản trị nick" };
  }
  if (perm && !hasPerm(access, accountId, perm)) return { ok: false, error: PERM_DENIED[perm] };
  return { ok: true };
}
