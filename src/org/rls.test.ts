import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

/**
 * Chạy đúng file migration Supabase trên PGlite (Postgres trong Node) với phần đăng nhập của Supabase giả lập
 * (schema auth, auth.uid(), vai authenticated) để kiểm luật RLS mà không cần project Supabase thật.
 */
const MIGRATIONS = path.resolve("org/supabase/migrations");

async function setup() {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role authenticated;
    create role anon;
    grant usage on schema public, auth to authenticated;
    grant select on auth.users to authenticated;
  `);
  for (const f of fs.readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort()) await db.exec(fs.readFileSync(path.join(MIGRATIONS, f), "utf8"));
  const users = { chu: crypto.randomUUID(), ql: crypto.randomUUID(), nv: crypto.randomUUID(), nv2: crypto.randomUUID(), khac: crypto.randomUUID() };
  for (const [k, id] of Object.entries(users)) await db.query("insert into auth.users values ($1, $2)", [id, `${k}@vd.vn`]);
  /** Chạy câu lệnh với tư cách một người dùng đã đăng nhập (RLS áp dụng). */
  const as = async <T = Record<string, unknown>>(who: keyof typeof users, sql: string, params: unknown[] = []) => {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${users[who]}', false); set role authenticated;`);
    try {
      return (await db.query<T>(sql, params)).rows;
    } finally {
      await db.exec("reset role;");
    }
  };
  return { db, users, as };
}

