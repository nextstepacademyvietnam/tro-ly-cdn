import type { ReplierAccount } from "../core/replier.js";
import { vnTodayLabel } from "../core/promptLayers.js";
import type { Engine } from "../engines/types.js";
import {
  type Assessment,
  type InsightKind,
  assessSystemPrompt,
  assessUserPrompt,
  extractSystemPrompt,
  extractUserPrompt,
  parseAssessment,
  parseExtraction,
  readable,
  scanTranscript,
} from "./prompt.js";
import type { InsightStore } from "./store.js";

/** Hội thoại yên ngần này sau tin cuối mới quét (đợi khách nói xong). */
export const SCAN_AFTER_QUIET_MS = 30 * 60_000;
/** Mặc định đọc lùi ngần này ngày (chủ chọn 1 / 2 / 7 / 30 ngày trên trang Insight). */
export const SCAN_LOOKBACK_DAYS = 30;
export const LOOKBACK_CHOICES = [1, 2, 7, 30];
/** Trần số hội thoại quét mỗi ngày mỗi nick (giữ hạn mức gói AI). */
export const SCAN_DAILY_CAP = 120;
/** Gọi AI nối tiếp nhau (mỗi nick một hội thoại mỗi lượt); một lượt AI thường 20–60 giây. */
const TICK_MS = 15_000;
const RETRY_MS = 3_600_000;
const VN_OFFSET = 7 * 3_600_000;

export const vnDayStart = (now: number) => {
  const d = new Date(now + VN_OFFSET);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - VN_OFFSET;
};

export interface InsightDeps {
  store: InsightStore;
  account(id: number): ReplierAccount | undefined;
  accountIds(): number[];
  engine(): Engine | null;
  enabled(accountId: number): boolean;
  /** Chỉ đọc tin trong ngần này ngày gần nhất (mặc định 30). */
  lookbackDays?(accountId: number): number;
  /** Hội thoại không phải khách (admin ra lệnh, Cloud của tôi): không quét. */
  excluded(accountId: number, threadId: string): boolean;
  now?: () => number;
  log?: (msg: string, extra?: object) => void;
}

export interface AssessInput {
  from: number;
  to: number;
  kinds?: InsightKind[];
}

/**
 * Insight khách hàng: chạy nền, mỗi lượt quét MỘT hội thoại chat riêng có tin mới của khách (đã yên 30 phút),
 * AI ghi các ý khách chia sẻ kèm câu trích nguyên văn; app đối chiếu câu trích với tin gốc rồi mới lưu.
 */
export class InsightService {
  private readonly now: () => number;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private readonly retryAt = new Map<string, number>();

  constructor(private readonly d: InsightDeps) {
    this.now = d.now ?? Date.now;
  }

  private lookbackMs(accountId: number): number {
    const d = this.d.lookbackDays?.(accountId) ?? SCAN_LOOKBACK_DAYS;
    return (LOOKBACK_CHOICES.includes(d) ? d : SCAN_LOOKBACK_DAYS) * 86_400_000;
  }

  /** Hội thoại cần quét kế tiếp của một nick (mới nhắn gần nhất trước). */
  findOne(accountId: number): string | null {
    return this.candidates(accountId)[0] ?? null;
  }

  /** Mọi hội thoại đang chờ quét của một nick (mới nhắn gần nhất trước). */
  candidates(accountId: number): string[] {
    const acc = this.d.account(accountId);
    if (!acc) return [];
    const out: string[] = [];
    const now = this.now();
    const state = this.d.store.scanState(accountId);
    const lookback = this.lookbackMs(accountId);
    for (const c of acc.inbox.conversations(2000)) {
      if (c.thread_type !== "user" || !c.last_message_at) continue;
      if (now - c.last_message_at < SCAN_AFTER_QUIET_MS || now - c.last_message_at > lookback) continue;
      if (c.last_message_at <= (state.get(c.thread_id)?.until ?? 0)) continue;
      if ((this.retryAt.get(`${accountId}:${c.thread_id}`) ?? 0) > now) continue;
      if (this.d.excluded(accountId, c.thread_id)) continue;
      out.push(c.thread_id);
    }
    return out;
  }

