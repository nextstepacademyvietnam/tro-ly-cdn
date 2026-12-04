import type { DB } from "../server/db.js";
import {
  type LeadConfig,
  type LeadInput,
  type LeadLevel,
  type LeadMark,
  type LeadResult,
  type LeadSignal,
  LEAD_SIGNALS,
  LEVEL_LABEL,
  LEVEL_RANK,
  computeLead,
  detectSignals,
  normalizeLeadConfig,
} from "./score.js";

const DAY = 86_400_000;
const TICK_MS = 60_000;
/** Kết quả chấm điểm cả nick được giữ trong bộ nhớ chừng này rồi tính lại (hộp thư hỏi lại 4 giây một lần). */
const CACHE_MS = 60_000;
/** Lần đầu chạy: đọc lại tin khách trong chừng này ngày để nhận tín hiệu. */
const BACKFILL_DAYS = 120;
/** "Vừa lên mức" trên trang Hôm nay: lên mức trong chừng này. */
const RISING_MS = 3 * DAY;
const SCAN_BATCH = 5000;
export const LEAD_CONFIG_KEY = "lead.config";

const INSIGHT_SIGNALS: Partial<Record<string, LeadSignal>> = { noi_dau: "noi_dau", mong_muon: "mong_muon", ly_do_chua_mua: "ly_do_chua_mua" };

export interface LeadView extends LeadResult {
  threadId: string;
}
export interface RisingLead {
  threadId: string;
  name: string;
  level: LeadLevel;
  prevLevel: LeadLevel | "";
  score: number;
  changedAt: number;
  /** Lý do mới nhất, để chủ biết vì sao. */
  why: string;
}

export interface LeadDeps {
  db: DB;
  accountIds: () => number[];
  getSetting: <T>(key: string) => T | undefined;
  setSetting: (key: string, value: unknown) => void;
  /** Báo khi khách lên Sẵn sàng mua (chuông + Zalo Cloud). */
  onHot?: (accountId: number, threadId: string, text: string) => void;
  /** Gắn nhãn Zalo thật (đồng bộ mức sang nhãn, khi chủ bật). */
  zalo?: {
    connected(accountId: number): boolean;
    setLabel(accountId: number, threadId: string, target: string | null, exclusive: string[]): Promise<unknown>;
    /** Nhãn đang dùng để chọn tính cách trợ lý (không được trùng nhãn mức). */
    profileTags(accountId: number): string[];
  };
  log?: (msg: string, extra?: object) => void;
}

export const LEAD_ZALO_SYNC_KEY = "lead.zaloSync";
/** Nhãn Zalo cho từng mức (Chưa tiềm năng / Không phù hợp: không gắn nhãn nào). */
export const LEAD_ZALO_LABEL: Partial<Record<LeadLevel, string>> = {
  tiem_nang: "🌱 Tiềm năng",
  rat: "⭐ Rất tiềm năng",
  san_sang: "🔥 Sẵn sàng mua",
  da_mua: "✅ Đã mua",
};
const ALL_ZALO_LABELS = Object.values(LEAD_ZALO_LABEL) as string[];
/** Mỗi phút gắn tối đa ngần này nhãn (mỗi lần gắn là 3 lượt gọi Zalo). */
const ZALO_SYNC_PER_TICK = 5;
const labelKey = (s: string) => s.normalize("NFC").toLocaleLowerCase("vi").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Chấm điểm tiềm năng khách: quét tin mới tìm tín hiệu, gộp Insight + lượt trả lời + chỉnh tay, báo khi khách nóng lên. */
export class LeadService {
  private timer: NodeJS.Timeout | null = null;
  private cache = new Map<number, { at: number; leads: Map<string, LeadResult> }>();

  constructor(private readonly d: LeadDeps) {}