describe("RLS bản doanh nghiệp", () => {
  it("tạo công ty, mời, vào công ty; công ty khác không thấy nhau", async () => {
    const { as, users } = await setup();
    const [{ id: org }] = await as<{ id: string }>("chu", "select public.create_org('Next Step Group', 'Thảo') as id");
    const [{ code }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'sales') as code", [org]);
    expect(code).toMatch(/^[A-Z0-9a-zQx]{10}$/i);
    const joined = await as("nv", "select * from public.join_org($1, 'Hưng')", [code.toLowerCase()]);
    expect(joined[0]).toMatchObject({ org_name: "Next Step Group", role: "sales" });
    // Vào lại không tăng lượt dùng, không đổi vai.
    await as("nv", "select * from public.join_org($1, 'Hưng')", [code]);
    expect((await as<{ uses: number }>("chu", "select uses from public.invites"))[0]!.uses).toBe(1);

    const [{ id: org2 }] = await as<{ id: string }>("khac", "select public.create_org('Công ty khác', '') as id");
    expect(await as("nv", "select * from public.orgs where id = $1", [org2])).toHaveLength(0);
    expect(await as("khac", "select * from public.members where org_id = $1", [org])).toHaveLength(0);
    expect((await as("nv", "select user_id from public.members order by role")).map((r) => r.user_id).sort()).toEqual([users.chu, users.nv].sort());
  });

  it("nhân viên không tạo được mã mời, không tự lên quản lý, không gỡ được ai; quản lý gỡ được nhân viên, không đụng chủ", async () => {
    const { as, users } = await setup();
    const [{ id: org }] = await as<{ id: string }>("chu", "select public.create_org('NSG', '') as id");
    const [{ code: qlCode }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'manager') as code", [org]);
    const [{ code }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'sales') as code", [org]);
    await as("ql", "select * from public.join_org($1, '')", [qlCode]);
    await as("nv", "select * from public.join_org($1, '')", [code]);
    await as("nv2", "select * from public.join_org($1, '')", [code]);

    await expect(as("nv", "select public.create_invite($1, 'sales')", [org])).rejects.toThrow(/quản lý/);
    await expect(as("ql", "select public.create_invite($1, 'manager')", [org])).rejects.toThrow(/chủ công ty/);
    await as("nv", "update public.members set role = 'manager' where user_id = $1", [users.nv]);
    await as("nv", "delete from public.members where user_id = $1", [users.nv2]);
    expect((await as<{ role: string }>("chu", "select role from public.members where user_id = $1", [users.nv]))[0]!.role).toBe("sales");
    expect(await as("chu", "select 1 from public.members where user_id = $1", [users.nv2])).toHaveLength(1);

    await as("ql", "delete from public.members where user_id = $1", [users.chu]);
    await expect(as("ql", "update public.members set role = 'manager' where user_id = $1", [users.nv])).rejects.toThrow(/row-level security/);
    expect(await as("chu", "select 1 from public.members where user_id = $1", [users.chu])).toHaveLength(1);
    expect((await as<{ role: string }>("chu", "select role from public.members where user_id = $1", [users.nv]))[0]!.role).toBe("sales");
    await as("ql", "delete from public.members where user_id = $1", [users.nv2]);
    expect(await as("chu", "select 1 from public.members where user_id = $1", [users.nv2])).toHaveLength(0);
    await expect(as("chu", "select public.leave_org($1)", [org])).rejects.toThrow(/Chủ công ty/);
  });

  it("siết quyền: quản lý không tự tạo / sửa mã mời thành vai quản lý, chủ không tự hạ vai, chỉ đổi được cột cho phép, chuyển quyền chủ", async () => {
    const { as, users } = await setup();
    const [{ id: org }] = await as<{ id: string }>("chu", "select public.create_org('NSG', '') as id");
    const [{ code: qlCode }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'manager') as code", [org]);
    const [{ code }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'sales') as code", [org]);
    await as("ql", "select * from public.join_org($1, '')", [qlCode]);
    await as("nv", "select * from public.join_org($1, '')", [code]);

    // Quản lý: không chèn thẳng mã mời, không đổi vai của mã mời; thu hồi thì được.
    await expect(
      as("ql", "insert into public.invites (code, org_id, role, created_by) values ('DE_DOAN', $1, 'manager', $2)", [org, users.ql]),
    ).rejects.toThrow(/permission denied/);
    await expect(as("ql", "update public.invites set role = 'manager' where code = $1", [code])).rejects.toThrow(/permission denied/);
    await as("ql", "update public.invites set revoked = true where code = $1", [code]);
    expect((await as<{ revoked: boolean }>("chu", "select revoked from public.invites where code = $1", [code]))[0]!.revoked).toBe(true);

    // Chủ không tự hạ vai; không ai đổi email / công ty của thành viên.
    await as("chu", "update public.members set role = 'manager' where user_id = $1", [users.chu]);
    expect((await as<{ role: string }>("chu", "select role from public.members where user_id = $1", [users.chu]))[0]!.role).toBe("owner");
    await expect(as("chu", "update public.members set email = 'gia@vd.vn' where user_id = $1", [users.nv])).rejects.toThrow(/permission denied/);
    await expect(as("ql", "update public.orgs set created_at = now() where id = $1", [org])).rejects.toThrow(/permission denied/);

    // Chuyển quyền chủ: chỉ chủ làm được; chủ cũ thành quản lý.
    await expect(as("ql", "select public.transfer_owner($1, $2)", [org, users.ql])).rejects.toThrow(/Chỉ chủ/);
    await as("chu", "select public.transfer_owner($1, $2)", [org, users.ql]);
    const roles = await as<{ user_id: string; role: string }>("ql", "select user_id, role from public.members");
    expect(roles.find((r) => r.user_id === users.ql)!.role).toBe("owner");
    expect(roles.find((r) => r.user_id === users.chu)!.role).toBe("manager");
  });

  it("gỡ thành viên thì máy của họ biến khỏi danh sách", async () => {
    const { as, users } = await setup();
    const [{ id: org }] = await as<{ id: string }>("chu", "select public.create_org('NSG', '') as id");
    const [{ code }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'sales') as code", [org]);
    await as("nv", "select * from public.join_org($1, '')", [code]);
    await as("nv", "insert into public.devices (id, org_id, user_id) values ($1, $2, $3)", [crypto.randomUUID(), org, users.nv]);
    expect(await as("chu", "select 1 from public.devices")).toHaveLength(1);
    await as("chu", "delete from public.members where user_id = $1", [users.nv]);
    expect(await as("chu", "select 1 from public.devices")).toHaveLength(0);
  });

  it("máy chạy app: mỗi người chỉ ghi máy của mình; mã mời hết hạn / thu hồi thì không vào được", async () => {
    const { as, db, users } = await setup();
    const [{ id: org }] = await as<{ id: string }>("chu", "select public.create_org('NSG', '') as id");
    const [{ code }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'sales') as code", [org]);
    await as("nv", "select * from public.join_org($1, '')", [code]);
    const dev = crypto.randomUUID();
    await as("nv", "insert into public.devices (id, org_id, user_id, name) values ($1, $2, $3, 'Laptop Hưng')", [dev, org, users.nv]);
    await expect(as("nv", "insert into public.devices (id, org_id, user_id) values ($1, $2, $3)", [crypto.randomUUID(), org, users.chu])).rejects.toThrow();
    await as("chu", "update public.devices set name = 'đổi' where id = $1", [dev]);
    expect((await as<{ name: string }>("chu", "select name from public.devices where id = $1", [dev]))[0]!.name).toBe("Laptop Hưng");

    await as("chu", "update public.invites set revoked = true where code = $1", [code]);
    await expect(as("nv2", "select * from public.join_org($1, '')", [code])).rejects.toThrow(/hết hạn/);
    const [{ code: c2 }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'sales') as code", [org]);
    await db.query("update public.invites set expires_at = now() - interval '1 day' where code = $1", [c2]);
    await expect(as("nv2", "select * from public.join_org($1, '')", [c2])).rejects.toThrow(/hết hạn/);
    await expect(as("khac", "select * from public.join_org('KHONGCO', '')")).rejects.toThrow(/không đúng/);
  });
});

