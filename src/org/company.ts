import type { SupabaseClient } from "@supabase/supabase-js";
import { type Level, PERMS, type Perm } from "./access.js";
import { makeConnectCode } from "./connection.js";

/**
 * Quản lý công ty ngay trong app (thay trang quản lý trên web): thành viên, mã mời, máy, nick Zalo thuộc công ty và
 * quyền từng người. Mọi lệnh chạy bằng phiên Supabase của CHÍNH người đang dùng app, nên luật thật vẫn là RLS trên
 * Supabase y như trang quản lý cũ: nhân viên kinh doanh có gọi thẳng API cũng không sửa được gì.
 */
export type Role = "owner" | "manager" | "sales";
const ROLES: Role[] = ["owner", "manager", "sales"];
const LEVELS: Level[] = ["xem", "cham", "quan_tri"];

export interface CompanyCtx {
  client: SupabaseClient;
  orgId: string;
  orgName: string;
  /** Supabase URL + anon key của công ty (để dựng mã kết nối). */
  url: string;
  anonKey: string;
  /** Người đang dùng app (Supabase user id). */
  userId: string;
  /** Mã máy đang chạy app này (không cho gỡ chính nó). */
  deviceId?: string;
}

export interface CompanyView {
  orgName: string;
  me: { userId: string; role: Role | ""; manager: boolean };
  /** Máy đang mở app này. */
  thisDevice: string;
  members: { user_id: string; role: Role; display_name: string; email: string; joined_at: string; locked?: boolean }[];
  invites: { code: string; role: Role; expires_at: string; max_uses: number; uses: number }[];
  devices: { id: string; user_id: string; name: string; app_version: string; nicks: { name: string; state: string }[]; last_seen: string; remote_url?: string | null }[];
  nicks: { id: string; device_id: string; local_id: number; name: string; state: string }[];
  grants: { account_id: string; user_id: string; level: Level; perms: Perm[] | null }[];
  /** Supabase đã chạy 0005 (ô quyền, khoá). */
  hasPerms: boolean;
}

type Res<T = unknown> = { data: T | null; error: { message: string } | null };
const must = <T>(r: Res<T>, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return (r.data ?? ([] as unknown)) as T;
};

export async function loadCompany(c: CompanyCtx): Promise<CompanyView> {
  const sb = c.client;
  const org = c.orgId;
  let [m, g] = (await Promise.all([
    sb.from("members").select("user_id, role, display_name, email, joined_at, locked").eq("org_id", org).order("joined_at"),
    sb.from("account_grants").select("account_id, user_id, level, perms").eq("org_id", org),
  ])) as Res[];
  // Supabase chưa chạy 0005: chưa có cột locked / perms.
  const old = /locked|perms/.test(`${m!.error?.message ?? ""} ${g!.error?.message ?? ""}`);
  if (old) {
    [m, g] = (await Promise.all([
      sb.from("members").select("user_id, role, display_name, email, joined_at").eq("org_id", org).order("joined_at"),
      sb.from("account_grants").select("account_id, user_id, level").eq("org_id", org),
    ])) as Res[];
  }
  const [n, d] = (await Promise.all([
    sb.from("zalo_accounts").select("id, device_id, local_id, name, state").eq("org_id", org).order("name"),
    sb.from("devices").select("id, user_id, name, app_version, nicks, last_seen, remote_url").eq("org_id", org).order("last_seen", { ascending: false }),
  ])) as Res[];
  const members = must(m as Res<CompanyView["members"]>, "Đọc thành viên");
  const meRow = members.find((x) => x.user_id === c.userId);
  const role = (meRow?.role ?? "") as Role | "";
  const manager = role === "owner" || role === "manager";
  let invites: CompanyView["invites"] = [];
  if (manager) {
    const inv = (await sb.from("invites").select("code, role, expires_at, max_uses, uses, revoked").eq("org_id", org).order("created_at", { ascending: false })) as Res<
      (CompanyView["invites"][number] & { revoked: boolean })[]
    >;
    invites = must(inv, "Đọc mã mời")
      .filter((i) => !i.revoked && Date.parse(i.expires_at) > Date.now() && i.uses < i.max_uses)
      .map(({ revoked: _r, ...i }) => i);
  }
  return {
    orgName: c.orgName,
    me: { userId: c.userId, role, manager },
    thisDevice: c.deviceId ?? "",
    members,
    invites,
    devices: must(d as Res<CompanyView["devices"]>, "Đọc máy").map((x) => ({ ...x, nicks: Array.isArray(x.nicks) ? x.nicks : [] })),
    nicks: must(n as Res<CompanyView["nicks"]>, "Đọc nick Zalo"),
    grants: must(g as Res<CompanyView["grants"]>, "Đọc quyền").map((x) => ({ ...x, perms: x.perms ?? null })),
    hasPerms: !old,
  };
}

const ok = (r: Res, what: string) => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
};
const role = (v: unknown): Role => {
  if (!ROLES.includes(v as Role)) throw new Error("Vai trò không hợp lệ");
  return v as Role;
};
const level = (v: unknown): Level => {
  if (!LEVELS.includes(v as Level)) throw new Error("Mức không hợp lệ");
  return v as Level;
};
const perms = (v: unknown): Perm[] | null => {
  if (v === null) return null;
  if (!Array.isArray(v) || v.some((p) => !(PERMS as readonly string[]).includes(p))) throw new Error("Việc được làm thêm không hợp lệ");
  return [...new Set(v as Perm[])];
};