  start() {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now = Date.now()) {
    for (const id of this.d.accountIds()) {
      try {
        this.scanNew(id, now);
        this.trackLevels(id, now);
        await this.syncZalo(id);
      } catch (err) {
        this.d.log?.("Lỗi chấm điểm khách", { accountId: id, err: String(err) });
      }
    }
  }

  // ---------- Đồng bộ mức sang nhãn Zalo ----------

  zaloSync(): boolean {
    return this.d.getSetting<boolean>(LEAD_ZALO_SYNC_KEY) === true;
  }
  setZaloSync(on: boolean) {
    this.d.setSetting(LEAD_ZALO_SYNC_KEY, on);
  }

  /** Nhãn mức trùng nhãn tính cách thì không đồng bộ (gắn nhầm sẽ đổi tính cách trợ lý với khách). */
  zaloConflict(accountId: number): string | null {
    const tags = new Set((this.d.zalo?.profileTags(accountId) ?? []).filter(Boolean).map(labelKey));
    return ALL_ZALO_LABELS.find((l) => tags.has(labelKey(l))) ?? null;
  }

  private syncing = false;
  /**
   * Gắn nhãn Zalo theo mức hiện tại cho các khách có mức đổi so với nhãn app đã gắn. Mỗi lượt vài khách (Zalo giới hạn
   * tần suất); khách về Chưa tiềm năng / Không phù hợp thì gỡ nhãn mức. Tắt đồng bộ: nhãn đã gắn vẫn giữ.
   */
  async syncZalo(accountId: number): Promise<number> {
    const z = this.d.zalo;
    if (!z || !this.zaloSync() || this.syncing || !z.connected(accountId)) return 0;
    const conflict = this.zaloConflict(accountId);
    if (conflict) {
      this.d.log?.("Không đồng bộ nhãn mức: trùng nhãn tính cách", { accountId, label: conflict });
      return 0;
    }
    const rows = this.d.db
      .prepare(
        `SELECT l.thread_id, l.level, l.zalo_label FROM lead_levels l JOIN conversations c ON c.account_id = l.account_id AND c.thread_id = l.thread_id
         WHERE l.account_id = ? AND c.thread_type = 'user' AND (l.zalo_label != '' OR l.level IN ('tiem_nang', 'rat', 'san_sang', 'da_mua'))
         ORDER BY l.changed_at DESC, l.score DESC`,
      )
      .all(accountId) as { thread_id: string; level: LeadLevel; zalo_label: string }[];
    const todo = rows.filter((r) => (LEAD_ZALO_LABEL[r.level] ?? "") !== r.zalo_label).slice(0, ZALO_SYNC_PER_TICK);
    if (!todo.length) return 0;
    this.syncing = true;
    const save = this.d.db.prepare("UPDATE lead_levels SET zalo_label = ? WHERE account_id = ? AND thread_id = ?");
    let n = 0;
    try {
      for (const r of todo) {
        const want = LEAD_ZALO_LABEL[r.level] ?? "";
        await z.setLabel(accountId, r.thread_id, want || null, ALL_ZALO_LABELS);
        save.run(want, accountId, r.thread_id);
        n++;
      }
    } catch (err) {
      this.d.log?.("Lỗi gắn nhãn mức tiềm năng trên Zalo", { accountId, err: String(err) });
    } finally {
      this.syncing = false;
    }
    return n;
  }

  /** Số khách chờ gắn / gỡ nhãn mức trên Zalo. */
  zaloPending(accountId: number): number {
    const r = this.d.db
      .prepare(
        `SELECT COUNT(*) AS n FROM lead_levels l JOIN conversations c ON c.account_id = l.account_id AND c.thread_id = l.thread_id
         WHERE l.account_id = ? AND c.thread_type = 'user' AND l.zalo_label != CASE l.level ${Object.entries(LEAD_ZALO_LABEL)
           .map(([k, v]) => `WHEN '${k}' THEN '${v}'`)
           .join(" ")} ELSE '' END`,
      )
      .get(accountId) as { n: number };
    return r.n;
  }

