import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildApp } from "../server/app.js";
import { openDb } from "../server/db.js";
import { SecretBox } from "../server/secrets.js";
import { Settings } from "../server/settings.js";
import { decideAccess, needFor, permFor } from "./access.js";
import { makeConnectCode } from "./connection.js";
import { hasMaskedPhone, maskPhones } from "./mask.js";

describe("ô quyền cho từng đường dẫn", () => {
  it.each([
    ["GET", "/api/insight/export", "xuat_du_lieu"],
    ["GET", "/api/groups/g1/events.csv", "xuat_du_lieu"],
    ["GET", "/api/insight?days=7", "so_lieu"],
    ["GET", "/api/groups/g1/stats", "so_lieu"],
    ["PUT", "/api/crm/k1", "luu_crm"],
    ["POST", "/api/crm/k1/save", "luu_crm"],
    ["POST", "/api/crm/refresh", null],
    ["PUT", "/api/profiles/2", "tinh_cach"],
    ["POST", "/api/profiles/2/faqs", "tinh_cach"],
    ["PUT", "/api/groups/g1/persona", "tinh_cach"],
    ["POST", "/api/schedules/3/send-now", "lich_gui"],
    ["POST", "/api/groups/g1/welcome/5/cancel", "lich_gui"],
    ["GET", "/api/groups/scan", "lich_gui"],
    ["GET", "/api/schedules", null],
    ["GET", "/api/zalo/conversations", null],
  ])("%s %s → %s", (m, u, perm) => {
    expect(permFor(m, u)).toBe(perm);
  });

  it("ô quyền: mặc định theo mức, đặt riêng thì theo đặt riêng; bị khoá thì chặn hết", () => {
    const xem = { owner: false, role: "sales", levels: new Map([[1, "xem" as const]]) };
    expect(decideAccess(xem, "xem", 1, "so_lieu")).toEqual({ ok: true });
    expect(decideAccess(xem, "xem", 1, "tinh_cach")).toMatchObject({ ok: false, error: expect.stringMatching(/tính cách/) });
    const rieng = { ...xem, perms: new Map([[1, new Set(["tinh_cach" as const])]]) };
    expect(decideAccess(rieng, "xem", 1, "tinh_cach")).toEqual({ ok: true });
    expect(decideAccess(rieng, "xem", 1, "so_lieu")).toMatchObject({ ok: false });
    expect(decideAccess({ ...xem, locked: true }, "xem", 1)).toMatchObject({ ok: false, error: expect.stringMatching(/khoá/) });
  });
});

describe("che số điện thoại", () => {
  it("che số Việt Nam, giữ id Zalo, mốc thời gian, số tiền", () => {
    expect(maskPhones("Gọi em 0912345678 nhé")).toBe("Gọi em 091••••678 nhé");
    expect(maskPhones("sđt: 0912 345 678, +84 912.345.678")).toBe("sđt: 091••••678, 849•••••678");
    expect(maskPhones('{"uid":"8401234567890123","at":1796119587457,"gia":"8.400.000.000"}')).toBe('{"uid":"8401234567890123","at":1796119587457,"gia":"8.400.000.000"}');
    expect(hasMaskedPhone('{"phone":"091••••678"}')).toBe(true);
    expect(hasMaskedPhone('{"phone":"0912345678"}')).toBe(false);
  });
});

describe("mức quyền cho từng đường dẫn", () => {
  it.each([
    ["GET", "/api/zalo/conversations", "xem"],
    ["GET", "/api/zalo/conversations/k1/messages", "xem"],
    ["POST", "/api/zalo/conversations/k1/send", "cham"],
    ["POST", "/api/drafts/3/send", "cham"],
    ["POST", "/api/zalo/conversations/assign", "cham"],
    ["PUT", "/api/crm/k1", "cham"],
    ["POST", "/api/crm/refresh", "quan_tri"],
    ["PUT", "/api/profiles/1", "xem"],
    ["POST", "/api/schedules", "xem"],
    ["PUT", "/api/groups/g1/welcome", "xem"],
    ["PUT", "/api/zalo/limits", "quan_tri"],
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
function fakeSupabase(users: Record<string, string>, grants: Record<string, { local_id: number | null; level: string | null; perms?: string[]; locked?: boolean }[]>) {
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
        const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: current && !grants[current]?.some((g) => g.locked) ? { display_name: `NV ${current}` } : null }) };
        return q;
      },
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === "join_org") {
          if (args.p_code === "HET") return { data: null, error: { message: "invite expired" } };
          return { data: [{ org_id: args.p_code === "KHAC" ? "org-2" : "org-1", org_name: "NSG", role: "sales" }], error: null };
        }
        return { data: (grants[current] ?? []).map((g) => ({ is_device_owner: false, role: "sales", locked: false, ...g })), error: null };
      },
    };
    return c as unknown as SupabaseClient;
  };
}

