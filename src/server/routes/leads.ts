import type { FastifyInstance, FastifyRequest } from "fastify";
import { LEAD_ZALO_LABEL, type LeadService } from "../../lead/service.js";
import { LEAD_SIGNALS, LEVEL_LABEL, SIGNAL_META, STATE_LABEL, isLeadMark } from "../../lead/score.js";

/**
 * Chấm điểm tiềm năng khách. Xem / tick tay theo hội thoại nằm dưới /api/zalo/conversations/:id/ (mức Chăm khách để sửa,
 * luật ở src/org/access.ts); thang điểm dùng chung cả app (đọc: ai cũng được, sửa: quản trị).
 */
export function registerLeadRoutes(app: FastifyInstance, leads: LeadService) {
  const author = (req: FastifyRequest) => req.user?.org?.name || req.user?.org?.email || req.user?.username || "Chủ";
  const meta = () => {
    const cfg = leads.config();
    return {
      config: cfg,
      signals: LEAD_SIGNALS.map((s) => ({ key: s, ...SIGNAL_META[s], points: cfg.points[s], defaultPoints: SIGNAL_META[s].points })),
      states: Object.entries(STATE_LABEL).map(([key, label]) => ({ key, label })),
      levels: LEVEL_LABEL,
    };
  };
  const zaloMeta = (accountId: number) => ({
    zaloSync: leads.zaloSync(),
    zaloLabels: LEAD_ZALO_LABEL,
    zaloPending: leads.zaloPending(accountId),
    zaloConflict: leads.zaloConflict(accountId),
  });

  app.get<{ Params: { id: string } }>("/api/zalo/conversations/:id/lead", async (req) => ({ lead: leads.get(req.accountId, req.params.id), ...meta() }));

  app.put<{ Params: { id: string }; Body: { mark?: string; value?: boolean | null } }>("/api/zalo/conversations/:id/lead", async (req, reply) => {
    const { mark, value } = req.body ?? {};
    if (!isLeadMark(mark)) return reply.code(400).send({ error: "Tín hiệu không hợp lệ" });
    if (value !== true && value !== false && value !== null) return reply.code(400).send({ error: "Thiếu giá trị" });
    leads.setMark(req.accountId, req.params.id, mark, value, author(req));
    return { lead: leads.get(req.accountId, req.params.id) };
  });

  app.get("/api/leads/rising", async (req) => ({ rising: leads.rising(req.accountId) }));
  app.get("/api/leads/config", async (req) => ({ ...meta(), ...zaloMeta(req.accountId) }));
  app.put<{ Body: { zaloSync?: unknown } & Record<string, unknown> }>("/api/leads/config", async (req) => {
    const body = req.body ?? {};
    // Chỉ bật / tắt đồng bộ nhãn thì không đụng thang điểm; còn lại (kể cả {} = về mặc định) là lưu thang điểm.
    if (typeof body.zaloSync === "boolean") leads.setZaloSync(body.zaloSync);
    else leads.setConfig(body);
    return { ...meta(), ...zaloMeta(req.accountId) };
  });
}
