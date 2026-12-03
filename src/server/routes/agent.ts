import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Agent } from "../../agent/brain.js";
import type { AgentStore } from "../../agent/store.js";
import type { MorningSuggester } from "../../agent/morning.js";
import { DocumentError, MAX_FILE_BYTES, extractTextOrOcr } from "../../core/documents.js";
import type { Engine } from "../../engines/index.js";

/**
 * Trang Trợ lý: trò chuyện với trợ lý nhân sự. Chỉ chủ máy và quản lý (luật ở src/org/access.ts). Mỗi người nhiều đoạn
 * chat: chủ máy là "may" (đoạn "Zalo" nhận lệnh từ Cloud của tôi), quản lý đăng nhập bằng email thì theo email.
 */
export function registerAgentRoutes(
  app: FastifyInstance,
  d: { agent: Agent; store: AgentStore; engine?: () => Engine | null; morning?: MorningSuggester; accountIds: () => number[]; log?: (msg: string, extra?: object) => void },
) {
  const who = (req: FastifyRequest) => (req.access && !req.access.owner && req.user?.org ? `org:${req.user.org.email}` : "may");
  const accounts = (req: FastifyRequest) => (!req.access || req.access.owner ? d.accountIds() : [...req.access.levels.keys()]);
  const author = (req: FastifyRequest) => req.user?.org?.name || req.user?.org?.email || req.user?.username || "Chủ";

  app.get<{ Querystring: { thread?: string; before?: string } }>("/api/agent", async (req) => {
    const w = who(req);
    const threads = d.store.threads(w);
    const asked = Number(req.query.thread);
    const threadId = asked && threads.some((t) => t.id === asked) ? asked : (threads[0]?.id ?? 0);
    const since = threadId ? d.agent.busy(w, threadId) : 0;
    return {
      threads,
      threadId,
      messages: threadId ? d.store.recent(w, 80, Number(req.query.before) || undefined, threadId) : [],
      memories: d.store.memories(),
      busy: since > 0,
      busySince: since,
    };
  });

  // ---------- Đoạn chat ----------
  app.post<{ Body: { title?: string } }>("/api/agent/threads", async (req) => ({ id: d.store.createThread(who(req), String(req.body?.title ?? "")) }));

  app.put<{ Params: { id: string }; Body: { title?: string } }>("/api/agent/threads/:id", async (req, reply) => {
    const title = String(req.body?.title ?? "").trim();
    if (!title) return reply.code(400).send({ error: "Tên đoạn chat không được trống" });
    if (!d.store.renameThread(who(req), Number(req.params.id), title)) return reply.code(404).send({ error: "Không có đoạn chat này" });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/agent/threads/:id", async (req, reply) => {
    if (!d.store.deleteThread(who(req), Number(req.params.id))) return reply.code(404).send({ error: "Không có đoạn chat này" });
    return { ok: true };
  });

  // ---------- Tin nhắn, file ----------
  app.post<{ Body: { text?: string; threadId?: number; files?: number[] } }>("/api/agent/messages", async (req, reply) => {
    const files = (Array.isArray(req.body?.files) ? req.body.files : []).map(Number).filter(Boolean).slice(0, 5);
    const text = String(req.body?.text ?? "").trim().slice(0, 4000) || (files.length ? "Em đọc file này giúp chị." : "");
    if (!text) return reply.code(400).send({ error: "Bạn chưa nhập gì" });
    const w = who(req);
    const threadId = Number(req.body?.threadId) || d.store.createThread(w, "");
    // Trả về ngay; trang hỏi lại tới khi trợ lý trả lời xong (máy AI qua gói Claude / ChatGPT có thể mất cả phút).
    void d.agent
      .chat({ who: w, threadId, text, files, channel: "app", author: author(req), accounts: accounts(req), current: req.accountId })
      .catch((err) => d.log?.("Lỗi Trợ lý", { err: String(err) }));
    return { ok: true, threadId };
  });

  /** File chủ gửi trong chat (PDF, Word .docx, txt, md): rút chữ, giữ để trợ lý đọc và đề xuất lưu. */
  app.post<{ Body: { name?: string; dataBase64?: string } }>("/api/agent/files", { bodyLimit: Math.ceil(MAX_FILE_BYTES * 1.4) }, async (req, reply) => {
    const name = (req.body?.name ?? "").split(/[\\/]/).pop()?.trim().slice(0, 200) ?? "";
    if (!name || !req.body?.dataBase64) return reply.code(400).send({ error: "Thiếu file" });
    const data = Buffer.from(req.body.dataBase64, "base64");
    try {
      const text = await extractTextOrOcr(name, data, d.engine?.());
      if (!text.trim()) return reply.code(400).send({ error: "File không có chữ đọc được (có thể là PDF dạng ảnh scan)" });
      return d.store.addFile(who(req), name, text, data.length);
    } catch (err) {
      if (err instanceof DocumentError) return reply.code(400).send({ error: err.message });
      throw err;
    }
  });

  app.post<{ Params: { id: string } }>("/api/agent/messages/:id/undo", async (req, reply) => {
    try {
      return { text: await d.agent.undoMessage(who(req), Number(req.params.id)) };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  /** Lưu các mục đã tick trên thẻ "đề xuất lưu". */
  app.post<{ Params: { id: string }; Body: { indexes?: number[] } }>("/api/agent/messages/:id/save", async (req, reply) => {
    const indexes = (Array.isArray(req.body?.indexes) ? req.body.indexes : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
    if (!indexes.length) return reply.code(400).send({ error: "Chưa chọn mục nào" });
    try {
      return { results: await d.agent.saveProposal(who(req), Number(req.params.id), indexes, accounts(req), author(req)) };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  /** "Đề xuất việc hôm nay" ngay (không chờ 8:00): tạo một đoạn chat đề xuất. */
  app.post("/api/agent/suggest", async (req, reply) => {
    if (!d.morning) return reply.code(400).send({ error: "Chưa bật đề xuất việc" });
    try {
      const threadId = await d.morning.run(who(req), accounts(req), false);
      if (threadId === null) return reply.code(400).send({ error: "Chưa đề xuất được (chưa nối mô hình AI, hoặc đang đề xuất)" });
      return { threadId };
    } catch (err) {
      return reply.code(400).send({ error: `Máy AI lỗi: ${(err as Error).message}` });
    }
  });

  app.delete<{ Params: { id: string } }>("/api/agent/memory/:id", async (req, reply) => {
    if (!d.store.forget(Number(req.params.id))) return reply.code(404).send({ error: "Không có điều nhớ này" });
    return { ok: true };
  });
}