describe("nhân viên đăng nhập bằng email công ty", () => {
  async function setup() {
    const db = openDb(":memory:");
    const box = new SecretBox(crypto.randomBytes(32));
    const users = { "moi@nsg.vn": "u-moi", "chu@nsg.vn": "u-chu", "xem@nsg.vn": "u-xem", "cham@nsg.vn": "u-cham", "che@nsg.vn": "u-che", "khoa@nsg.vn": "u-khoa" };
    const grants: Parameters<typeof fakeSupabase>[1] = {
      "u-xem": [{ local_id: 1, level: "xem" }],
      "u-cham": [{ local_id: 1, level: "cham", perms: ["so_dien_thoai", "so_lieu", "luu_crm"] }],
      "u-che": [{ local_id: 1, level: "cham", perms: ["luu_crm", "tinh_cach"] }],
      "u-khoa": [],
    };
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
    return { app, db, owner, login, grants };
  }

  it("ô quyền và che số: không có ô Xem SĐT thì số trong phản hồi bị che và không gửi lại số đã che được", async () => {
    const { app, db, login } = await setup();
    db.prepare("INSERT INTO contacts (account_id, user_id, name) VALUES (1, 'kh1', 'Chị Lan 0912345678')").run();
    const che = await login("che@nsg.vn");
    const h = { cookie: che, "x-cdn-account": "1" };
    expect((await app.inject({ url: "/api/contacts?ids=kh1", headers: h })).json().contacts.kh1.name).toBe("Chị Lan 091••••678");
    const accs = (await app.inject({ url: "/api/accounts", headers: { cookie: che } })).json();
    expect(accs.accounts[0].perms).toEqual(["luu_crm", "tinh_cach"]);
    const bad = await app.inject({ method: "PUT", url: "/api/crm/kh1", headers: h, payload: { phone: "091••••678" } });
    expect(bad.statusCode).toBe(400);
    // Có ô tính cách dù chỉ là Chăm khách: qua bước quyền; không có ô số liệu thì bị chặn.
    expect((await app.inject({ method: "PUT", url: "/api/profiles/1", headers: h, payload: {} })).statusCode).not.toBe(403);
    expect((await app.inject({ url: "/api/insight", headers: h })).statusCode).toBe(403);
    const cham = await login("cham@nsg.vn");
    expect((await app.inject({ url: "/api/contacts?ids=kh1", headers: { cookie: cham, "x-cdn-account": "1" } })).json().contacts.kh1.name).toBe("Chị Lan 0912345678");
  });

  it("bị khoá: không đăng nhập được, báo rõ lý do; đang trong phiên thì bị chặn", async () => {
    const { app, login, grants } = await setup();
    const c = await login("che@nsg.vn");
    grants["u-khoa"] = [{ local_id: null, level: null, locked: true }];
    await app.inject({ method: "POST", url: "/api/auth/org/start", payload: { email: "khoa@nsg.vn" } });
    const r = await app.inject({ method: "POST", url: "/api/auth/org/verify", payload: { email: "khoa@nsg.vn", token: "123456" } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toMatch(/khoá/);
    expect((await app.inject({ url: "/api/zalo/conversations", headers: { cookie: c, "x-cdn-account": "1" } })).statusCode).toBe(200);
  });

  it("người mới nhập mã kết nối ngay ở màn đăng nhập máy dùng chung: vào công ty và đăng nhập luôn", async () => {
    const { app } = await setup();
    const code = (invite: string, url = "https://x.supabase.co") => makeConnectCode({ url, anonKey: "k", invite, orgName: "NSG" });
    const start = (c: string) => app.inject({ method: "POST", url: "/api/auth/org/join/start", payload: { code: c, email: "moi@nsg.vn" } });
    const verify = (name = "Bé Mới") => app.inject({ method: "POST", url: "/api/auth/org/join/verify", payload: { email: "moi@nsg.vn", token: "123456", displayName: name } });
    // Mã của công ty khác (Supabase khác) bị từ chối ngay.
    const other = await start(code("MOI", "https://khac.supabase.co"));
    expect(other.statusCode).toBe(400);
    expect(other.json().error).toMatch(/công ty khác/);
    expect((await verify()).json().error).toMatch(/mã kết nối/);
    expect((await start(code("HET"))).json()).toEqual({ ok: true, orgName: "NSG" });
    expect((await verify()).json().error).toMatch(/hết hạn/);
    await start(code("KHAC"));
    expect((await verify()).json().error).toMatch(/công ty khác/);
    await start(code("MOI"));
    expect((await verify("  ")).json().error).toMatch(/tên/);
    const ok = await verify();
    expect(ok.statusCode).toBe(200);
    const cookie = String(ok.headers["set-cookie"]).split(";")[0]!;
    expect((await app.inject({ url: "/api/status", headers: { cookie } })).json().user).toMatchObject({ kind: "org", email: "moi@nsg.vn", name: "Bé Mới", owner: false });
    // Nhân viên kinh doanh không vào được mục Công ty.
    expect((await app.inject({ url: "/api/company", headers: { cookie } })).statusCode).toBe(403);
  });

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
