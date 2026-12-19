import type { DB } from "../../server/db.js";
import { isClosingMessage } from "../../core/waiting.js";
import { QUOTE_MAX, describeNonText, type InboundEvent, type QuotedMessage, type ThreadType } from "./protocol.js";

export type MessageSource = "zalo" | "owner" | "ai";

export interface ConversationRow {
  account_id: number;
  thread_id: string;
  thread_type: ThreadType;
  name: string;
  last_text: string;
  last_message_at: number;
  unread: number;
  /** Tính cách gắn trên trang quản trị (thắng nhãn Zalo). */
  assigned_profile_id: number | null;
  /** 1 = chủ tắt bot cho hội thoại này trên trang quản trị. */
  assigned_off: number;
  /** Đang chờ người thật tới mốc này (ms); 0 = không. */
  handoff_until: number;
  handoff_reason: string;
  /** Mốc chủ bấm "Cho trợ lý trả lời tiếp" (0 = chưa từng). */
  ai_resumed_at: number;
  /** 1 = khách đã xin không nhận tin chủ động. */
  no_proactive: number;
  /** Mốc chủ bấm "Không cần trả lời" (last_message_at lúc đó). */
  wait_ok_at: number;
  /** Gợi ý gắn tính cách cho khách chưa có nhãn (AI xét một lần). */
  suggest_profile_id: number | null;
  suggest_reason: string;
  suggest_checked_at: number;
  suggest_dismissed: number;
  /** Nhóm: 1 = trợ lý tự trả lời câu hỏi trong nhóm, không cần ai tag. */
  group_auto: number;
}

export interface MessageRow {
  id: number;
  thread_id: string;
  zalo_msg_id: string | null;
  sender_id: string;
  sender_name: string;
  direction: "in" | "out";
  source: MessageSource;
  text: string | null;
  kind: string;
  created_at: number;
  /** JSON của ảnh / file đã tải về (xem `MessageAttachment`); '' = không có. */
  attachment?: string;
  /** JSON tin được trích dẫn (xem `QuotedMessage`); '' = không có. */
  quote?: string;
}

/** Hộp thư Zalo của MỘT tài khoản, lưu trong SQLite (chỉ trên máy chạy app). */
export class Inbox {
  constructor(private readonly db: DB, readonly accountId: number) {}

  /** Tin cuối cùng đã lưu (có mã tin Zalo) của một loại hội thoại: mốc để xin Zalo gửi bù tin lúc mất kết nối. */
  lastSeen(type: ThreadType): { msgId: string; at: number } | null {
    const row = this.db
      .prepare(
        `SELECT m.zalo_msg_id AS msgId, m.created_at AS at FROM messages m
         JOIN conversations c ON c.account_id = m.account_id AND c.thread_id = m.thread_id
         WHERE m.account_id = ? AND c.thread_type = ? AND m.zalo_msg_id IS NOT NULL AND m.zalo_msg_id <> ''
         ORDER BY m.created_at DESC LIMIT 1`,
      )
      .get(this.accountId, type) as { msgId: string; at: number } | undefined;
    return row ?? null;
  }

  private touchConversation(threadId: string, type: ThreadType, preview: string, at: number, unreadDelta: number, name?: string) {
    this.db
      .prepare(
        `INSERT INTO conversations (account_id, thread_id, thread_type, name, last_text, last_message_at, unread)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, thread_id) DO UPDATE SET
           name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE conversations.name END,
           last_text = CASE WHEN excluded.last_message_at >= conversations.last_message_at THEN excluded.last_text ELSE conversations.last_text END,
           last_message_at = MAX(conversations.last_message_at, excluded.last_message_at),
           unread = MAX(0, conversations.unread + ?)`,
      )
      .run(this.accountId, threadId, type, name ?? "", preview.slice(0, 200), at, Math.max(0, unreadDelta), unreadDelta);
  }

