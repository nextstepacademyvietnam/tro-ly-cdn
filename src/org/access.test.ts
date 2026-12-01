import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildApp } from "../server/app.js";
import { openDb } from "../server/db.js";
import { SecretBox } from "../server/secrets.js";
import { Settings } from "../server/settings.js";
import { decideAccess, needFor } from "./access.js";

describe("mức quyền cho từng đường dẫn", () => {
  it.each([
    ["GET", "/api/zalo/conversations", "xem"],
    ["GET", "/api/zalo/conversations/k1/messages", "xem"],
    ["POST", "/api/zalo/conversations/k1/send", "cham"],
    ["POST", "/api/drafts/3/send", "cham"],
    ["POST", "/api/zalo/conversations/assign", "cham"],
    ["PUT", "/api/crm/k1", "cham"],
    ["POST", "/api/crm/refresh", "quan_tri"],
    ["PUT", "/api/profiles/1", "quan_tri"],
    ["POST", "/api/schedules", "quan_tri"],
    ["PUT", "/api/groups/g1/welcome", "quan_tri"],
    ["POST", "/api/zalo/login", "quan_tri"],
    ["PUT", "/api/assistant", "quan_tri"],
    ["GET", "/api/admin-zalo", "quan_tri"],
    ["GET", "/api/engine", "may"],
    ["POST", "/api/update/apply", "may"],
    ["GET", "/api/org", "may"],
    ["POST", "/api/accounts", "may"],
    ["DELETE", "/api/accounts/2", "may"],
    ["GET", "/api/accounts", "any"],
    ["GET", "/api/status", "public"],
    ["POST", "/api/auth/org/verify", "public"],
  ])("%s %s → %s", (m, u, need) => {
    expect(needFor(m, u)).toBe(need);
  });

  it("quyết định: thiếu nick, thiếu mức, việc của máy", () => {
    const a = { owner: false, role: "sales", levels: new Map([[1, "xem" as const]]) };
    expect(decideAccess(a, "xem", 1)).toEqual({ ok: true });
    expect(decideAccess(a, "cham", 1)).toMatchObject({ ok: false, error: expect.stringMatching(/chỉ được xem/) });
    expect(decideAccess(a, "xem", 2)).toMatchObject({ ok: false, error: expect.stringMatching(/chưa được giao/) });
    expect(decideAccess(a, "may", 1)).toMatchObject({ ok: false, error: expect.stringMatching(/chủ máy/) });
  });
});

/** Supabase giả: email → user id; refresh token "rt-<user>"; my_grants đọc từ bảng quyền giả. */
function fakeSupabase(users: Record<string, string>, grants: Record<string, { local_id: number; level: string }[]>) {
  return (): SupabaseClient => {
    let current = "";
    const c = {
      auth: {
        signInWithOtp: async () => ({ error: null }),
        verifyOtp: async ({ email, token }: { email: string; token: string }) => {
          const id = users[email];
          if (!id || token !== "123456") return { data: {}, error: { message: "sai mã" } };
          current = id;
          return { data: { user: { id }, session: { refresh_token: `rt-${id}`, expires_at: Date.now() / 1000 + 3600 } }, error: null };
        },
        refreshSession: async ({ refresh_token }: { refresh_token: string }) => {
          current = refresh_token.replace(/^rt-/, "");
          return { data: { session: { refresh_token, expires_at: Date.now() / 1000 + 3600 } }, error: null };
        },
      },
      from: () => {
        const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: current ? { display_name: `NV ${current}` } : null }) };
        return q;
      },
      rpc: async () => ({ data: (grants[current] ?? []).map((g) => ({ ...g, is_device_owner: false, role: "sales" })), error: null }),
    };
    return c as unknown as SupabaseClient;
  };
}