/** Tạo mã mời và trả cả mã kết nối "CDN1." để gửi cho nhân viên. */
export async function createInvite(c: CompanyCtx, r: unknown): Promise<{ invite: string; code: string }> {
  const res = (await c.client.rpc("create_invite", { p_org: c.orgId, p_role: role(r) === "owner" ? "manager" : role(r) })) as Res;
  ok(res, "Không tạo được mã");
  const invite = String(res.data);
  return { invite, code: connectCodeFor(c, invite) };
}

export function connectCodeFor(c: CompanyCtx, invite: string): string {
  return makeConnectCode({ url: c.url, anonKey: c.anonKey, invite, orgName: c.orgName });
}

export async function revokeInvite(c: CompanyCtx, code: string) {
  ok((await c.client.from("invites").update({ revoked: true }).eq("org_id", c.orgId).eq("code", code)) as Res, "Không thu hồi được mã");
}

export async function updateMember(c: CompanyCtx, userId: string, body: { role?: unknown; locked?: unknown }) {
  if (userId === c.userId) throw new Error("Không tự đổi vai hay tự khoá mình");
  const patch: Record<string, unknown> = {};
  if (body.role !== undefined) {
    const r = role(body.role);
    if (r === "owner") throw new Error("Muốn đổi chủ công ty thì dùng Chuyển quyền chủ");
    patch.role = r;
  }
  if (body.locked !== undefined) patch.locked = Boolean(body.locked);
  if (!Object.keys(patch).length) return;
  const res = (await c.client.from("members").update(patch).eq("org_id", c.orgId).eq("user_id", userId).select("user_id")) as Res<unknown[]>;
  ok(res, "Không đổi được");
  // RLS không cho thì Supabase không báo lỗi mà chỉ không đổi dòng nào.
  if (!res.data?.length) throw new Error("Bạn không có quyền đổi người này");
}

export async function removeMember(c: CompanyCtx, userId: string) {
  if (userId === c.userId) throw new Error("Không tự gỡ mình khỏi công ty ở đây");
  const res = (await c.client.from("members").delete().eq("org_id", c.orgId).eq("user_id", userId).select("user_id")) as Res<unknown[]>;
  ok(res, "Không gỡ được");
  if (!res.data?.length) throw new Error("Bạn không có quyền gỡ người này");
}

/** Máy nào bật app trong 15 phút qua thì coi là đang chạy (gỡ đi nó tự ghi lại ở lần báo sau). */
const DEVICE_ONLINE_MS = 15 * 60_000;

/**
 * Gỡ một máy khỏi danh sách (máy cũ, máy đã cài lại, máy đã thanh lý). Nick thuộc công ty của máy đó và quyền đã giao
 * trên các nick ấy mất theo (Supabase xoá dây chuyền). Không gỡ máy đang mở app, không gỡ máy còn đang chạy.
 */
export async function removeDevice(c: CompanyCtx, deviceId: string, now = Date.now()) {
  if (c.deviceId && deviceId === c.deviceId) throw new Error("Đây là máy bạn đang dùng. Muốn rời công ty thì vào Cài đặt → Doanh nghiệp → Ngắt kết nối.");
  const found = (await c.client.from("devices").select("id, last_seen").eq("org_id", c.orgId).eq("id", deviceId).maybeSingle()) as Res<{ last_seen: string }>;
  ok(found, "Không đọc được máy");
  if (!found.data) throw new Error("Máy này không còn trong danh sách");
  if (now - Date.parse(found.data.last_seen) < DEVICE_ONLINE_MS) throw new Error("Máy này đang chạy, gỡ đi nó sẽ tự hiện lại. Tắt app trên máy đó (hoặc ngắt kết nối) trước.");
  const res = (await c.client.from("devices").delete().eq("org_id", c.orgId).eq("id", deviceId).select("id")) as Res<unknown[]>;
  ok(res, "Không gỡ được máy");
  if (!res.data?.length) throw new Error("Bạn không có quyền gỡ máy này (chỉ chủ máy, chủ công ty, quản lý)");
}

export async function transferOwner(c: CompanyCtx, userId: string) {
  ok((await c.client.rpc("transfer_owner", { p_org: c.orgId, p_user: userId })) as Res, "Không chuyển được quyền chủ");
}

export async function addGrant(c: CompanyCtx, body: { accountId?: unknown; userId?: unknown; level?: unknown }) {
  if (!body.accountId || !body.userId) throw new Error("Thiếu nick hoặc người");
  const res = (await c.client
    .from("account_grants")
    .insert({ account_id: String(body.accountId), org_id: c.orgId, user_id: String(body.userId), level: level(body.level ?? "cham") })) as Res;
  ok(res, "Không giao được nick");
}

export async function updateGrant(c: CompanyCtx, body: { accountId?: unknown; userId?: unknown; level?: unknown; perms?: unknown }) {
  const patch: Record<string, unknown> = {};
  if (body.level !== undefined) patch.level = level(body.level);
  if (body.perms !== undefined) patch.perms = perms(body.perms);
  if (!Object.keys(patch).length) return;
  const res = (await c.client
    .from("account_grants")
    .update(patch)
    .eq("account_id", String(body.accountId))
    .eq("user_id", String(body.userId))
    .select("user_id")) as Res<unknown[]>;
  ok(res, "Chưa lưu được");
  if (!res.data?.length) throw new Error("Bạn không có quyền đổi quyền của người này");
}

export async function removeGrant(c: CompanyCtx, body: { accountId?: unknown; userId?: unknown }) {
  const res = (await c.client.from("account_grants").delete().eq("account_id", String(body.accountId)).eq("user_id", String(body.userId)).select("user_id")) as Res<unknown[]>;
  ok(res, "Không gỡ được");
  if (!res.data?.length) throw new Error("Bạn không có quyền gỡ người này");
}
