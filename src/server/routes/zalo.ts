import { PERMS, hasPerm } from "../../org/access.js";
import fs from "node:fs";
import path from "node:path";
import { parseStoredAttachment } from "../../channels/zalo/media.js";
import { parseStoredQuote, quoteText } from "../../channels/zalo/protocol.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AccountManager } from "../../channels/zalo/accounts.js";
import { type ProfileStore, resolveProfile } from "../../core/profiles.js";
import type { AssistantStore } from "../../core/assistantStore.js";
import type { CareStore } from "../../care/store.js";
import type { ScheduleStore } from "../../scheduler/store.js";
import { WAIT_LOOKBACK_MS, WAIT_REPLY_MS } from "../../core/waiting.js";
import { DEFAULT_CALL_WORDS, GROUP_OWNER_TAKEOVER_MS, OWNER_TAKEOVER_MS } from "../../core/replyPolicy.js";
import { DEFAULT_SEND_LIMITS, SEND_LIMIT_RANGE, limitsKey, normalizeLimits } from "../../core/sendLimits.js";
import type { Settings } from "../settings.js";
import type { LeadService } from "../../lead/service.js";

declare module "fastify" {
  interface FastifyRequest {
    accountId: number;
  }
}

export function registerAccountRoutes(
  app: FastifyInstance,
  accounts: AccountManager,
  profiles: ProfileStore,
  assistant: AssistantStore,
  schedules?: ScheduleStore,
  care?: CareStore,
  /** Người là admin (chat ra lệnh với bot): không tính là khách chờ trả lời. */
  isAdmin?: (accountId: number, userId: string) => boolean,
  /** Cấu hình (từ gọi trợ lý trong nhóm). */
  settings?: Settings,
  /** Chấm điểm tiềm năng khách (mức + điểm hiện trong danh sách hội thoại). */
  leads?: LeadService,
) {
  const fail = (err: unknown, code = 409) => Object.assign(new Error((err as Error).message), { statusCode: code });
  const svc = (req: FastifyRequest) => {
    try {
      return accounts.get(req.accountId);
    } catch (err) {
      throw fail(err, 404);
    }
  };

  // Tài khoản đang thao tác: header x-cdn-account, mặc định tài khoản đầu tiên.
  app.decorateRequest("accountId", 0);
  app.addHook("preHandler", async (req) => {
    const raw = Number(req.headers["x-cdn-account"] ?? (req.query as { account?: string } | undefined)?.account);
    req.accountId = Number.isInteger(raw) && raw > 0 && accounts.row(raw) ? raw : accounts.firstId();
  });

  // ---------- Tài khoản ----------
  /** Khách chờ trả lời lâu, bỏ hội thoại gắn nhãn "Không bot" (thường là người nhà, nội bộ). */
  const waitingFor = (s: ReturnType<typeof accounts.get>, accountId: number, labels: unknown[] | null, now: number) => {
    const w = s.inbox.waitingReplies(now, WAIT_REPLY_MS, WAIT_LOOKBACK_MS);
    const list = profiles.list(accountId);
    const offTag = profiles.offTag(accountId);
    for (const id of [...w.keys()]) {
      const c = s.inbox.conversation(id);
      if (!c || resolveProfile(c, list, labels, offTag).kind === "off" || isAdmin?.(accountId, id)) w.delete(id);
    }
    return w;
  };

  app.get("/api/accounts", async (req) => ({
    // Quản lý đã khoá người này: giao diện báo rõ thay vì "chưa được giao nick".
    locked: Boolean(req.access?.locked),
    // Nhân viên đăng nhập bằng email công ty: chỉ thấy nick được giao, kèm mức quyền.
    accounts: await Promise.all(accounts.list().filter((a) => !req.access || req.access.owner || req.access.levels.has(a.id)).map(async (a) => {
      const s = accounts.get(a.id);
      const level = !req.access || req.access.owner ? "quan_tri" : (req.access.levels.get(a.id) ?? "xem");
      const st = s.channel.getStatus();
      const counts = s.inbox.counts();
      const draftThreads = new Set(assistant.pendingCounts(a.id).keys());
      const waiting = waitingFor(s, a.id, await s.channel.labels(), Date.now());
      return {
        id: a.id,
        // Mức quyền của người đang xem trên nick này (chủ máy: quan_tri).
        level,
        // Ô quyền (giống Pancake): giao diện ẩn nút người này không dùng được.
        perms: PERMS.filter((p) => !req.access || hasPerm(req.access, a.id, p)),
        name: a.name,
        offTag: a.off_tag,
        state: st.state,
        ownName: st.ownName ?? "",
        paused: assistant.isPaused(a.id),
        unread: assistant.unreadCount(a.id),
        pendingDrafts: assistant.pending(a.id).length,
        // "Cần xử lý" = hội thoại có nháp chờ duyệt, đang chờ người thật, hoặc khách chờ trả lời lâu.
        needsAction: new Set([...draftThreads, ...counts.waitingThreads, ...waiting.keys()]).size,
        unreadConversations: counts.unread,
        activeSchedules: schedules ? schedules.list({ accountId: a.id, status: "active" }).length : 0,
        trackedGroups: accounts.trackedGroupCount(a.id),
        // Khách tới lượt chăm sóc trong hôm nay (số ở mục Chăm sóc).
        careDue: care ? care.dueToday(a.id, Date.now()) : 0,
      };
    })),
  }));

  app.post<{ Body: { name?: string } }>("/api/accounts", async (req) => ({ account: accounts.create(req.body?.name ?? "") }));

  app.put<{ Params: { id: string }; Body: { name?: string; offTag?: string } }>("/api/accounts/:id", async (req) => {
    const id = Number(req.params.id);
    if (!accounts.row(id)) throw fail(new Error("Không có tài khoản này"), 404);
    try {
      if (req.body?.name !== undefined) accounts.rename(id, req.body.name);
      if (req.body?.offTag !== undefined) accounts.setOffTag(id, req.body.offTag);
    } catch (err) {
      throw fail(err, 400);
    }
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/accounts/:id", async (req) => {
    try {
      await accounts.remove(Number(req.params.id));
    } catch (err) {
      throw fail(err, 400);
    }
    return { ok: true };
  });

  // ---------- Kết nối Zalo của tài khoản đang chọn ----------
  app.get("/api/zalo/status", async (req) => {
    const s = svc(req);
    return { ...s.channel.getStatus(), hasSession: s.channel.hasCredentials() };
  });

  app.post("/api/zalo/login", async (req) => {
    try {
      await svc(req).channel.loginWithQr();
    } catch (err) {
      throw fail(err);
    }
    return { ok: true };
  });

  app.post("/api/zalo/reconnect", async (req) => {
    try {
      await svc(req).channel.connect();
    } catch (err) {
      throw fail(err);
    }
    return { ok: true };
  });

  app.post("/api/zalo/logout", async (req) => {
    await svc(req).channel.logout();
    return { ok: true };
  });

  app.get("/api/zalo/groups", async (req) => {
    try {
      return { groups: await svc(req).channel.groups() };
    } catch (err) {
      throw fail(err);
    }
  });

  app.get("/api/zalo/labels", async (req) => {
    const info = await svc(req).channel.labelInfo();
    return { connected: info !== null, labels: (info ?? []).map((l) => l.name), details: info ?? [] };
  });

  // ---------- Cách gọi khách (anh / chị / bạn) ----------
  // Tra nhiều người một lúc (ô soạn lịch gửi xem trước tin cho người nhận).
  app.get<{ Querystring: { ids?: string } }>("/api/contacts", async (req) => {
    const s = svc(req);
    const ids = String(req.query.ids ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 200);
    const out: Record<string, { gender: string; source: string; name: string }> = {};
    for (const id of ids) {
      const c = s.contacts.get(id);
      out[id] = { gender: c?.gender ?? "", source: c?.source ?? "", name: c?.name ?? "" };
    }
    return { contacts: out };
  });

  // Chủ sửa tay: "nam" | "nu" | "" (gọi là bạn) giữ mãi; "auto" trả về theo hồ sơ Zalo.
  app.put<{ Params: { id: string }; Body: { gender?: string } }>("/api/contacts/:id", async (req, reply) => {
    const s = svc(req);
    const g = req.body?.gender;
    if (g === "auto") {
      s.contacts.clearManual(req.params.id);
      await s.contacts.ensure([req.params.id]).catch(() => undefined);
    } else if (g === "nam" || g === "nu" || g === "") {
      s.contacts.setManual(req.params.id, g);
    } else {
      return reply.code(400).send({ error: "Giới tính phải là nam, nu, rỗng (chưa rõ) hoặc auto" });
    }
    const c = s.contacts.get(req.params.id);
    return { gender: c?.gender ?? "", source: c?.source ?? "" };
  });

  // ---------- Hộp thư ----------
  app.get("/api/zalo/conversations", async (req) => {
    const s = svc(req);
    const list = profiles.list(req.accountId);
    const labels = await s.channel.labels();
    const offTag = profiles.offTag(req.accountId);
    const pending = assistant.pendingCounts(req.accountId);
    const since = assistant.pendingSince(req.accountId);
    const first = s.inbox.firstMessageTimes();
    const carePlans = new Map((care?.list(req.accountId) ?? []).map((p) => [p.threadId, p]));
    const now = Date.now();
    const waiting = waitingFor(s, req.accountId, labels, now);
    const leadMap = leads?.all(req.accountId, now);
    return {
      labelsAvailable: labels !== null,
      conversations: s.inbox.conversations().map((c) => {
        const r = resolveProfile(c, list, labels, offTag);
        return {
          ...c,
          pendingDrafts: pending.get(c.thread_id) ?? 0,
          draftSince: since.get(c.thread_id) ?? 0,
          firstMessageAt: first.get(c.thread_id) ?? 0,
          // Lần chăm sóc chủ động tới (0 = chưa có kế hoạch / đang dừng).
          nextCareAt: carePlans.get(c.thread_id)?.status === "active" ? (carePlans.get(c.thread_id)?.nextAt ?? 0) : 0,
          // Cách gọi khách (chỉ chat riêng): giới tính hồ sơ Zalo hoặc chủ sửa tay.
          gender: c.thread_type === "user" ? (s.contacts.get(c.thread_id)?.gender ?? "") : "",
          genderSource: c.thread_type === "user" ? (s.contacts.get(c.thread_id)?.source ?? "") : "",
          waitingHuman: c.handoff_until > now,
          // Trợ lý đang nhường vì bạn vừa nhắn tay: nhường tới mốc này (0 = không nhường).
          ownerUntil: (() => {
            const at = s.inbox.ownerTakeoverAt(c.thread_id);
            const until = at ? at + (c.thread_type === "group" ? GROUP_OWNER_TAKEOVER_MS : OWNER_TAKEOVER_MS) : 0;
            return until > now ? until : 0;
          })(),
          // Khách nhắn mà chưa ai trả lời quá 30 phút: mốc khách bắt đầu chờ (0 = không chờ).
          waitingReplySince: waiting.get(c.thread_id) ?? 0,
          // Mức tiềm năng (chỉ chat riêng).
          lead: (() => {
            const l = c.thread_type === "user" ? leadMap?.get(c.thread_id) : undefined;
            return l ? { level: l.level, score: l.score } : null;
          })(),
          // Gợi ý gắn nhãn (AI đoán), chỉ khi hội thoại chưa có nhãn trợ lý.
          suggestion:
            r.kind === "none" && c.suggest_profile_id && !c.suggest_dismissed && list.some((p) => p.id === c.suggest_profile_id)
              ? { profileId: c.suggest_profile_id, reason: c.suggest_reason }
              : null,
          bot:
            r.kind === "profile"
              ? { kind: "profile", profileId: r.profile.id, name: r.profile.name, source: r.source, conflict: r.conflict.map((p) => p.name) }
              : r.kind === "off"
                ? { kind: "off", source: r.source }
                : { kind: "none" },
        };
      }),
    };
  });

  app.get<{ Params: { id: string } }>("/api/zalo/conversations/:id/messages", async (req, reply) => {
    const s = svc(req);
    const conv = s.inbox.conversation(req.params.id);
    if (!conv) return reply.code(404).send({ error: "Không có hội thoại này" });
    s.inbox.markRead(req.params.id);
    // Ảnh / file khách gửi: trả loại, tên, cỡ, đã đọc được chữ chưa (không gửi cả nội dung file về trình duyệt).
    const messages = s.inbox.messages(req.params.id).map(({ attachment, quote, ...m0 }) => {
      const a = parseStoredAttachment(attachment);
      const q = parseStoredQuote(quote);
      // Chat riêng: tin không phải của khách thì là của mình.
      const m = q ? { ...m0, quote: { text: quoteText(q), from: conv.thread_type === "user" && q.ownerId !== conv.thread_id ? "Bạn" : q.from } } : m0;
      return a
        ? { ...m, attachment: { kind: a.kind, name: a.name, size: a.size, hasFile: Boolean(a.file), hasText: Boolean(a.text), error: a.error ?? "" } }
        : m;
    });
    return { conversation: conv, messages };
  });

  // Mở ảnh / file khách gửi đã tải về máy (chỉ của tài khoản đang chọn: ?account=<id> dùng được cho thẻ <img>).
  app.get<{ Params: { id: string } }>("/api/zalo/messages/:id/file", async (req, reply) => {
    const s = svc(req);
    const m = s.inbox.message(Number(req.params.id));
    const a = parseStoredAttachment(m?.attachment);
    if (!m || !a?.file || path.basename(a.file) !== a.file) return reply.code(404).send({ error: "Không có ảnh / file này" });
    const file = path.join(s.mediaDir, a.file);
    if (!fs.existsSync(file)) return reply.code(404).send({ error: "File đã bị dọn (chỉ giữ 30 ngày)" });
    reply.header("cache-control", "private, max-age=86400").type(a.kind === "image" ? a.mime : "application/octet-stream");
    if (a.kind === "file") reply.header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(a.name || a.file)}`);
    return reply.send(fs.createReadStream(file));
  });

  app.post<{ Params: { id: string }; Body: { text?: string } }>("/api/zalo/conversations/:id/send", async (req, reply) => {
    const s = svc(req);
    const text = (req.body?.text ?? "").trim();
    if (!text) return reply.code(400).send({ error: "Tin nhắn trống" });
    if (text.length > 6000) return reply.code(400).send({ error: "Tin nhắn quá dài" });
    if (!s.inbox.conversation(req.params.id)) return reply.code(404).send({ error: "Không có hội thoại này" });
    try {
      await s.sendFromOwner(req.params.id, text, req.user?.org ? req.user.org.name : "");
    } catch (err) {
      throw fail(err);
    }
    return { ok: true };
  });

  // Giới hạn tin trợ lý tự gửi, theo tài khoản: giá trị đang dùng + mặc định + khoảng cho phép.
  app.get("/api/zalo/limits", async (req) => ({
    limits: normalizeLimits(settings?.get(limitsKey(req.accountId))),
    defaults: DEFAULT_SEND_LIMITS,
    range: SEND_LIMIT_RANGE,
  }));
  app.put<{ Body: { limits?: unknown; reset?: boolean } }>("/api/zalo/limits", async (req) => {
    const limits = req.body?.reset ? DEFAULT_SEND_LIMITS : normalizeLimits(req.body?.limits);
    settings?.set(limitsKey(req.accountId), limits);
    return { limits };
  });

  // Từ gọi trợ lý trong nhóm (tính như tag), theo tài khoản.
  app.get("/api/zalo/call-words", async (req) => ({ words: settings?.get<string[]>(`group.callWords.${req.accountId}`) ?? DEFAULT_CALL_WORDS }));
  app.put<{ Body: { words?: string[] } }>("/api/zalo/call-words", async (req, reply) => {
    const words = [...new Set((req.body?.words ?? []).map((w) => String(w).trim().slice(0, 40)).filter((w) => w.length >= 2))].slice(0, 20);
    settings?.set(`group.callWords.${req.accountId}`, words);
    return { words };
  });

  // Nhóm: bật / tắt trợ lý tự trả lời câu hỏi (không cần ai tag).
  app.put<{ Params: { id: string }; Body: { on?: boolean } }>("/api/zalo/conversations/:id/group-auto", async (req, reply) => {
    const s = svc(req);
    const c = s.inbox.conversation(req.params.id);
    if (!c || c.thread_type !== "group") return reply.code(400).send({ error: "Chỉ bật được cho nhóm" });
    s.inbox.setGroupAuto(req.params.id, Boolean(req.body?.on));
    return { groupAuto: Boolean(req.body?.on) };
  });

  /**
   * Gắn tính cách hàng loạt = gắn NHÃN THẬT trong Zalo (thấy được và sửa được trên điện thoại).
   * value: id tính cách (gắn nhãn của nó) | "off" (gắn nhãn tắt bot) | null (gỡ mọi nhãn trợ lý).
   */
  app.post<{ Body: { threadIds?: string[]; value?: number | "off" | null } }>("/api/zalo/conversations/assign", async (req, reply) => {
    const s = svc(req);
    const ids = (req.body?.threadIds ?? []).map(String).filter(Boolean);
    const value = req.body?.value ?? null;
    if (!ids.length) return reply.code(400).send({ error: "Chưa chọn hội thoại nào" });
    const list = profiles.list(req.accountId);
    const offTag = profiles.offTag(req.accountId);
    let target: string | null = null;
    if (typeof value === "number") {
      const p = list.find((x) => x.id === value);
      if (!p) return reply.code(400).send({ error: "Tính cách không thuộc tài khoản này" });
      if (!p.tag) return reply.code(400).send({ error: `Tính cách "${p.name}" chưa đặt nhãn Zalo — vào trang Tính cách chọn nhãn trước` });
      target = p.tag;
    } else if (value === "off") {
      target = offTag;
    } else if (value !== null) {
      return reply.code(400).send({ error: "Giá trị không hợp lệ" });
    }
    if (!s.channel.isConnected()) return reply.code(409).send({ error: "Zalo chưa kết nối nên chưa ghi được nhãn" });
    const exclusive = [...list.map((p) => p.tag).filter(Boolean), offTag];
    const failed: string[] = [];
    const created = new Set<string>();
    for (const id of ids) {
      const conv = s.inbox.conversation(id);
      if (!conv) continue;
      try {
        const r = await s.channel.setLabel(id, conv.thread_type, target, exclusive);
        if (r.created) created.add(r.created);
        s.inbox.assign([id], null); // bỏ kiểu gắn riêng trong app (bản cũ): Zalo là nguồn duy nhất
      } catch (err) {
        failed.push(`${conv.name || id}: ${(err as Error).message}`);
      }
    }
    if (failed.length === ids.length) return reply.code(409).send({ error: failed.join("; ") });
    return { ok: true, count: ids.length - failed.length, failed, created: [...created] };
  });
}
