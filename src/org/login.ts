import crypto from "node:crypto";
import { type SupabaseClient, createClient } from "@supabase/supabase-js";
import type { DB } from "../server/db.js";
import { type Access, FULL_ACCESS, type Level, NO_ACCESS, type Perm } from "./access.js";

const SESSION_DAYS = 30;
/** Nhớ quyền ngần này rồi hỏi lại Supabase (sếp đổi quyền thì tối đa ngần này mới có hiệu lực). */
export const GRANTS_TTL_MS = 60_000;

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export interface OrgIdentity {
  userId: string;
  email: string;
  name: string;
}

export interface OrgLoginDeps {
  db: DB;
  box: { encrypt(plain: string): string; decrypt(sealed: string): string };
  /** Công ty máy này đã nối (null = chưa nối, không đăng nhập bằng email được). */
  org(): { url: string; anonKey: string; orgId: string; orgName: string; deviceId: string; userId: string } | null;
  client?: (url: string, anonKey: string) => SupabaseClient;
  now?: () => number;
  log?: (msg: string, extra?: object) => void;
}

/**
 * Nhân viên đăng nhập app trên một máy bằng email công ty (mã 6 số qua Supabase, như trang quản lý). App giữ phiên
 * Supabase của người đó (refresh token mã hoá) để hỏi quyền bằng chính phiên của họ (hàm my_grants): không tin
 * vào điều trình duyệt gửi lên. Người đã nối máy vào công ty (chủ máy) đăng nhập bằng email thì toàn quyền như mật khẩu máy.
 */
export class OrgLogin {
  private readonly now: () => number;
  private readonly pending = new Map<string, { client: SupabaseClient; at: number }>();
  private readonly cache = new Map<string, { at: number; access: Access }>();

  constructor(private readonly d: OrgLoginDeps) {
    this.now = d.now ?? Date.now;
  }