describe("RLS nick Zalo và quyền theo nick (đợt A)", () => {
  /** Công ty có chủ, quản lý, 2 nhân viên; máy chung của chủ chạy 2 nick công ty, máy của nv chạy 1 nick. */
  async function company() {
    const t = await setup();
    const { as, users } = t;
    const [{ id: org }] = await as<{ id: string }>("chu", "select public.create_org('NSG', '') as id");
    const [{ code: qlCode }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'manager') as code", [org]);
    const [{ code }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'sales') as code", [org]);
    await as("ql", "select * from public.join_org($1, '')", [qlCode]);
    await as("nv", "select * from public.join_org($1, '')", [code]);
    await as("nv2", "select * from public.join_org($1, '')", [code]);
    const mayChung = crypto.randomUUID();
    const mayNv = crypto.randomUUID();
    await as("chu", "insert into public.devices (id, org_id, user_id, name) values ($1, $2, $3, 'Máy văn phòng')", [mayChung, org, users.chu]);
    await as("nv", "insert into public.devices (id, org_id, user_id, name) values ($1, $2, $3, 'Laptop Hưng')", [mayNv, org, users.nv]);
    const [{ id: cskh }] = await as<{ id: string }>("chu", "insert into public.zalo_accounts (org_id, device_id, local_id, name) values ($1, $2, 1, 'CSKH') returning id", [org, mayChung]);
    await as("chu", "insert into public.zalo_accounts (org_id, device_id, local_id, name) values ($1, $2, 2, 'Bot')", [org, mayChung]);
    const [{ id: nickNv }] = await as<{ id: string }>("nv", "insert into public.zalo_accounts (org_id, device_id, local_id, name) values ($1, $2, 1, 'Hưng Sales') returning id", [org, mayNv]);
    return { ...t, org, mayChung, mayNv, cskh, nickNv };
  }

  it("máy chỉ ghi nick của máy mình; nhân viên không tự cấp quyền; quản lý giao được", async () => {
    const { as, users, org, mayChung, cskh } = await company();
    await expect(as("nv", "insert into public.zalo_accounts (org_id, device_id, local_id, name) values ($1, $2, 9, 'giả')", [org, mayChung])).rejects.toThrow(/row-level security/);
    await expect(as("nv", "insert into public.account_grants (account_id, org_id, user_id, level) values ($1, $2, $3, 'quan_tri')", [cskh, org, users.nv])).rejects.toThrow(/row-level security/);
    await as("ql", "insert into public.account_grants (account_id, org_id, user_id, level) values ($1, $2, $3, 'cham')", [cskh, org, users.nv]);
    expect(await as("nv", "select * from public.my_grants($1)", [mayChung])).toEqual([{ local_id: 1, level: "cham", perms: ["so_dien_thoai", "so_lieu", "luu_crm"], is_device_owner: false, role: "sales", locked: false }]);
    // Nhân viên khác không có quyền nào, không đọc được quyền của người khác.
    expect(await as("nv2", "select * from public.my_grants($1)", [mayChung])).toEqual([]);
    expect(await as("nv2", "select * from public.account_grants")).toEqual([]);
    // Chủ máy và quản lý luôn quản trị mọi nick công ty trên máy.
    expect((await as<{ level: string }>("chu", "select * from public.my_grants($1) order by local_id", [mayChung])).map((r) => [r.local_id, r.level, r.is_device_owner])).toEqual([
      [1, "quan_tri", true],
      [2, "quan_tri", true],
    ]);
    expect((await as<{ level: string }>("ql", "select level from public.my_grants($1)", [mayChung])).every((r) => r.level === "quan_tri")).toBe(true);
  });

  it("nick riêng của nhân viên (đã bật thuộc công ty): quản lý vào được; chủ máy thấy ai được giao; gỡ thành viên thì mất quyền", async () => {
    const { as, users, org, mayNv, nickNv, cskh } = await company();
    expect(await as<{ level: string }>("ql", "select level from public.my_grants($1)", [mayNv])).toEqual([{ level: "quan_tri" }]);
    await as("chu", "insert into public.account_grants (account_id, org_id, user_id, level) values ($1, $2, $3, 'xem')", [nickNv, org, users.nv2]);
    expect(await as("nv", "select user_id, level from public.account_grants")).toEqual([{ user_id: users.nv2, level: "xem" }]);
    // Nick của máy khác (máy chung) mà nv2 chỉ có quyền trên máy nv: không lẫn sang.
    await as("chu", "insert into public.account_grants (account_id, org_id, user_id, level) values ($1, $2, $3, 'cham')", [cskh, org, users.nv2]);
    expect(await as("nv2", "select level from public.my_grants($1)", [mayNv])).toEqual([{ level: "xem" }]);
    await as("chu", "delete from public.members where user_id = $1", [users.nv2]);
    expect(await as("chu", "select 1 from public.account_grants where user_id = $1", [users.nv2])).toHaveLength(0);
    expect(await as("nv2", "select * from public.my_grants($1)", [mayNv])).toEqual([]);
    // Người ngoài công ty không có gì.
    expect(await as("khac", "select * from public.my_grants($1)", [mayNv])).toEqual([]);
    expect(await as("khac", "select * from public.zalo_accounts")).toEqual([]);
  });

  it("máy ngắt kết nối (xoá máy) thì nick và quyền trên máy đó mất theo", async () => {
    const { as, users, org, mayNv, nickNv } = await company();
    await as("chu", "insert into public.account_grants (account_id, org_id, user_id, level) values ($1, $2, $3, 'xem')", [nickNv, org, users.nv2]);
    await as("nv", "delete from public.devices where id = $1", [mayNv]);
    expect(await as("chu", "select 1 from public.zalo_accounts where device_id = $1", [mayNv])).toHaveLength(0);
    expect(await as("chu", "select 1 from public.account_grants")).toHaveLength(0);
  });
});

