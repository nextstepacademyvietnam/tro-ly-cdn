import type { FastifyInstance } from "fastify";
import type { AccountManager } from "../../channels/zalo/accounts.js";
import type { CareStore } from "../../care/store.js";
import { INSIGHT_KINDS, type InsightKind } from "../../insight/prompt.js";
import { buildReport, htmlToPdf, rangeLabel, reportHtml, reportXlsx } from "../../insight/report.js";
import { type InsightService, LOOKBACK_CHOICES, vnDayStart } from "../../insight/service.js";
import type { InsightStore } from "../../insight/store.js";
import type { Settings } from "../settings.js";

const DAY = 86_400_000;
type RangeQuery = { from?: string; to?: string; days?: string; kinds?: string };

/** Khoảng thời gian: from/to (ms) hoặc N ngày gần nhất tính theo ngày Việt Nam (mặc định 30). */
export function parseRange(q: RangeQuery, now = Date.now()): { from: number; to: number; kinds: InsightKind[] } {
  const kinds = (q.kinds ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((k): k is InsightKind => INSIGHT_KINDS.includes(k as InsightKind));
  const from = Number(q.from);
  const to = Number(q.to);
  if (Number.isFinite(from) && Number.isFinite(to) && from > 0 && to > from) return { from, to, kinds };
  const days = Math.min(365, Math.max(1, Number(q.days) || 30));
  return { from: vnDayStart(now) - (days - 1) * DAY, to: now + 1, kinds };
}

export const insightEnabledKey = (id: number) => `insight.enabled.${id}`;
export const insightLookbackKey = (id: number) => `insight.lookbackDays.${id}`;

/** Insight khách hàng: chủ đề, câu nguyên văn, đánh giá của AI, xuất PDF / Excel. */
export function registerInsightRoutes(
  app: FastifyInstance,
  deps: { store: InsightStore; service: InsightService; accounts: AccountManager; care: CareStore; settings: Settings },
) {
  const { store, service, accounts, care, settings } = deps;
  const fail = (msg: string, code = 409) => Object.assign(new Error(msg), { statusCode: code });

  const look = (accountId: number) => {
    const acc = accounts.replierAccount(accountId);
    return {
      accountName: accounts.list().find((a) => a.id === accountId)?.name ?? acc?.ownerName() ?? "",
      customerName: (t: string) => acc?.inbox.conversation(t)?.name ?? "",
      stage: (t: string) => care.get(accountId, t)?.stage ?? "",
    };
  };

  app.get<{ Querystring: RangeQuery }>("/api/insight", async (req) => {
    const id = req.accountId;
    const r = parseRange(req.query);
    const l = look(id);
    const topics = store.topicStats(id, r).map((t) => ({
      ...t,
      top: store.quotes(id, { ...r, topicId: t.id, limit: 3 }).map((q) => ({ ...q, customer: l.customerName(q.threadId) })),
    }));
    const saved = store.report(id, r.from, r.to);
    return {
      enabled: settings.get<boolean>(insightEnabledKey(id)) ?? true,
      progress: service.progress(id),
      range: { from: r.from, to: r.to, label: rangeLabel(r.from, r.to) },
      totals: store.totals(id, r),
      byKind: store.kindStats(id, r),
      daily: store.daily(id, r),
      topics,
      assessment: saved ? { ...(saved.data as object), createdAt: saved.createdAt } : null,
    };
  });

  app.get<{ Params: { id: string }; Querystring: RangeQuery }>("/api/insight/topics/:id", async (req) => {
    const r = parseRange(req.query);
    const l = look(req.accountId);
    return {
      quotes: store
        .quotes(req.accountId, { ...r, topicId: Number(req.params.id) })
        .map((q) => ({ ...q, customer: l.customerName(q.threadId), stage: l.stage(q.threadId) })),
    };
  });

  app.put<{ Body: { enabled?: boolean; lookbackDays?: number } }>("/api/insight/settings", async (req) => {
    const b = req.body ?? {};
    if (b.enabled !== undefined) settings.set(insightEnabledKey(req.accountId), Boolean(b.enabled));
    if (b.lookbackDays !== undefined) {
      if (!LOOKBACK_CHOICES.includes(Number(b.lookbackDays))) throw fail("Chọn 1, 2, 7 hoặc 30 ngày", 400);
      settings.set(insightLookbackKey(req.accountId), Number(b.lookbackDays));
    }
    return { ok: true };
  });

  app.post<{ Body: RangeQuery }>("/api/insight/assess", async (req) => {
    const r = parseRange(req.body ?? {});
    try {
      const a = await service.assess(req.accountId, r, rangeLabel(r.from, r.to));
      return { assessment: { ...a, createdAt: Date.now() } };
    } catch (err) {
      throw fail((err as Error).message);
    }
  });

  app.delete<{ Params: { id: string } }>("/api/insight/quotes/:id", async (req) => {
    if (!store.removeQuote(req.accountId, Number(req.params.id))) throw fail("Không có câu này", 404);
    return { ok: true };
  });

  app.get<{ Querystring: RangeQuery & { format?: string; names?: string } }>("/api/insight/export", async (req, reply) => {
    const r = parseRange(req.query);
    const names = req.query.names === "1";
    const host = req.headers.host ?? "127.0.0.1:3000";
    const data = buildReport(store, req.accountId, { ...r, names, appUrl: `${req.protocol}://${host}` }, look(req.accountId));
    if (!data.topics.length) throw fail("Chưa có ý nào của khách trong khoảng thời gian này");
    const d = new Date(r.to - 1 + 7 * 3_600_000).toISOString().slice(0, 10);
    const base = `insight-khach-hang-${d}${names ? "" : "-an-ten"}`;
    const format = req.query.format ?? "pdf";
    if (format === "xlsx") {
      return reply
        .header("content-type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header("content-disposition", `attachment; filename="${base}.xlsx"`)
        .send(reportXlsx(data));
    }
    const html = reportHtml(data);
    if (format === "html") return reply.header("content-type", "text/html; charset=utf-8").send(html);
    try {
      const pdf = await htmlToPdf(html);
      return reply.header("content-type", "application/pdf").header("content-disposition", `attachment; filename="${base}.pdf"`).send(pdf);
    } catch (err) {
      throw fail(`${(err as Error).message}. Có thể xuất bản HTML rồi in (Ctrl+P → Lưu PDF).`, 500);
    }
  });
}
