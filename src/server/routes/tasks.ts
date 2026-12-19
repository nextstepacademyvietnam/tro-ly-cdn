import type { FastifyInstance, FastifyRequest } from "fastify";
import { RECENT_REASON, TaskService } from "../../tasks/service.js";
import type { Task } from "../../tasks/store.js";

/**
 * Trang Nhiệm vụ: danh sách, chi tiết (người nhận, phản hồi), duyệt / sửa kế hoạch, tạm dừng, chạy tiếp, kết thúc.
 * Chỉ chủ máy và quản lý (luật ở src/org/access.ts); quản lý chỉ thấy nhiệm vụ của nick được giao.
 */
export function registerTaskRoutes(app: FastifyInstance, d: { tasks: TaskService; accountIds: () => number[]; accountName: (id: number) => string }) {
  const allowed = (req: FastifyRequest) => (!req.access || req.access.owner ? d.accountIds() : [...req.access.levels.keys()]);
  const view = (t: Task) => ({
    ...t,
    accountName: d.accountName(t.accountId),
    targetText: TaskService.targetText(t.target),
    progress: d.tasks.store.progress(t.id),
    /** Người bị bỏ vì vừa nhận tin: kế hoạch chờ duyệt có nút gửi cả những người này. */
    recentSkipped: t.status === "cho_duyet" ? (t.skipped.find((s) => s.reason === RECENT_REASON)?.count ?? 0) : 0,
    recentNotes: d.tasks.recentNotes(t),
  });
  const own = (req: FastifyRequest, id: number): Task => {
    const t = d.tasks.store.get(id);
    if (!t || !allowed(req).includes(t.accountId)) throw Object.assign(new Error("Không có nhiệm vụ này"), { statusCode: 404 });
    return t;
  };

  app.get("/api/tasks", async (req) => ({ tasks: d.tasks.store.list(allowed(req), 100).map(view) }));

  app.get<{ Params: { id: string } }>("/api/tasks/:id", async (req) => {
    const t = own(req, Number(req.params.id));
    return { task: view(t), recipients: d.tasks.store.recipients(t.id) };
  });

  /** Sửa kế hoạch trước khi duyệt: tin mẫu, giờ bắt đầu, số lượt, số ngày chờ. */
  app.put<{ Params: { id: string }; Body: { samples?: string[]; startAt?: number; maxTurns?: number; replyDays?: number } }>("/api/tasks/:id", async (req, reply) => {
    const t = own(req, Number(req.params.id));
    if (t.status !== "cho_duyet") return reply.code(400).send({ error: "Chỉ sửa được kế hoạch đang chờ duyệt" });
    const b = req.body ?? {};
    const samples = Array.isArray(b.samples) ? b.samples.map((x) => String(x).trim().slice(0, 2000)).filter(Boolean).slice(0, 5) : undefined;
    if (samples && !samples.length) return reply.code(400).send({ error: "Cần ít nhất một tin mẫu" });
    d.tasks.store.update(t.id, {
      samples,
      startAt: b.startAt === undefined ? undefined : Math.max(0, Number(b.startAt) || 0),
      maxTurns: b.maxTurns === undefined ? undefined : Math.min(10, Math.max(1, Number(b.maxTurns) || 3)),
      replyDays: b.replyDays === undefined ? undefined : Math.min(14, Math.max(1, Number(b.replyDays) || 3)),
    });
    return { task: view(d.tasks.store.get(t.id)!) };
  });

  const act = (path: string, fn: (id: number) => Task | Promise<Task>) =>
    app.post<{ Params: { id: string } }>(`/api/tasks/:id/${path}`, async (req, reply) => {
      const t = own(req, Number(req.params.id));
      try {
        return { task: view(await fn(t.id)) };
      } catch (err) {
        return reply.code(400).send({ error: (err as Error).message });
      }
    });
  act("approve", (id) => d.tasks.approve(id));
  act("include-recent", (id) => d.tasks.includeRecent(id));
  act("pause", (id) => d.tasks.pause(id));
  act("resume", (id) => d.tasks.resume(id));
  act("cancel", (id) => d.tasks.cancel(id));
  act("finish", (id) => d.tasks.finish(id));
}
