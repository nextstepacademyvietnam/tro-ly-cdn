import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type CompanyCtx, createInvite, loadCompany, removeDevice, removeGrant, updateGrant, updateMember } from "./company.js";
import { parseConnectCode } from "./connection.js";

/** Supabase giả kiểu chuỗi lệnh: ghi lại mọi lệnh, trả dữ liệu theo bảng; rls=false thì lệnh ghi không đổi dòng nào. */
function fake(opts: { old?: boolean; rls?: boolean } = {}) {
  const log: string[] = [];
  const data: Record<string, unknown[]> = {
    members: [
      { user_id: "u1", role: "owner", display_name: "Chủ", email: "chu@nsg.vn", joined_at: "2026-01-01", locked: false },
      { user_id: "u2", role: "sales", display_name: "Hưng", email: "hung@nsg.vn", joined_at: "2026-02-01", locked: false },
    ],
    account_grants: [{ account_id: "a1", user_id: "u2", level: "cham", perms: null }],
    zalo_accounts: [{ id: "a1", device_id: "d1", local_id: 1, name: "Bot Hiếu", state: "connected" }],
    devices: [
      { id: "d1", user_id: "u1", name: "MAY", app_version: "0.6.0", nicks: null, last_seen: "2026-12-05T00:00:00Z" },
      { id: "d0", user_id: "u1", name: "MAY", app_version: "0.2.1", nicks: [], last_seen: "2026-11-20T00:00:00Z" },
    ],
    invites: [
      { code: "OK1", role: "sales", expires_at: "2099-01-01", max_uses: 1, uses: 0, revoked: false },
      { code: "THU", role: "sales", expires_at: "2099-01-01", max_uses: 1, uses: 0, revoked: true },
      { code: "CU", role: "sales", expires_at: "2000-01-01", max_uses: 1, uses: 0, revoked: false },
    ],
  };
  const from = (table: string) => {
    let op = "select";
    let cols = "";
    let wrote = false;
    const q: Record<string, unknown> = {
      select: (c?: string) => ((cols = c ?? cols), q),
      eq: (k: string, v: string) => (log.push(`${op}:${table}:${k}=${v}`), q),
      order: () => q,
      maybeSingle: async () => ({ data: (data[table] as { id: string }[]).find((r) => log.at(-1)?.endsWith(`id=${r.id}`)) ?? null, error: null }),
      update: (p: unknown) => ((op = "update"), (wrote = true), log.push(`update:${table}:${JSON.stringify(p)}`), q),
      delete: () => ((op = "delete"), (wrote = true), q),
      insert: async (r: unknown) => (log.push(`insert:${table}:${JSON.stringify(r)}`), { data: null, error: null }),
      then: (res: (v: unknown) => void) => {
        if (opts.old && /locked|perms/.test(cols)) return res({ data: null, error: { message: `column members.${cols.includes("locked") ? "locked" : "perms"} does not exist` } });
        if (wrote) return res({ data: opts.rls === false ? [] : [{ user_id: "x" }], error: null });
        return res({ data: data[table], error: null });
      },
    };
    return q;
  };
  const client = { from, rpc: async (fn: string, a: unknown) => (log.push(`rpc:${fn}:${JSON.stringify(a)}`), { data: "MOI999", error: null }) };
  const ctx = (userId = "u1"): CompanyCtx => ({ client: client as unknown as SupabaseClient, orgId: "o1", orgName: "NSG", url: "https://x.supabase.co", anonKey: "k", userId, deviceId: "d1" });
  return { log, ctx };
}

describe("mục Công ty trong app", () => {
  it("đọc tổng quan: chỉ mã mời còn dùng được; vai của người đang xem", async () => {
    const f = fake();
    const v = await loadCompany(f.ctx());
    expect(v.me).toEqual({ userId: "u1", role: "owner", manager: true });
    expect(v.thisDevice).toBe("d1");
    expect(v.invites.map((i) => i.code)).toEqual(["OK1"]);
    expect(v.devices[0]!.nicks).toEqual([]);
    expect(v.hasPerms).toBe(true);
    const sales = await loadCompany(f.ctx("u2"));
    expect(sales.me.manager).toBe(false);
    expect(sales.invites).toEqual([]);
  });

  it("Supabase cũ chưa có cột khoá / ô quyền: vẫn đọc được", async () => {
    const v = await loadCompany(fake({ old: true }).ctx());
    expect(v.hasPerms).toBe(false);
    expect(v.members).toHaveLength(2);
  });

  it("tạo mã mời trả mã kết nối dán được vào app; không tạo mã cho vai chủ", async () => {
    const f = fake();
    const r = await createInvite(f.ctx(), "owner");
    expect(f.log).toContain(`rpc:create_invite:{"p_org":"o1","p_role":"manager"}`);
    expect(parseConnectCode(r.code)).toEqual({ url: "https://x.supabase.co", anonKey: "k", invite: "MOI999", orgName: "NSG" });
  });

  it("đổi vai / khoá: không tự đổi mình, không phong chủ; RLS không cho thì báo rõ", async () => {
    const f = fake();
    await expect(updateMember(f.ctx(), "u1", { locked: true })).rejects.toThrow(/tự/);
    await expect(updateMember(f.ctx(), "u2", { role: "owner" })).rejects.toThrow(/Chuyển quyền chủ/);
    await expect(updateMember(f.ctx(), "u2", { role: "boss" })).rejects.toThrow(/Vai trò/);
    await updateMember(f.ctx(), "u2", { role: "manager", locked: true });
    expect(f.log).toContain(`update:members:{"role":"manager","locked":true}`);
    await expect(updateMember(fake({ rls: false }).ctx("u2"), "u1", { locked: true })).rejects.toThrow(/không có quyền/);
  });

  it("gỡ máy: không gỡ máy đang dùng, không gỡ máy còn chạy; máy cũ thì gỡ được", async () => {
    const f = fake();
    const now = Date.parse("2026-12-05T00:05:00Z");
    await expect(removeDevice(f.ctx(), "d1", now)).rejects.toThrow(/đang dùng/);
    const other = { ...f.ctx(), deviceId: "khac" };
    await expect(removeDevice(other, "d1", now)).rejects.toThrow(/đang chạy/);
    await expect(removeDevice(other, "khong-co", now)).rejects.toThrow(/không còn/);
    await removeDevice(f.ctx(), "d0", now);
    expect(f.log).toContain("delete:devices:id=d0");
    await expect(removeDevice(fake({ rls: false }).ctx("u2"), "d0", now)).rejects.toThrow(/không có quyền/);
  });

  it("quyền trên nick: ô quyền lạ bị từ chối; null = theo mặc định của mức", async () => {
    const f = fake();
    await expect(updateGrant(f.ctx(), { accountId: "a1", userId: "u2", perms: ["xoa_het"] })).rejects.toThrow(/không hợp lệ/);
    await updateGrant(f.ctx(), { accountId: "a1", userId: "u2", level: "xem", perms: null });
    expect(f.log).toContain(`update:account_grants:{"level":"xem","perms":null}`);
    await expect(removeGrant(fake({ rls: false }).ctx(), { accountId: "a1", userId: "u2" })).rejects.toThrow(/không có quyền/);
  });
});