  private make(url: string, key: string): SupabaseClient {
    return (this.d.client ?? ((u, k) => createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })))(url, key);
  }

  available(): boolean {
    return this.d.org() !== null;
  }

  /** Bước 1: gửi mã 6 số tới email (chỉ email đã có tài khoản; người lạ không tự tạo được). */
  async begin(email: string): Promise<void> {
    const org = this.d.org();
    if (!org) throw new Error("Máy này chưa nối công ty nào. Đăng nhập bằng mật khẩu máy.");
    const e = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error("Email chưa đúng");
    const client = this.make(org.url, org.anonKey);
    const { error } = await client.auth.signInWithOtp({ email: e, options: { shouldCreateUser: false } });
    if (error) throw new Error(`Không gửi được mã: ${/signups not allowed|not found/i.test(error.message) ? "email này chưa có tài khoản trong công ty" : error.message}`);
    this.pending.set(e, { client, at: this.now() });
  }

  /** Bước 2: nhập mã → kiểm là thành viên đúng công ty của máy → tạo phiên app. Trả token cookie. */
  async verify(email: string, token: string): Promise<{ token: string; identity: OrgIdentity }> {
    const org = this.d.org();
    if (!org) throw new Error("Máy này chưa nối công ty nào");
    const e = email.trim().toLowerCase();
    const p = this.pending.get(e);
    if (!p || this.now() - p.at > 15 * 60_000) throw new Error("Hãy nhập email để nhận mã trước");
    const { data, error } = await p.client.auth.verifyOtp({ email: e, token: token.trim(), type: "email" });
    if (error || !data.session || !data.user) throw new Error("Mã không đúng hoặc đã hết hạn");
    const { data: me } = await p.client.from("members").select("display_name").eq("org_id", org.orgId).eq("user_id", data.user.id).maybeSingle();
    if (!me) {
      // Bị quản lý khoá thì luật Supabase giấu luôn dòng thành viên: hỏi my_grants để báo đúng lý do.
      const { data: g } = await p.client.rpc("my_grants", { p_device: org.deviceId });
      if ((g as { locked?: boolean }[] | null)?.some((r) => r.locked)) throw new Error("Tài khoản của bạn đang bị quản lý công ty tạm khoá");
      throw new Error(`Email này không thuộc công ty "${org.orgName}" mà máy này đã nối`);
    }
    this.pending.delete(e);
    const identity: OrgIdentity = { userId: data.user.id, email: e, name: String((me as { display_name?: string }).display_name || e.split("@")[0]) };
    const raw = crypto.randomBytes(32).toString("base64url");
    const now = this.now();
    this.d.db.prepare("DELETE FROM org_sessions WHERE expires_at < ?").run(now);
    this.d.db
      .prepare("INSERT INTO org_sessions (token_hash, user_id, email, name, refresh_enc, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(sha256(raw), identity.userId, identity.email, identity.name, this.d.box.encrypt(data.session.refresh_token), now + SESSION_DAYS * 86_400_000, now);
    this.cache.delete(identity.userId);
    return { token: raw, identity };
  }

  identity(token: string | undefined): OrgIdentity | null {
    if (!token) return null;
    const r = this.d.db.prepare("SELECT user_id, email, name FROM org_sessions WHERE token_hash = ? AND expires_at > ?").get(sha256(token), this.now()) as
      | { user_id: string; email: string; name: string }
      | undefined;
    return r ? { userId: r.user_id, email: r.email, name: r.name } : null;
  }

  logout(token: string | undefined) {
    if (token) this.d.db.prepare("DELETE FROM org_sessions WHERE token_hash = ?").run(sha256(token));
  }

  /** Người này có phải người đã nối máy vào công ty (chủ máy) không. */
  isDeviceOwner(userId: string): boolean {
    return this.d.org()?.userId === userId;
  }

  /**
   * Quyền của một người trên máy này (nhớ 60 giây). Hỏi Supabase bằng phiên của chính người đó. Lỗi mạng: dùng quyền
   * đã biết nếu có, không thì không cho gì (an toàn hơn cho nhầm).
   */
  async access(token: string): Promise<Access> {
    const id = this.identity(token);
    if (!id) return NO_ACCESS;
    if (this.isDeviceOwner(id.userId)) return FULL_ACCESS;
    const hit = this.cache.get(id.userId);
    if (hit && this.now() - hit.at < GRANTS_TTL_MS) return hit.access;
    // Nhiều yêu cầu cùng lúc: hỏi Supabase một lần.
    const running = this.inflight.get(id.userId);
    if (running) return running;
    const p = this.fetchAccess(token, id).finally(() => this.inflight.delete(id.userId));
    this.inflight.set(id.userId, p);
    return p;
  }

  private readonly inflight = new Map<string, Promise<Access>>();
  /** Phiên Supabase đang dùng của từng người (giữ tới gần hết hạn, không làm mới mỗi lần hỏi). */
  private readonly live = new Map<string, { client: SupabaseClient; exp: number }>();

  private async fetchAccess(token: string, id: OrgIdentity): Promise<Access> {
    const hit = this.cache.get(id.userId);
    const org = this.d.org();
    if (!org) return NO_ACCESS;
    try {
      let s = this.live.get(id.userId);
      if (!s || s.exp - this.now() < 120_000) {
        const row = this.d.db.prepare("SELECT refresh_enc FROM org_sessions WHERE token_hash = ?").get(sha256(token)) as { refresh_enc: string } | undefined;
        if (!row) throw new Error("Phiên đã hết");
        const client = this.make(org.url, org.anonKey);
        const { data: r, error: rerr } = await client.auth.refreshSession({ refresh_token: this.d.box.decrypt(row.refresh_enc) });
        if (rerr || !r.session) throw new Error(rerr?.message ?? "Phiên công ty hết hạn");
        this.d.db.prepare("UPDATE org_sessions SET refresh_enc = ? WHERE token_hash = ?").run(this.d.box.encrypt(r.session.refresh_token), sha256(token));
        s = { client, exp: (r.session.expires_at ?? 0) * 1000 || this.now() + 3_600_000 };
        this.live.set(id.userId, s);
      }
      const client = s.client;
      const { data, error } = await client.rpc("my_grants", { p_device: org.deviceId });
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as { local_id: number | null; level: Level; perms?: string[] | null; role: string; locked?: boolean }[];
      const nicks = rows.filter((r) => r.local_id !== null && !r.locked);
      const access: Access = {
        owner: false,
        levels: new Map(nicks.map((r) => [Number(r.local_id), r.level])),
        // Supabase cũ (chưa chạy 0005) không trả perms: theo mặc định của mức.
        perms: new Map(nicks.filter((r) => Array.isArray(r.perms)).map((r) => [Number(r.local_id), new Set(r.perms as Perm[])])),
        role: rows.find((r) => r.role)?.role ?? "",
        locked: rows.some((r) => r.locked),
      };
      this.cache.set(id.userId, { at: this.now(), access });
      return access;
    } catch (err) {
      this.d.log?.("Không hỏi được quyền công ty", { user: id.email, err: (err as Error).message });
      return hit?.access ?? NO_ACCESS;
    }
  }

  /** Quên quyền đã nhớ (VD vừa đổi "thuộc công ty"). */
  forget() {
    this.cache.clear();
  }
}