describe("nhân viên đăng nhập bằng email công ty", () => {
  async function setup() {
    const db = openDb(":memory:");
    const box = new SecretBox(crypto.randomBytes(32));
    const users = { "chu@nsg.vn": "u-chu", "xem@nsg.vn": "u-xem", "cham@nsg.vn": "u-cham" };
    const grants = { "u-xem": [{ local_id: 1, level: "xem" }], "u-cham": [{ local_id: 1, level: "cham" }] };
    const app = await buildApp({ db, box, orgClient: fakeSupabase(users, grants) });
    await app.ready();
    // Chủ máy tạo mật khẩu, thêm nick thứ 2, nối máy vào công ty (u-chu là người nối).
    const setupRes = await app.inject({ method: "POST", url: "/api/setup", payload: { username: "chu", password: "matkhau123" } });
    const owner = String(setupRes.headers["set-cookie"]).split(";")[0]!;
    await app.inject({ method: "POST", url: "/api/accounts", headers: { cookie: owner }, payload: { name: "Nick riêng" } });
    new Settings(db, box).setSecret("org.connection", {
      url: "https://x.supabase.co", anonKey: "k", orgId: "org-1", orgName: "NSG", role: "owner", email: "chu@nsg.vn",
      userId: "u-chu", deviceId: "dev-1", displayName: "Chủ", refreshToken: "rt-u-chu",
    });
    db.prepare("UPDATE accounts SET org_shared = 1 WHERE id = 1").run();
    const login = async (email: string) => {
      expect((await app.inject({ method: "POST", url: "/api/auth/org/start", payload: { email } })).statusCode).toBe(200);
      const r = await app.inject({ method: "POST", url: "/api/auth/org/verify", payload: { email, token: "123456" } });
      expect(r.statusCode).toBe(200);
      return String(r.headers["set-cookie"]).split(";")[0]!;
    };
    return { app, db, owner, login };
  }

  it("màn đăng nhập biết máy đã nối công ty; người không thuộc công ty không vào được", async () => {
    const { app } = await setup();
    expect((await app.inject({ url: "/api/status" })).json().orgLogin).toEqual({ orgName: "NSG" });
    await app.inject({ method: "POST", url: "/api/auth/org/start", payload: { email: "la@ngoai.vn" } });
    const r = await app.inject({ method: "POST", url: "/api/auth/org/verify", payload: { email: "la@ngoai.vn", token: "123456" } });
    expect(r.statusCode).toBe(400);
  });

  it("chỉ được xem: thấy đúng nick được giao, không nhắn được, không đụng việc của máy", async () => {
    const { app, login } = await setup();
    const c = await login("xem@nsg.vn");
    const st = (await app.inject({ url: "/api/status", headers: { cookie: c } })).json().user;
    expect(st).toMatchObject({ kind: "org", email: "xem@nsg.vn", owner: false, orgName: "NSG" });
    const accs = (await app.inject({ url: "/api/accounts", headers: { cookie: c } })).json().accounts;
    expect(accs.map((a: { id: number; level: string }) => [a.id, a.level])).toEqual([[1, "xem"]]);
    expect((await app.inject({ url: "/api/zalo/conversations", headers: { cookie: c, "x-cdn-account": "1" } })).statusCode).toBe(200);
    const send = await app.inject({ method: "POST", url: "/api/zalo/conversations/k1/send", headers: { cookie: c, "x-cdn-account": "1" }, payload: { text: "hi" } });
    expect(send.statusCode).toBe(403);
    expect(send.json().error).toMatch(/chỉ được xem/);
    expect((await app.inject({ url: "/api/zalo/conversations", headers: { cookie: c, "x-cdn-account": "2" } })).statusCode).toBe(403);
    expect((await app.inject({ url: "/api/engine", headers: { cookie: c } })).statusCode).toBe(403);
    expect((await app.inject({ method: "PUT", url: "/api/profiles/1", headers: { cookie: c, "x-cdn-account": "1" }, payload: {} })).statusCode).toBe(403);
  });

  it("chăm khách: qua được bước quyền khi nhắn; chủ tắt 'thuộc công ty' thì mất quyền ngay", async () => {
    const { app, db, login } = await setup();
    const c = await login("cham@nsg.vn");
    const send = await app.inject({ method: "POST", url: "/api/zalo/conversations/k1/send", headers: { cookie: c, "x-cdn-account": "1" }, payload: { text: "hi" } });
    expect(send.statusCode).not.toBe(403); // qua bước quyền (hội thoại giả không có nên 404)
    expect((await app.inject({ method: "POST", url: "/api/schedules", headers: { cookie: c, "x-cdn-account": "1" }, payload: {} })).statusCode).toBe(403);
    db.prepare("UPDATE accounts SET org_shared = 0 WHERE id = 1").run();
    expect((await app.inject({ url: "/api/accounts", headers: { cookie: c } })).json().accounts).toEqual([]);
    expect((await app.inject({ url: "/api/zalo/conversations", headers: { cookie: c, "x-cdn-account": "1" } })).statusCode).toBe(403);
  });

  it("chủ máy đăng nhập bằng email cũng toàn quyền; mật khẩu máy vẫn toàn quyền", async () => {
    const { app, owner, login } = await setup();
    const c = await login("chu@nsg.vn");
    expect((await app.inject({ url: "/api/engine", headers: { cookie: c } })).statusCode).toBe(200);
    expect((await app.inject({ url: "/api/accounts", headers: { cookie: c } })).json().accounts).toHaveLength(2);
    expect((await app.inject({ url: "/api/engine", headers: { cookie: owner } })).statusCode).toBe(200);
  });
});