  // ---------- Đọc theo mức (Trợ lý, nhiệm vụ) ----------

  /** Số khách mỗi mức. */
  counts(accountId: number, now = Date.now()): Record<LeadLevel, number> {
    const out = Object.fromEntries(Object.keys(LEVEL_RANK).map((k) => [k, 0])) as Record<LeadLevel, number>;
    for (const r of this.all(accountId, now).values()) out[r.level]++;
    return out;
  }

  /** Khách ở các mức đã chọn, điểm cao trước. */
  byLevels(accountId: number, levels: LeadLevel[], now = Date.now()): (LeadView & { name: string })[] {
    const want = new Set(levels);
    const names = new Map(
      (this.d.db.prepare("SELECT thread_id, name FROM conversations WHERE account_id = ? AND thread_type = 'user'").all(accountId) as { thread_id: string; name: string }[]).map(
        (r) => [r.thread_id, r.name],
      ),
    );
    return [...this.all(accountId, now)]
      .filter(([, r]) => want.has(r.level))
      .map(([threadId, r]) => ({ ...r, threadId, name: names.get(threadId) ?? "" }))
      .sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || b.score - a.score);
  }

  config(): LeadConfig {
    return normalizeLeadConfig(this.d.getSetting(LEAD_CONFIG_KEY));
  }
  setConfig(raw: unknown): LeadConfig {
    const cfg = normalizeLeadConfig(raw);
    this.d.setSetting(LEAD_CONFIG_KEY, cfg);
    this.cache.clear();
    return cfg;
  }

  // ---------- Quét tin khách tìm tín hiệu từ khoá ----------

  /** Đọc tin khách mới (sau mốc đã quét) của chat riêng, ghi tín hiệu tự nhận. Trả về số tin đã đọc. */
  scanNew(accountId: number, now = Date.now()): number {
    const key = `lead.scanned.${accountId}`;
    let after = this.d.getSetting<number>(key);
    if (after === undefined) {
      // Lần đầu: bắt đầu từ tin đầu tiên trong BACKFILL_DAYS ngày gần đây.
      const r = this.d.db.prepare("SELECT MIN(id) AS id FROM messages WHERE account_id = ? AND created_at >= ?").get(accountId, now - BACKFILL_DAYS * DAY) as {
        id: number | null;
      };
      after = (r.id ?? Number.MAX_SAFE_INTEGER) - 1;
      if (r.id === null) {
        const max = this.d.db.prepare("SELECT MAX(id) AS id FROM messages").get() as { id: number | null };
        after = max.id ?? 0;
      }
    }
    const rows = this.d.db
      .prepare(
        `SELECT m.id, m.thread_id, m.text, m.created_at FROM messages m
         JOIN conversations c ON c.account_id = m.account_id AND c.thread_id = m.thread_id
         WHERE m.account_id = ? AND m.id > ? AND m.direction = 'in' AND c.thread_type = 'user' AND m.text IS NOT NULL
         ORDER BY m.id LIMIT ?`,
      )
      .all(accountId, after, SCAN_BATCH) as { id: number; thread_id: string; text: string; created_at: number }[];
    const upsert = this.d.db.prepare(
      `INSERT INTO lead_signals (account_id, thread_id, signal, source, on_off, at, quote) VALUES (?, ?, ?, 'auto', 1, ?, ?)
       ON CONFLICT (account_id, thread_id, signal, source) DO UPDATE SET at = excluded.at, quote = excluded.quote`,
    );
    let last = after;
    let changed = false;
    for (const m of rows) {
      last = m.id;
      for (const s of detectSignals(m.text)) {
        upsert.run(accountId, m.thread_id, s, m.created_at, m.text.slice(0, 200));
        changed = true;
      }
    }
    if (rows.length < SCAN_BATCH) {
      // Đọc hết: mốc là tin mới nhất của cả bảng (kể cả tin nhóm / tin ra) để lần sau không đọc lại.
      const max = this.d.db.prepare("SELECT MAX(id) AS id FROM messages WHERE account_id = ?").get(accountId) as { id: number | null };
      last = Math.max(last, max.id ?? 0);
    }
    if (last !== after) this.d.setSetting(key, last);
    if (changed) this.cache.delete(accountId);
    return rows.length;
  }

  // ---------- Chấm điểm ----------

  /** Điểm mọi khách chat riêng của một nick (giữ trong bộ nhớ 1 phút). */
  all(accountId: number, now = Date.now()): Map<string, LeadResult> {
    const hit = this.cache.get(accountId);
    if (hit && now - hit.at < CACHE_MS) return hit.leads;
    const leads = this.compute(accountId, now);
    this.cache.set(accountId, { at: now, leads });
    return leads;
  }

  get(accountId: number, threadId: string, now = Date.now()): LeadResult {
    return this.compute(accountId, now, threadId).get(threadId) ?? computeLead(emptyInput(), this.config(), now);
  }

  private compute(accountId: number, now: number, only?: string): Map<string, LeadResult> {
    const db = this.d.db;
    const cfg = this.config();
    const inputs = new Map<string, LeadInput>();
    const one = only ? " AND thread_id = ?" : "";
    const args = (...a: (number | string)[]) => (only ? [...a, only] : a);
    const input = (t: string) => {
      let x = inputs.get(t);
      if (!x) inputs.set(t, (x = emptyInput()));
      return x;
    };
    // Khách chat riêng + tin cuối khách nhắn.
    const convs = db
      .prepare(
        `SELECT c.thread_id, (SELECT MAX(m.created_at) FROM messages m WHERE m.account_id = c.account_id AND m.thread_id = c.thread_id AND m.direction = 'in') AS last_in
         FROM conversations c WHERE c.account_id = ? AND c.thread_type = 'user'${one.replace("thread_id", "c.thread_id")}`,
      )
      .all(...args(accountId)) as { thread_id: string; last_in: number | null }[];
    for (const c of convs) input(c.thread_id).lastInboundAt = c.last_in ?? 0;
    const known = (t: string) => inputs.has(t);

    // Tín hiệu từ khoá + chỉnh tay.
    for (const r of db.prepare(`SELECT thread_id, signal, source, on_off, at, quote, by FROM lead_signals WHERE account_id = ?${one}`).all(...args(accountId)) as {
      thread_id: string;
      signal: LeadMark;
      source: "auto" | "tay";
      on_off: number;
      at: number;
      quote: string;
      by: string;
    }[]) {
      if (!known(r.thread_id)) continue;
      const x = input(r.thread_id);
      if (r.source === "tay") x.manual[r.signal] = { on: r.on_off === 1, at: r.at, by: r.by };
      else if ((LEAD_SIGNALS as readonly string[]).includes(r.signal)) x.auto[r.signal as LeadSignal] = { at: r.at, quote: r.quote || undefined, source: "auto" };
    }
    // Insight: nỗi đau, mong muốn, lý do chưa mua (câu nguyên văn của khách), đã mua.
    for (const r of db
      .prepare(
        `SELECT thread_id, kind, MAX(said_at) AS at, quote FROM insight_items WHERE account_id = ? AND kind IN ('noi_dau', 'mong_muon', 'ly_do_chua_mua')${one} GROUP BY thread_id, kind`,
      )
      .all(...args(accountId)) as { thread_id: string; kind: string; at: number; quote: string }[]) {
      const s = INSIGHT_SIGNALS[r.kind];
      if (s && known(r.thread_id)) input(r.thread_id).auto[s] = { at: r.at, quote: r.quote, source: "auto" };
    }
    for (const r of db.prepare(`SELECT thread_id FROM insight_threads WHERE account_id = ? AND buy_status = 'da_mua'${one}`).all(...args(accountId)) as {
      thread_id: string;
    }[])
      if (known(r.thread_id)) input(r.thread_id).boughtAuto = true;
    // Trả lời tin chủ động: nhiệm vụ (khách đã trả lời) + tin chăm sóc (khách nhắn lại trong 3 ngày sau tin chăm sóc).
    const reply = (t: string, at: number) => {
      if (!known(t)) return;
      const x = input(t);
      if (!x.auto.tra_loi || x.auto.tra_loi.at < at) x.auto.tra_loi = { at, source: "auto" };
    };
    for (const r of db
      .prepare(`SELECT thread_id, MAX(replied_at) AS at FROM task_recipients WHERE account_id = ? AND replied_at > 0${one} GROUP BY thread_id`)
      .all(...args(accountId)) as { thread_id: string; at: number }[])
      reply(r.thread_id, r.at);
    for (const r of db
      .prepare(
        `SELECT c.thread_id, MAX(m.created_at) AS at FROM care_log c
         JOIN messages m ON m.account_id = c.account_id AND m.thread_id = c.thread_id AND m.direction = 'in' AND m.created_at > c.at AND m.created_at < c.at + ?
         WHERE c.account_id = ? AND c.kind = 'sent'${one.replace("thread_id", "c.thread_id")} GROUP BY c.thread_id`,
      )
      .all(...args(3 * DAY, accountId)) as { thread_id: string; at: number }[])
      reply(r.thread_id, r.at);
    // Nhắn lại nhiều ngày: khách nhắn ít nhất 3 ngày khác nhau trong 14 ngày qua (giờ Việt Nam).
    for (const r of db
      .prepare(
        `SELECT thread_id, COUNT(DISTINCT CAST((created_at + 25200000) / 86400000 AS INTEGER)) AS days, MAX(created_at) AS at
         FROM messages WHERE account_id = ? AND direction = 'in' AND created_at >= ?${one} GROUP BY thread_id HAVING days >= 3`,
      )
      .all(...args(accountId, now - 14 * DAY)) as { thread_id: string; at: number }[])
      if (known(r.thread_id)) input(r.thread_id).auto.tuong_tac = { at: r.at, source: "auto" };

    const out = new Map<string, LeadResult>();
    for (const [t, x] of inputs) out.set(t, computeLead(x, cfg, now));
    return out;
  }

  // ---------- Chỉnh tay ----------

  /** value: true = thêm, false = bỏ (kể cả tín hiệu tự nhận), null = trả về như app tự chấm. */
  setMark(accountId: number, threadId: string, mark: LeadMark, value: boolean | null, by = "", now = Date.now()) {
    if (value === null)
      this.d.db.prepare("DELETE FROM lead_signals WHERE account_id = ? AND thread_id = ? AND signal = ? AND source = 'tay'").run(accountId, threadId, mark);
    else
      this.d.db
        .prepare(
          `INSERT INTO lead_signals (account_id, thread_id, signal, source, on_off, at, by) VALUES (?, ?, ?, 'tay', ?, ?, ?)
           ON CONFLICT (account_id, thread_id, signal, source) DO UPDATE SET on_off = excluded.on_off, at = excluded.at, by = excluded.by`,
        )
        .run(accountId, threadId, mark, value ? 1 : 0, now, by);
    this.cache.delete(accountId);
    // Chủ tự đánh dấu thì không báo lại "khách nóng lên" cho chính chủ.
    this.trackLevels(accountId, now, true);
  }

  // ---------- Khách vừa lên mức ----------

  /**
   * So mức mới với mức đã lưu. Lên Rất tiềm năng / Sẵn sàng mua thì ghi mốc (trang Hôm nay); lên Sẵn sàng mua thì báo chủ.
   * Lần đầu chạy (chưa lưu mức nào): chỉ ghi, không báo, để không dội hàng trăm thông báo cũ.
   */
  trackLevels(accountId: number, now = Date.now(), silent = false) {
    const db = this.d.db;
    const leads = this.all(accountId, now);
    const saved = new Map(
      (db.prepare("SELECT thread_id, level FROM lead_levels WHERE account_id = ?").all(accountId) as { thread_id: string; level: LeadLevel }[]).map((r) => [
        r.thread_id,
        r.level,
      ]),
    );
    const seeding = saved.size === 0;
    const ins = db.prepare(
      `INSERT INTO lead_levels (account_id, thread_id, level, score, prev_level, changed_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (account_id, thread_id) DO UPDATE SET level = excluded.level, score = excluded.score, prev_level = excluded.prev_level, changed_at = excluded.changed_at`,
    );
    const quiet = db.prepare("UPDATE lead_levels SET level = ?, score = ? WHERE account_id = ? AND thread_id = ?");
    const hot: string[] = [];
    db.exec("BEGIN");
    try {
      for (const [t, r] of leads) {
        const before = saved.get(t);
        if (before === r.level) continue;
        const prev: LeadLevel = before ?? "chua";
        const rose = !seeding && LEVEL_RANK[r.level] >= 2 && LEVEL_RANK[r.level] > LEVEL_RANK[prev];
        if (rose) {
          ins.run(accountId, t, r.level, r.score, prev, now);
          if (r.level === "san_sang" && !silent) hot.push(t);
        } else if (before === undefined) ins.run(accountId, t, r.level, r.score, "", 0);
        else quiet.run(r.level, r.score, accountId, t);
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    for (const t of hot.slice(0, 10)) {
      const name = this.name(accountId, t);
      const why = leads.get(t)?.reasons[0];
      this.d.onHot?.(accountId, t, `🔥 ${name} vừa lên mức Sẵn sàng mua${why ? `: ${why.label.toLowerCase()}${why.quote ? ` ("${why.quote.slice(0, 80)}")` : ""}` : ""}. Nên liên hệ sớm.`);
    }
  }

  /** Khách vừa lên Rất tiềm năng / Sẵn sàng mua trong 3 ngày qua (hoặc withinMs), và vẫn đang ở mức đó. */
  rising(accountId: number, now = Date.now(), withinMs = RISING_MS): RisingLead[] {
    const leads = this.all(accountId, now);
    const rows = this.d.db
      .prepare(
        `SELECT l.thread_id, l.prev_level, l.changed_at, c.name FROM lead_levels l
         JOIN conversations c ON c.account_id = l.account_id AND c.thread_id = l.thread_id
         WHERE l.account_id = ? AND l.changed_at >= ? AND l.level IN ('rat', 'san_sang') ORDER BY l.changed_at DESC LIMIT 100`,
      )
      .all(accountId, now - withinMs) as { thread_id: string; prev_level: LeadLevel | ""; changed_at: number; name: string }[];
    return rows.flatMap((r) => {
      const cur = leads.get(r.thread_id);
      if (!cur || LEVEL_RANK[cur.level] < 2) return [];
      const why = cur.reasons[0];
      return [
        {
          threadId: r.thread_id,
          name: r.name,
          level: cur.level,
          prevLevel: r.prev_level,
          score: cur.score,
          changedAt: r.changed_at,
          why: why ? why.label + (why.quote ? `: "${why.quote.slice(0, 90)}"` : "") : LEVEL_LABEL[cur.level],
        },
      ];
    });
  }

  private name(accountId: number, threadId: string): string {
    const r = this.d.db.prepare("SELECT name FROM conversations WHERE account_id = ? AND thread_id = ?").get(accountId, threadId) as { name: string } | undefined;
    return r?.name || "Một khách";
  }
}

const emptyInput = (): LeadInput => ({ auto: {}, manual: {}, boughtAuto: false, lastInboundAt: 0 });