describe("RLS ô quyền và khoá thành viên (phân quyền kiểu Pancake)", () => {
  async function company() {
    const t = await setup();
    const { as, users } = t;
    const [{ id: org }] = await as<{ id: string }>("chu", "select public.create_org('NSG', '') as id");
    const [{ code: qlCode }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'manager') as code", [org]);
    const [{ code }] = await as<{ code: string }>("chu", "select public.create_invite($1, 'sales') as code", [org]);
    await as("ql", "select * from public.join_org($1, '')", [qlCode]);
    await as("nv", "select * from public.join_org($1, '')", [code]);
    const may = crypto.randomUUID();
    await as("chu", "insert into public.devices (id, org_id, user_id, name) values ($1, $2, $3, 'Máy văn phòng')", [may, org, users.chu]);
    const [{ id: nick }] = await as<{ id: string }>("chu", "insert into public.zalo_accounts (org_id, device_id, local_id, name) values ($1, $2, 1, 'CSKH') returning id", [org, may]);
    return { ...t, org, may, nick };
  }

  it("ô quyền: mặc định theo mức, quản lý đặt riêng được, ô lạ bị chặn, nhân viên không tự thêm ô", async () => {
    const { as, users, org, may, nick } = await company();
    await as("ql", "insert into public.account_grants (account_id, org_id, user_id, level) values ($1, $2, $3, 'xem')", [nick, org, users.nv]);
    expect((await as<{ perms: string[] }>("nv", "select perms from public.my_grants($1)", [may]))[0]!.perms).toEqual(["so_lieu"]);
    await as("ql", "update public.account_grants set perms = array['so_dien_thoai', 'tinh_cach'] where user_id = $1", [users.nv]);
    expect((await as<{ perms: string[] }>("nv", "select perms from public.my_grants($1)", [may]))[0]!.perms).toEqual(["so_dien_thoai", "tinh_cach"]);
    await expect(as("ql", "update public.account_grants set perms = array['xoa_cong_ty'] where user_id = $1", [users.nv])).rejects.toThrow(/perms_valid/);
    await as("nv", "update public.account_grants set perms = array['xuat_du_lieu'] where user_id = $1", [users.nv]);
    expect((await as<{ perms: string[] }>("nv", "select perms from public.my_grants($1)", [may]))[0]!.perms).toEqual(["so_dien_thoai", "tinh_cach"]);
    // Quản lý luôn đủ ô.
    expect((await as<{ perms: string[] }>("ql", "select perms from public.my_grants($1)", [may]))[0]!.perms).toHaveLength(6);
  });

  it("khoá: người bị khoá mất quyền đọc, app nhận dòng báo khoá; mở khoá thì quyền cũ còn nguyên; không ai khoá chủ hay tự khoá mình", async () => {
    const { as, users, org, may, nick } = await company();
    await as("ql", "insert into public.account_grants (account_id, org_id, user_id, level) values ($1, $2, $3, 'cham')", [nick, org, users.nv]);
    await as("ql", "update public.members set locked = true where user_id = $1", [users.nv]);
    expect(await as("nv", "select local_id, locked from public.my_grants($1)", [may])).toEqual([{ local_id: null, locked: true }]);
    expect(await as("nv", "select * from public.members")).toEqual([]);
    expect(await as("nv", "select * from public.zalo_accounts")).toEqual([]);
    await as("nv", "update public.members set locked = false where user_id = $1", [users.nv]);
    expect((await as<{ locked: boolean }>("chu", "select locked from public.members where user_id = $1", [users.nv]))[0]!.locked).toBe(true);
    await as("ql", "update public.members set locked = false where user_id = $1", [users.nv]);
    expect(await as("nv", "select local_id, level, locked from public.my_grants($1)", [may])).toEqual([{ local_id: 1, level: "cham", locked: false }]);

    await as("ql", "update public.members set locked = true where user_id = $1", [users.chu]);
    expect((await as<{ locked: boolean }>("chu", "select locked from public.members where user_id = $1", [users.chu]))[0]!.locked).toBe(false);
    await as("ql", "update public.members set locked = true where user_id = $1", [users.ql]);
    expect((await as<{ locked: boolean }>("chu", "select locked from public.members where user_id = $1", [users.ql]))[0]!.locked).toBe(false);
    await expect(as("chu", "update public.members set locked = true where user_id = $1", [users.chu])).resolves.toEqual([]);
    expect((await as<{ locked: boolean }>("chu", "select locked from public.members where user_id = $1", [users.chu]))[0]!.locked).toBe(false);
  });
});