  /** Quét một hội thoại. Trả số câu trích mới lưu và có gọi AI không. `allowAi` = false: hội thoại cần AI thì để nguyên. */
  async scan(accountId: number, threadId: string, allowAi = true): Promise<{ added: number; ai: boolean; skipped?: boolean }> {
    const acc = this.d.account(accountId);
    const conv = acc?.inbox.conversation(threadId);
    if (!acc || !conv) return { added: 0, ai: false };
    const now = this.now();
    const prev = this.d.store.scanState(accountId).get(threadId)?.until ?? 0;
    const after = Math.max(prev, now - this.lookbackMs(accountId));
    const { context, fresh } = this.d.store.messagesForScan(accountId, threadId, after);
    // Còn tin sau lô này thì mốc dừng ở tin cuối của lô, lượt sau quét tiếp.
    const until = fresh.length >= 80 ? fresh[fresh.length - 1]!.created_at : Math.max(conv.last_message_at, fresh[fresh.length - 1]?.created_at ?? 0);
    const customer = fresh.filter(readable);
    // Không có tin chữ mới của khách (VD chỉ có tin bên mình gửi đi): chỉ ghi mốc, không gọi AI, không tính vào trần.
    if (!customer.length) {
      this.d.store.saveScan(accountId, threadId, [], null, until, now, false);
      return { added: 0, ai: false };
    }
    if (!allowAi) return { added: 0, ai: false, skipped: true };
    const engine = this.d.engine();
    if (!engine) throw new Error("Chưa chọn mô hình AI");
    const all = [...context, ...fresh];
    const raw = await engine.generate({
      system: extractSystemPrompt({ ownerName: acc.ownerName(), topics: this.d.store.knownTopics(accountId) }),
      messages: [
        {
          role: "user",
          content: extractUserPrompt({ today: vnTodayLabel(now), customerName: conv.name, transcript: scanTranscript(all, conv.name, context.length ? after : 0) }),
        },
      ],
    });
    const r = parseExtraction(raw, customer);
    if (r.dropped) this.d.log?.("Insight: bỏ câu trích không khớp tin gốc", { thread: threadId, dropped: r.dropped });
    return { added: this.d.store.saveScan(accountId, threadId, r.items, r.buy, until, now), ai: true };
  }

  /**
   * Một lượt: mỗi nick gọi AI cho tối đa MỘT hội thoại có tin khách; hội thoại không có tin khách (chỉ tin bên mình gửi)
   * thì ghi mốc luôn, không tốn lượt.
   */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const now = this.now();
      for (const id of this.d.accountIds()) {
        if (!this.d.enabled(id)) continue;
        // Hội thoại không có tin khách thì ghi mốc hết trong lượt này; AI chỉ gọi cho hội thoại đầu tiên cần.
        let allowAi = this.d.store.scannedSince(id, vnDayStart(now)) < SCAN_DAILY_CAP;
        for (const thread of this.candidates(id)) {
          try {
            const r = await this.scan(id, thread, allowAi);
            if (r.ai) allowAi = false;
          } catch (err) {
            this.retryAt.set(`${id}:${thread}`, this.now() + RETRY_MS);
            this.d.log?.("Insight: lỗi quét hội thoại", { thread, err: (err as Error).message });
            break;
          }
        }
      }
    } finally {
      this.busy = false;
    }
  }

  /** Tiến độ: bao nhiêu hội thoại trong khoảng đọc lùi đã quét / còn chờ. */
  progress(accountId: number): { scanned: number; pending: number; today: number; cap: number; lookbackDays: number } {
    const acc = this.d.account(accountId);
    const now = this.now();
    const state = this.d.store.scanState(accountId);
    let scanned = 0;
    let pending = 0;
    const lookback = this.lookbackMs(accountId);
    for (const c of acc?.inbox.conversations(2000) ?? []) {
      if (c.thread_type !== "user" || !c.last_message_at || now - c.last_message_at > lookback) continue;
      if (this.d.excluded(accountId, c.thread_id)) continue;
      if (c.last_message_at <= (state.get(c.thread_id)?.until ?? 0)) scanned++;
      else pending++;
    }
    return { scanned, pending, today: this.d.store.scannedSince(accountId, vnDayStart(now)), cap: SCAN_DAILY_CAP, lookbackDays: lookback / 86_400_000 };
  }

  /** Đánh giá tổng hợp của AI cho một khoảng thời gian; lưu lại để xuất file. */
  async assess(accountId: number, f: AssessInput, range: string): Promise<Assessment> {
    const engine = this.d.engine();
    if (!engine) throw new Error("Chưa chọn mô hình AI (Cài đặt → Mô hình AI)");
    const stats = this.d.store.topicStats(accountId, f).slice(0, 40);
    if (!stats.length) throw new Error("Chưa có ý nào của khách trong khoảng thời gian này");
    const totals = this.d.store.totals(accountId, f);
    const topics = stats.map((t) => ({
      id: t.id,
      kind: t.kind,
      name: t.name,
      customers: t.customers,
      prevCustomers: t.prevCustomers,
      boughtRate: t.known >= 3 ? t.bought / t.known : null,
      quotes: [...new Set(this.d.store.quotes(accountId, { ...f, topicId: t.id, limit: 30 }).map((q) => q.quote))].slice(0, 8).map((q) => q.slice(0, 300)),
    }));
    const acc = this.d.account(accountId);
    const raw = await engine.generate({
      system: assessSystemPrompt(acc?.ownerName() || "chủ shop"),
      messages: [
        {
          role: "user",
          content: assessUserPrompt({
            range,
            totals: `Tổng: ${totals.customers} khách có chia sẻ, ${totals.quotes} câu nói. Đã mua: ${totals.bought} khách, chưa mua: ${totals.notBought} khách, còn lại chưa rõ.`,
            topics,
          }),
        },
      ],
    });
    const a = parseAssessment(raw);
    if (!a.overview && !a.insights.length) throw new Error("AI không trả về đánh giá đúng mẫu, thử lại sau");
    this.d.store.saveReport(accountId, f.from, f.to, a, this.now());
    return a;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