  /**
   * Ghi một tin từ Zalo. Tin `isSelf` là chủ tài khoản tự gõ (điện thoại/máy tính) — trừ khi
   * app vừa gửi chính tin đó (`sentByApp`), lúc ấy đã được ghi bởi `recordOutbound`.
   * Trả về false nếu tin đã có (Zalo đôi khi gửi lại).
   */
  recordInbound(event: InboundEvent, opts: { conversationName?: string; sentByApp?: boolean } = {}): boolean {
    if (opts.sentByApp) return false;
    const text = event.isText ? event.text : null;
    const kind = event.isText ? "text" : event.msgType || "other";
    const quote = event.quote ? JSON.stringify(this.fillQuote(event.threadId, event.quote)) : "";
    // Hội thoại phải có trước (khoá ngoại).
    this.touchConversation(event.threadId, event.threadType, "", 0, 0, opts.conversationName);
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO messages (account_id, thread_id, zalo_msg_id, sender_id, sender_name, direction, source, text, kind, created_at, quote)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        this.accountId,
        event.threadId,
        event.messageId || null,
        event.senderId,
        event.displayName,
        event.isSelf ? "out" : "in",
        event.isSelf ? "owner" : "zalo",
        text,
        kind,
        event.receivedAt,
        quote,
      );
    if (Number(res.changes) === 0) return false;
    const preview = text ?? describeNonText(event.msgType);
    this.touchConversation(event.threadId, event.threadType, preview, event.receivedAt, event.isSelf ? 0 : 1, opts.conversationName);
    return true;
  }

  /** Zalo gửi trích dẫn thiếu chữ: lấy từ tin gốc đã lưu trong hộp thư (nếu có). */
  private fillQuote(threadId: string, q: QuotedMessage): QuotedMessage {
    if (q.text || !q.msgId) return q;
    const m = this.db
      .prepare("SELECT text, kind, sender_name FROM messages WHERE account_id = ? AND thread_id = ? AND zalo_msg_id = ?")
      .get(this.accountId, threadId, q.msgId) as { text: string | null; kind: string; sender_name: string } | undefined;
    if (!m) return q;
    return { ...q, from: q.from || m.sender_name, text: (m.text ?? "").slice(0, QUOTE_MAX), kind: m.text ? q.kind : q.kind || describeNonText(m.kind) };
  }

  /** Ghi ảnh / file đã tải về cho tin vừa nhận (tìm theo mã tin Zalo). */
  setAttachment(threadId: string, zaloMsgId: string, json: string): void {
    this.db
      .prepare("UPDATE messages SET attachment = ? WHERE account_id = ? AND thread_id = ? AND zalo_msg_id = ?")
      .run(json, this.accountId, threadId, zaloMsgId);
  }

  /** Một tin theo id (để tải ảnh / file đính kèm). */
  message(id: number): MessageRow | undefined {
    return this.db.prepare("SELECT * FROM messages WHERE account_id = ? AND id = ?").get(this.accountId, id) as MessageRow | undefined;
  }

  recordOutbound(
    threadId: string,
    type: ThreadType,
    text: string,
    source: MessageSource,
    zaloMsgId: string | null,
    at = Date.now(),
    kind = "text",
    name?: string,
  ) {
    this.touchConversation(threadId, type, "", 0, 0, name);
    this.db
      .prepare(
        `INSERT OR IGNORE INTO messages (account_id, thread_id, zalo_msg_id, sender_id, sender_name, direction, source, text, kind, created_at)
         VALUES (?, ?, ?, '', '', 'out', ?, ?, ?, ?)`,
      )
      .run(this.accountId, threadId, zaloMsgId, source, text, kind, at);
    this.touchConversation(threadId, type, text, at, 0, name);
  }

  /** Ghi tên người gửi (nhân viên) cho một tin app vừa gửi. */
  setActor(zaloMsgId: string, actor: string) {
    this.db.prepare("UPDATE messages SET actor = ? WHERE account_id = ? AND zalo_msg_id = ?").run(actor.slice(0, 120), this.accountId, zaloMsgId);
  }

  conversations(limit = 500): ConversationRow[] {
    return this.db
      .prepare("SELECT * FROM conversations WHERE account_id = ? AND last_message_at > 0 ORDER BY last_message_at DESC LIMIT ?")
      .all(this.accountId, limit) as unknown as ConversationRow[];
  }

  /** Số đếm cho thanh bên: hội thoại còn tin chưa đọc, hội thoại đang chờ người thật. */
  counts(now = Date.now()): { unread: number; waitingHuman: number; waitingThreads: string[] } {
    const unread = (this.db.prepare("SELECT COUNT(*) AS n FROM conversations WHERE account_id = ? AND unread > 0").get(this.accountId) as { n: number }).n;
    const rows = this.db.prepare("SELECT thread_id FROM conversations WHERE account_id = ? AND handoff_until > ?").all(this.accountId, now) as { thread_id: string }[];
    return { unread, waitingHuman: rows.length, waitingThreads: rows.map((r) => r.thread_id) };
  }

  /**
   * Khách chat riêng đang chờ trả lời: tin cuối là của khách, đã quá `minWaitMs`, trong `lookbackMs` gần đây,
   * sau lần chủ bấm "Không cần trả lời", không phải tin khép chuyện (nhãn dán, "ok", "cảm ơn").
   * Bỏ hội thoại tắt bot trên web và hội thoại đang chờ người thật (đã có ở Cần xử lý).
   * Trả về mốc khách bắt đầu chờ (tin đầu tiên chưa được trả lời).
   */
  waitingReplies(now: number, minWaitMs: number, lookbackMs: number): Map<string, number> {
    const rows = this.db
      .prepare(
        `SELECT c.thread_id, m.direction, m.kind, m.text FROM conversations c
         JOIN messages m ON m.id = (
           SELECT id FROM messages WHERE account_id = c.account_id AND thread_id = c.thread_id ORDER BY created_at DESC, id DESC LIMIT 1)
         WHERE c.account_id = ? AND c.thread_type = 'user' AND c.assigned_off = 0 AND c.handoff_until <= ?
           AND c.last_message_at > ? AND c.last_message_at > c.wait_ok_at`,
      )
      .all(this.accountId, now, now - lookbackMs) as { thread_id: string; direction: string; kind: string; text: string | null }[];
    const since = this.db.prepare(
      `SELECT MIN(created_at) AS t FROM messages WHERE account_id = ? AND thread_id = ? AND direction = 'in'
         AND created_at > (SELECT COALESCE(MAX(created_at), 0) FROM messages WHERE account_id = ? AND thread_id = ? AND direction = 'out')`,
    );
    const out = new Map<string, number>();
    for (const r of rows) {
      if (r.direction !== "in" || isClosingMessage(r.text, r.kind)) continue;
      const t = Number((since.get(this.accountId, r.thread_id, this.accountId, r.thread_id) as { t: number | null }).t ?? 0);
      if (t && now - t >= minWaitMs) out.set(r.thread_id, t);
    }
    return out;
  }

  /** Số tin trợ lý trả lời (không tính tin chào, lịch gửi) trong hội thoại từ mốc `since`. */
  aiSentSince(threadId: string, since: number): number {
    const r = this.db
      .prepare("SELECT COUNT(*) AS n FROM messages WHERE account_id = ? AND thread_id = ? AND source = 'ai' AND kind = 'text' AND created_at >= ?")
      .get(this.accountId, threadId, since) as { n: number };
    return Number(r.n);
  }

  /** Chủ thấy hội thoại không cần trả lời: không tính "chờ" tới khi khách nhắn tin mới. */
  markNoReplyNeeded(threadId: string) {
    this.db
      .prepare("UPDATE conversations SET wait_ok_at = last_message_at WHERE account_id = ? AND thread_id = ?")
      .run(this.accountId, threadId);
  }

  /** Lúc tin đầu tiên của mỗi hội thoại ("Nhắn lần đầu"). */
  firstMessageTimes(): Map<string, number> {
    const rows = this.db
      .prepare("SELECT thread_id, MIN(created_at) AS t FROM messages WHERE account_id = ? GROUP BY thread_id")
      .all(this.accountId) as { thread_id: string; t: number }[];
    return new Map(rows.map((r) => [r.thread_id, Number(r.t)]));
  }

  /** Có sẵn dòng hội thoại (VD nhóm chưa từng có tin) để nháp lịch gửi hiện được ở Cần xử lý. */
  ensureConversation(threadId: string, type: ThreadType, name?: string) {
    this.touchConversation(threadId, type, "", 0, 0, name);
  }

  conversation(threadId: string): ConversationRow | undefined {
    return this.db
      .prepare("SELECT * FROM conversations WHERE account_id = ? AND thread_id = ?")
      .get(this.accountId, threadId) as unknown as ConversationRow | undefined;
  }

  messages(threadId: string, limit = 100): MessageRow[] {
    const rows = this.db
      .prepare("SELECT * FROM messages WHERE account_id = ? AND thread_id = ? ORDER BY created_at DESC, id DESC LIMIT ?")
      .all(this.accountId, threadId, limit) as unknown as MessageRow[];
    return rows.reverse();
  }

  markRead(threadId: string) {
    this.db.prepare("UPDATE conversations SET unread = 0 WHERE account_id = ? AND thread_id = ?").run(this.accountId, threadId);
  }

  /** Lần cuối chủ tự gõ tay trong hội thoại (không tính tin lịch hẹn). */
  lastOwnerAt(threadId: string): number {
    const r = this.db
      .prepare("SELECT MAX(created_at) AS t FROM messages WHERE account_id = ? AND thread_id = ? AND source = 'owner' AND kind <> 'scheduled'")
      .get(this.accountId, threadId) as { t: number | null };
    return r?.t ?? 0;
  }

  /**
   * Mốc tính "trợ lý đang nhường vì chủ vừa nhắn tay": lần chủ gõ tay cuối, trừ khi chủ đã bấm bật lại trợ lý sau đó.
   * Chủ nhắn tiếp sau khi bật lại thì trợ lý lại nhường như thường.
   */
  ownerTakeoverAt(threadId: string): number {
    const last = this.lastOwnerAt(threadId);
    const resumed = Number(this.conversation(threadId)?.ai_resumed_at ?? 0);
    return last > resumed ? last : 0;
  }

  /** Chủ bật lại trợ lý cho hội thoại: bỏ khoảng nhường vì chủ nhắn tay, và mở lại nếu đang chờ người thật. */
  resumeAi(threadId: string, now = Date.now()) {
    this.db
      .prepare("UPDATE conversations SET ai_resumed_at = ?, handoff_until = 0, handoff_reason = '' WHERE account_id = ? AND thread_id = ?")
      .run(now, this.accountId, threadId);
  }

  setHandoff(threadId: string, until: number, reason: string) {
    this.db
      .prepare("UPDATE conversations SET handoff_until = ?, handoff_reason = ? WHERE account_id = ? AND thread_id = ?")
      .run(until, reason.slice(0, 300), this.accountId, threadId);
  }

  clearHandoff(threadId: string) {
    this.setHandoff(threadId, 0, "");
  }

  setGroupAuto(threadId: string, value: boolean) {
    this.db.prepare("UPDATE conversations SET group_auto = ? WHERE account_id = ? AND thread_id = ? AND thread_type = 'group'").run(value ? 1 : 0, this.accountId, threadId);
  }

  setNoProactive(threadId: string, value: boolean) {
    this.db.prepare("UPDATE conversations SET no_proactive = ? WHERE account_id = ? AND thread_id = ?").run(value ? 1 : 0, this.accountId, threadId);
  }

  /** Gắn tính cách trên trang quản trị: profileId, "off" (tắt bot), hoặc null (theo nhãn Zalo). */
  assign(threadIds: string[], value: number | "off" | null) {
    const stmt = this.db.prepare(
      "UPDATE conversations SET assigned_profile_id = ?, assigned_off = ? WHERE account_id = ? AND thread_id = ?",
    );
    for (const id of threadIds) {
      stmt.run(typeof value === "number" ? value : null, value === "off" ? 1 : 0, this.accountId, id);
    }
  }
}
