import type { DB } from "../server/db.js";
import { type BuyStatus, type ExtractedItem, type InsightKind, type ScanMessage, INSIGHT_KINDS, normTopic } from "./prompt.js";

export interface InsightQuote {
  id: number;
  threadId: string;
  messageId: number;
  kind: InsightKind;
  topicId: number;
  topic: string;
  idea: string;
  quote: string;
  saidAt: number;
  buy: BuyStatus;
}

export interface TopicStat {
  id: number;
  kind: InsightKind;
  name: string;
  customers: number;
  quotes: number;
  prevCustomers: number;
  /** Khách nhắc chủ đề đã mua / đã rõ tình trạng (đã mua + chưa mua). */
  bought: number;
  known: number;
}

export interface InsightFilter {
  from: number;
  to: number;
  kinds?: InsightKind[];
}

/** Lưu ý khách chia sẻ (câu trích nguyên văn), chủ đề, tiến độ quét từng hội thoại. */
export class InsightStore {
  constructor(private readonly db: DB) {}

  // ---------- Quét ----------

  scanState(accountId: number): Map<string, { until: number; buy: BuyStatus; at: number }> {
    const rows = this.db.prepare("SELECT thread_id, scanned_until, buy_status, scanned_at FROM insight_threads WHERE account_id = ?").all(accountId) as {
      thread_id: string;
      scanned_until: number;
      buy_status: BuyStatus;
      scanned_at: number;
    }[];
    return new Map(rows.map((r) => [r.thread_id, { until: r.scanned_until, buy: r.buy_status, at: r.scanned_at }]));
  }

