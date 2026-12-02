import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Agent } from "../../agent/brain.js";
import type { AgentStore } from "../../agent/store.js";
import type { MorningSuggester } from "../../agent/morning.js";

/**
 * Trang Trợ lý: trò chuyện với trợ lý nhân sự. Chỉ chủ máy và quản lý (luật ở src/org/access.ts). Mỗi người một cuộc
 * trò chuyện: chủ máy là "may" (chung với Zalo Cloud của tôi), quản lý đăng nhập bằng email thì theo email.
 */
export function registerAgentRoutes(
  app: FastifyInstance,
  d: { agent: Agent; store: AgentStore; morning?: MorningSuggester; accountIds: () => number[]; log?: (msg: string, extra?: object) => void },
) {
  const who = (req: FastifyRequest) => (req.access && !req.access.owner && req.user?.org ? `org:${req.user.org.email}` : "may");
  const accounts = (req: FastifyRequest) => (!req.access || req.access.owner ? d.accountIds() : [...req.access.levels.keys()]);
  const author = (req: FastifyRequest) => req.user?.org?.name || req.user?.org?.email || req.user?.username || "Chủ";

  app.get<{ Querystring: { before?: string } }>("/api/agent", async (req) => {
    const w = who(req);
    const since = d.agent.busy(w);
    return {
      messages: d.store.recent(w, 80, Number(req.query.before) || undefined),
      memories: d.store.memories(),
      busy: since > 0,
      busySince: since,
    };
  });

  app.post<{ Body: { text?: string } }>("/api/agent/messages", async (req, reply) => {
    const text = String(req.body?.text ?? "").trim().slice(0, 4000);
    if (!text) return reply.code(400).send({ error: "Bạn chưa nhập gì" });
    const w = who(req);
    // Trả về ngay; trang hỏi lại tới khi trợ lý trả lời xong (máy AI qua gói Claude / ChatGPT có thể mất cả phút).
    void d.agent
      .chat({ who: w, text, channel: "app", author: author(req), accounts: accounts(req), current: req.accountId })
      .catch((err) => d.log?.("Lỗi Trợ lý", { err: String(err) }));
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/agent/messages/:id/undo", async (req, reply) => {
    try {
      return { text: await d.agent.undoMessage(who(req), Number(req.params.id)) };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  /** "Đề xuất việc hôm nay" ngay (không chờ 8:00). */
  app.post("/api/agent/suggest", async (req, reply) => {
    if (!d.morning) return reply.code(400).send({ error: "Chưa bật đề xuất việc" });
    try {
      const id = await d.morning.run(who(req), accounts(req), false);
      if (id === null) return reply.code(400).send({ error: "Chưa đề xuất được (chưa nối mô hình AI, hoặc đang đề xuất)" });
      return { id };
    } catch (err) {
      return reply.code(400).send({ error: `Máy AI lỗi: ${(err as Error).message}` });
    }
  });

  app.delete("/api/agent/messages", async (req) => {
    d.store.clear(who(req));
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/agent/memory/:id", async (req, reply) => {
    if (!d.store.forget(Number(req.params.id))) return reply.code(404).send({ error: "Không có điều nhớ này" });
    return { ok: true };
  });
}
