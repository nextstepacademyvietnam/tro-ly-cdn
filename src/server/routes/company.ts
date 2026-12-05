import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  type CompanyCtx,
  addGrant,
  createInvite,
  loadCompany,
  removeGrant,
  removeDevice,
  removeMember,
  revokeInvite,
  transferOwner,
  updateGrant,
  updateMember,
} from "../../org/company.js";
import type { OrgConnection } from "../../org/connection.js";
import type { OrgLogin } from "../../org/login.js";

/**
 * Mục Công ty trong app (thay trang quản lý trên web). Ai đăng nhập bằng email công ty thì lệnh chạy bằng phiên
 * Supabase của chính người đó; mật khẩu máy hoặc chủ máy thì dùng phiên của máy (người đã nối máy vào công ty).
 * Luật thật là RLS trên Supabase, app không tự nới quyền.
 */
export function registerCompanyRoutes(
  app: FastifyInstance,
  d: { org: OrgConnection; orgLogin: () => OrgLogin | null; cookie: (req: FastifyRequest) => string | undefined },
) {
  const fail = (err: unknown, code = 400) => Object.assign(new Error((err as Error).message), { statusCode: code });

  const ctx = async (req: FastifyRequest): Promise<CompanyCtx> => {
    const info = d.org.info();
    if (!info) throw fail(new Error("Máy này chưa nối công ty. Vào Cài đặt → Doanh nghiệp để nối."), 409);
    const base = { orgId: info.orgId, orgName: info.orgName, url: info.url, anonKey: info.anonKey, deviceId: info.deviceId };
    const who = req.user?.org;
    const login = d.orgLogin();
    if (who && login && !login.isDeviceOwner(who.userId)) {
      try {
        return { ...base, client: await login.clientFor(d.cookie(req)!), userId: who.userId };
      } catch (err) {
        throw fail(err, 409);
      }
    }
    try {
      const { client } = await d.org.client();
      return { ...base, client, userId: info.userId };
    } catch (err) {
      throw fail(err, 409);
    }
  };
  const run = async <T>(req: FastifyRequest, fn: (c: CompanyCtx) => Promise<T>): Promise<T> => {
    const c = await ctx(req);
    try {
      return await fn(c);
    } catch (err) {
      throw fail(err);
    }
  };

  app.get("/api/company", async (req) => run(req, loadCompany));

  app.post<{ Body: { role?: string } }>("/api/company/invites", async (req) => run(req, (c) => createInvite(c, req.body?.role ?? "sales")));
  app.delete<{ Params: { code: string } }>("/api/company/invites/:code", async (req) =>
    run(req, async (c) => {
      await revokeInvite(c, req.params.code);
      return { ok: true };
    }),
  );

  app.patch<{ Params: { userId: string }; Body: { role?: string; locked?: boolean } }>("/api/company/members/:userId", async (req) =>
    run(req, async (c) => {
      await updateMember(c, req.params.userId, req.body ?? {});
      d.orgLogin()?.forget();
      return { ok: true };
    }),
  );
  app.delete<{ Params: { userId: string } }>("/api/company/members/:userId", async (req) =>
    run(req, async (c) => {
      await removeMember(c, req.params.userId);
      d.orgLogin()?.forget();
      return { ok: true };
    }),
  );
  app.post<{ Params: { userId: string } }>("/api/company/members/:userId/transfer-owner", async (req) =>
    run(req, async (c) => {
      await transferOwner(c, req.params.userId);
      void d.org.heartbeat();
      return { ok: true };
    }),
  );

  app.delete<{ Params: { id: string } }>("/api/company/devices/:id", async (req) =>
    run(req, async (c) => {
      await removeDevice(c, req.params.id);
      d.orgLogin()?.forget();
      return { ok: true };
    }),
  );

  type GrantBody = { accountId?: string; userId?: string; level?: string; perms?: string[] | null };
  app.post<{ Body: GrantBody }>("/api/company/grants", async (req) =>
    run(req, async (c) => {
      await addGrant(c, req.body ?? {});
      d.orgLogin()?.forget();
      return { ok: true };
    }),
  );
  app.patch<{ Body: GrantBody }>("/api/company/grants", async (req) =>
    run(req, async (c) => {
      await updateGrant(c, req.body ?? {});
      d.orgLogin()?.forget();
      return { ok: true };
    }),
  );
  app.delete<{ Body: GrantBody }>("/api/company/grants", async (req) =>
    run(req, async (c) => {
      await removeGrant(c, req.body ?? {});
      d.orgLogin()?.forget();
      return { ok: true };
    }),
  );
}
