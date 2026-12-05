import type { FastifyInstance } from "fastify";
import type { OrgConnection } from "../../org/connection.js";
import type { Tunnel, TunnelConfig } from "../../org/tunnel.js";

/** Kết nối doanh nghiệp: nối app trên máy với công ty (Supabase), xem trạng thái, ngắt kết nối. */
export function registerOrgRoutes(
  app: FastifyInstance,
  org: OrgConnection,
  nicks?: { setShared(accountId: number, on: boolean): void; shared(): number[]; tunnel?: Tunnel },
) {
  const fail = (err: unknown, code = 400) => Object.assign(new Error((err as Error).message), { statusCode: code });

  app.get("/api/org", async () => org.status());

  app.post<{ Body: { code?: string; email?: string } }>("/api/org/start", async (req) => {
    try {
      await org.begin(String(req.body?.code ?? ""), String(req.body?.email ?? ""));
    } catch (err) {
      throw fail(err);
    }
    return org.status();
  });

  app.post<{ Body: { token?: string; displayName?: string } }>("/api/org/verify", async (req) => {
    try {
      return await org.verify(String(req.body?.token ?? ""), String(req.body?.displayName ?? ""));
    } catch (err) {
      throw fail(err);
    }
  });

  // Nối lại khi phiên của máy hỏng: mã mới gửi về email đã nối, giữ nguyên máy (không ngắt kết nối, không cần mã mời).
  app.post("/api/org/reconnect/start", async () => {
    try {
      await org.beginReconnect();
    } catch (err) {
      throw fail(err);
    }
    return org.status();
  });
  app.post<{ Body: { token?: string } }>("/api/org/reconnect/verify", async (req) => {
    try {
      return await org.verifyReconnect(String(req.body?.token ?? ""));
    } catch (err) {
      throw fail(err);
    }
  });

  app.post("/api/org/cancel", async () => {
    org.cancel();
    return org.status();
  });

  app.post("/api/org/sync", async () => {
    await org.heartbeat();
    return org.status();
  });

  // Nick nào "thuộc công ty" (chủ / quản lý giao quyền được, quản lý đọc được hội thoại). Chỉ chủ máy đổi.
  app.get("/api/org/shared", async () => ({ shared: nicks?.shared() ?? [] }));
  app.put<{ Params: { id: string }; Body: { on?: boolean } }>("/api/org/shared/:id", async (req) => {
    nicks?.setShared(Number(req.params.id), Boolean(req.body?.on));
    return { shared: nicks?.shared() ?? [] };
  });

  // Mở app từ xa qua Cloudflare Tunnel (chỉ chủ máy: mọi đường /api/org đều là việc của máy).
  app.get("/api/org/tunnel", async () => nicks?.tunnel?.status() ?? null);
  app.put<{ Body: Partial<TunnelConfig> }>("/api/org/tunnel", async (req) => {
    if (!nicks?.tunnel) throw fail(new Error("Không có tunnel"));
    try {
      return await nicks.tunnel.configure(req.body ?? {});
    } catch (err) {
      throw fail(err);
    }
  });

  app.post("/api/org/disconnect", async () => {
    await org.disconnect();
    return org.status();
  });
}