  scannedSince(accountId: number, since: number): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM insight_threads WHERE account_id = ? AND scanned_at >= ?").get(accountId, since) as { n: number }).n;
  }

  /** Tin của hội thoại để quét: tối đa `max` tin đầu tiên sau `after` (nhiều hơn thì lượt sau quét tiếp) + vài tin trước đó làm ngữ cảnh. */
  messagesForScan(accountId: number, threadId: string, after: number, max = 80, context = 10): { context: ScanMessage[]; fresh: ScanMessage[] } {
    const fresh = (
      this.db
        .prepare(
          "SELECT id, direction, source, text, kind, created_at FROM messages WHERE account_id = ? AND thread_id = ? AND created_at > ? ORDER BY created_at, id LIMIT ?",
        )
        .all(accountId, threadId, after, max) as unknown as ScanMessage[]
    );
    const first = fresh[0]?.created_at ?? Number.MAX_SAFE_INTEGER;
    const ctx = (
      this.db
        .prepare(
          "SELECT id, direction, source, text, kind, created_at FROM messages WHERE account_id = ? AND thread_id = ? AND created_at < ? ORDER BY created_at DESC, id DESC LIMIT ?",
        )
        .all(accountId, threadId, first, context) as unknown as ScanMessage[]
    ).reverse();
    return { context: ctx, fresh };
  }

  /** Ghi kết quả một lượt quét (trong một giao dịch). `ai` = false: chỉ ghi mốc (không tính vào trần mỗi ngày). */
  saveScan(accountId: number, threadId: string, items: ExtractedItem[], buy: BuyStatus | null, until: number, now = Date.now(), ai = true): number {
    let added = 0;
    this.db.exec("BEGIN");
    try {
      const ins = this.db.prepare(
        `INSERT OR IGNORE INTO insight_items (account_id, thread_id, message_id, kind, topic_id, idea, quote, said_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const it of items) {
        const topicId = this.topicId(accountId, it.kind, it.topic, now);
        added += Number(ins.run(accountId, threadId, it.messageId, it.kind, topicId, it.idea, it.quote, it.saidAt, now).changes);
      }
      this.db
        .prepare(
          `INSERT INTO insight_threads (account_id, thread_id, scanned_until, buy_status, scanned_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(account_id, thread_id) DO UPDATE SET scanned_until = MAX(insight_threads.scanned_until, excluded.scanned_until),
             buy_status = CASE WHEN ? THEN excluded.buy_status ELSE insight_threads.buy_status END,
             scanned_at = CASE WHEN ? THEN excluded.scanned_at ELSE insight_threads.scanned_at END`,
        )
        .run(accountId, threadId, until, buy ?? "khong_ro", ai ? now : 0, buy ? 1 : 0, ai ? 1 : 0);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return added;
  }

  private topicId(accountId: number, kind: InsightKind, name: string, now: number): number {
    const norm = normTopic(name);
    const cur = this.db.prepare("SELECT id FROM insight_topics WHERE account_id = ? AND kind = ? AND norm = ?").get(accountId, kind, norm) as { id: number } | undefined;
    if (cur) return cur.id;
    return Number(
      this.db.prepare("INSERT INTO insight_topics (account_id, kind, name, norm, created_at) VALUES (?, ?, ?, ?, ?)").run(accountId, kind, name, norm, now).lastInsertRowid,
    );
  }

  /** Chủ đề đã có theo loại, nhiều khách nhất trước (đưa cho AI để dùng lại tên). */
  knownTopics(accountId: number, perKind = 30): Partial<Record<InsightKind, string[]>> {
    const rows = this.db
      .prepare(
        `SELECT t.kind, t.name, COUNT(DISTINCT i.thread_id) AS n FROM insight_topics t JOIN insight_items i ON i.topic_id = t.id
         WHERE t.account_id = ? GROUP BY t.id ORDER BY n DESC`,
      )
      .all(accountId) as { kind: InsightKind; name: string }[];
    const out: Partial<Record<InsightKind, string[]>> = {};
    for (const r of rows) {
      const l = (out[r.kind] ??= []);
      if (l.length < perKind) l.push(r.name);
    }
    return out;
  }

  // ---------- Đọc cho trang và báo cáo ----------

  private kindSql(f: InsightFilter): { sql: string; args: string[] } {
    const kinds = (f.kinds ?? []).filter((k) => INSIGHT_KINDS.includes(k));
    return kinds.length ? { sql: ` AND i.kind IN (${kinds.map(() => "?").join(",")})`, args: kinds } : { sql: "", args: [] };
  }

  /** Thống kê chủ đề trong khoảng thời gian, kèm số khách kỳ trước (cùng độ dài) và tỉ lệ đã mua. */
  topicStats(accountId: number, f: InsightFilter): TopicStat[] {
    const k = this.kindSql(f);
    const len = f.to - f.from;
    const rows = this.db
      .prepare(
        `SELECT t.id, t.kind, t.name,
           COUNT(DISTINCT CASE WHEN i.said_at >= ? AND i.said_at < ? THEN i.thread_id END) AS customers,
           SUM(CASE WHEN i.said_at >= ? AND i.said_at < ? THEN 1 ELSE 0 END) AS quotes,
           COUNT(DISTINCT CASE WHEN i.said_at >= ? AND i.said_at < ? THEN i.thread_id END) AS prev,
           COUNT(DISTINCT CASE WHEN i.said_at >= ? AND i.said_at < ? AND th.buy_status = 'da_mua' THEN i.thread_id END) AS bought,
           COUNT(DISTINCT CASE WHEN i.said_at >= ? AND i.said_at < ? AND th.buy_status IN ('da_mua', 'chua_mua') THEN i.thread_id END) AS known
         FROM insight_items i JOIN insight_topics t ON t.id = i.topic_id
         LEFT JOIN insight_threads th ON th.account_id = i.account_id AND th.thread_id = i.thread_id
         WHERE i.account_id = ? AND i.said_at >= ? AND i.said_at < ?${k.sql}
         GROUP BY t.id HAVING customers > 0 OR prev > 0
         ORDER BY customers DESC, quotes DESC`,
      )
      .all(f.from, f.to, f.from, f.to, f.from - len, f.from, f.from, f.to, f.from, f.to, accountId, f.from - len, f.to, ...k.args) as {
      id: number;
      kind: InsightKind;
      name: string;
      customers: number;
      quotes: number;
      prev: number;
      bought: number;
      known: number;
    }[];
    return rows
      .filter((r) => r.customers > 0)
      .map((r) => ({ id: r.id, kind: r.kind, name: r.name, customers: r.customers, quotes: r.quotes, prevCustomers: r.prev, bought: r.bought, known: r.known }));
  }

  /** Câu trích trong khoảng thời gian (mới nhất trước). `topicId` để lấy riêng một chủ đề. */
  quotes(accountId: number, f: InsightFilter & { topicId?: number; limit?: number }): InsightQuote[] {
    const k = this.kindSql(f);
    const topic = f.topicId ? " AND i.topic_id = ?" : "";
    const rows = this.db
      .prepare(
        `SELECT i.id, i.thread_id, i.message_id, i.kind, i.topic_id, t.name AS topic, i.idea, i.quote, i.said_at, COALESCE(th.buy_status, 'khong_ro') AS buy
         FROM insight_items i JOIN insight_topics t ON t.id = i.topic_id
         LEFT JOIN insight_threads th ON th.account_id = i.account_id AND th.thread_id = i.thread_id
         WHERE i.account_id = ? AND i.said_at >= ? AND i.said_at < ?${k.sql}${topic}
         ORDER BY i.said_at DESC, i.id DESC LIMIT ?`,
      )
      .all(accountId, f.from, f.to, ...k.args, ...(f.topicId ? [f.topicId] : []), f.limit ?? 5000) as {
      id: number;
      thread_id: string;
      message_id: number;
      kind: InsightKind;
      topic_id: number;
      topic: string;
      idea: string;
      quote: string;
      said_at: number;
      buy: BuyStatus;
    }[];
    return rows.map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      messageId: r.message_id,
      kind: r.kind,
      topicId: r.topic_id,
      topic: r.topic,
      idea: r.idea,
      quote: r.quote,
      saidAt: r.said_at,
      buy: r.buy,
    }));
  }

  /** Tổng: số khách có chia sẻ, số câu, chia theo tình trạng mua. */
  totals(accountId: number, f: InsightFilter): { customers: number; quotes: number; bought: number; notBought: number } {
    const k = this.kindSql(f);
    const r = this.db
      .prepare(
        `SELECT COUNT(DISTINCT i.thread_id) AS customers, COUNT(*) AS quotes,
           COUNT(DISTINCT CASE WHEN th.buy_status = 'da_mua' THEN i.thread_id END) AS bought,
           COUNT(DISTINCT CASE WHEN th.buy_status = 'chua_mua' THEN i.thread_id END) AS notBought
         FROM insight_items i LEFT JOIN insight_threads th ON th.account_id = i.account_id AND th.thread_id = i.thread_id
         WHERE i.account_id = ? AND i.said_at >= ? AND i.said_at < ?${k.sql}`,
      )
      .get(accountId, f.from, f.to, ...k.args) as { customers: number; quotes: number; bought: number; notBought: number };
    return { customers: r.customers, quotes: r.quotes, bought: r.bought, notBought: r.notBought };
  }

  /** Số khách và số câu theo loại ý (cho biểu đồ). */
  kindStats(accountId: number, f: InsightFilter): { kind: InsightKind; customers: number; quotes: number }[] {
    const k = this.kindSql(f);
    return this.db
      .prepare(
        `SELECT i.kind, COUNT(DISTINCT i.thread_id) AS customers, COUNT(*) AS quotes FROM insight_items i
         WHERE i.account_id = ? AND i.said_at >= ? AND i.said_at < ?${k.sql} GROUP BY i.kind ORDER BY customers DESC`,
      )
      .all(accountId, f.from, f.to, ...k.args) as { kind: InsightKind; customers: number; quotes: number }[];
  }

  /** Số khách có chia sẻ và số câu theo từng ngày (giờ Việt Nam). `day` = YYYY-MM-DD. */
  daily(accountId: number, f: InsightFilter): { day: string; customers: number; quotes: number }[] {
    const k = this.kindSql(f);
    const rows = this.db
      .prepare(
        `SELECT CAST((i.said_at + 25200000) / 86400000 AS INTEGER) AS d, COUNT(DISTINCT i.thread_id) AS customers, COUNT(*) AS quotes
         FROM insight_items i WHERE i.account_id = ? AND i.said_at >= ? AND i.said_at < ?${k.sql} GROUP BY d ORDER BY d`,
      )
      .all(accountId, f.from, f.to, ...k.args) as { d: number; customers: number; quotes: number }[];
    return rows.map((r) => ({ day: new Date(r.d * 86_400_000).toISOString().slice(0, 10), customers: r.customers, quotes: r.quotes }));
  }

  /** Xoá một câu trích (chủ thấy AI ghi sai). */
  removeQuote(accountId: number, id: number): boolean {
    return Number(this.db.prepare("DELETE FROM insight_items WHERE account_id = ? AND id = ?").run(accountId, id).changes) > 0;
  }

  // ---------- Đánh giá của AI (lưu lại để xuất file không phải gọi AI lại) ----------

  saveReport(accountId: number, from: number, to: number, data: unknown, now = Date.now()): void {
    this.db.prepare("INSERT INTO insight_reports (account_id, from_at, to_at, data, created_at) VALUES (?, ?, ?, ?, ?)").run(accountId, from, to, JSON.stringify(data), now);
    this.db.prepare("DELETE FROM insight_reports WHERE account_id = ? AND id NOT IN (SELECT id FROM insight_reports WHERE account_id = ? ORDER BY id DESC LIMIT 30)").run(accountId, accountId);
  }

  /** Đánh giá gần nhất cho đúng khoảng thời gian (sai lệch dưới 1 ngày vẫn tính là cùng khoảng). */
  report<T>(accountId: number, from: number, to: number): { data: T; createdAt: number } | null {
    const r = this.db
      .prepare("SELECT data, created_at FROM insight_reports WHERE account_id = ? AND ABS(from_at - ?) < 86400000 AND ABS(to_at - ?) < 86400000 ORDER BY id DESC LIMIT 1")
      .get(accountId, from, to) as { data: string; created_at: number } | undefined;
    return r ? { data: JSON.parse(r.data) as T, createdAt: r.created_at } : null;
  }
}
