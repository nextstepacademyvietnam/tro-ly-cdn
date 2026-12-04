import type { ReplierAccount } from "../core/replier.js";
import type { Engine } from "../engines/index.js";
import type { GroupTracker } from "../groups/tracker.js";
import type { InsightStore } from "../insight/store.js";
import type { DB } from "../server/db.js";
import type { TaskStore } from "../tasks/store.js";
import type { AgentStore } from "./store.js";

const DAY = 86_400_000;
const VN = 7 * 3_600_000;
/** Giờ đề xuất mỗi sáng (giờ Việt Nam, phút trong ngày). */
export const MORNING_AT = 8 * 60;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const vnMinute = (ms: number) => {
  const d = new Date(ms + VN);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

export interface Suggestion {
  title: string;
  reason: string;
  /** Câu giao việc gửi cho Trợ lý khi chủ bấm "Làm việc này". */
  command: string;
}

export interface MorningDeps {
  db: DB;
  store: AgentStore;
  insight: InsightStore;
  groups: GroupTracker;
  tasks: TaskStore | null;
  accounts: { list(): { id: number; name: string }[]; account(id: number): ReplierAccount | undefined };
  /** Số khách tới lượt chăm sóc hôm nay. */
  careDueToday(accountId: number, now: number): number;
  /** Nhắn lên Zalo Cloud của tôi (đã gom, tôn trọng giờ yên lặng). */
  alert(accountId: number, text: string): void;
  getSetting<T>(key: string): T | undefined;
  setSetting(key: string, value: unknown): void;
  engine(): Engine | null;
  now?: () => number;
  log?: (msg: string, extra?: object) => void;
}

/** Đọc thẻ đề xuất AI trả về. */
export function parseSuggestions(raw: string): { text: string; items: Suggestion[] } {
  const items: Suggestion[] = [];
  const re = /<de_xuat\b([^>]*)>([\s\S]*?)<\/de_xuat\s*>/gi;
  for (const m of raw.matchAll(re)) {
    const at = m[1] ?? "";
    const get = (k: string) => new RegExp(`${k}\\s*=\\s*"([^"]*)"`, "i").exec(at)?.[1]?.trim() ?? "";
    const command = (m[2] ?? "").trim();
    if (get("tieu_de") && command) items.push({ title: get("tieu_de").slice(0, 120), reason: get("ly_do").slice(0, 300), command: command.slice(0, 600) });
  }
  return { text: raw.replace(re, "").replace(/\n{3,}/g, "\n\n").trim(), items: items.slice(0, 3) };
}

/**
 * Đề xuất việc mỗi sáng: 8:00 giờ VN, một lần mỗi ngày, AI xem tình hình các nick (khách chờ, chăm sóc tới hạn, chủ đề
 * mới nổi, nhóm lâu im, nhiệm vụ vừa xong, khách im lặng lâu) và đề xuất tối đa 3 việc. Hiện trong trang Trợ lý (bấm
 * "Làm việc này" là giao cho Trợ lý lập kế hoạch) và nhắn lên Zalo Cloud của tôi.
 */
export class MorningSuggester {
  private readonly now: () => number;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly d: MorningDeps) {
    this.now = d.now ?? Date.now;
  }

  start(intervalMs = 5 * 60_000) {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Tới 8:00 và hôm nay chưa đề xuất thì đề xuất (cho chủ máy). */
  async tick(now = this.now()): Promise<void> {
    if (this.running || vnMinute(now) < MORNING_AT || vnMinute(now) > 20 * 60) return;
    const day = vnDay(now);
    if (this.d.getSetting<string>("agent.morningDay") === day) return;
    this.d.setSetting("agent.morningDay", day);
    try {
      await this.run("may", this.d.accounts.list().map((a) => a.id), true);
    } catch (err) {
      this.d.log?.("Đề xuất buổi sáng lỗi", { err: (err as Error).message });
    }
  }

  /** Tình hình ngắn gọn từng nick để AI đề xuất. */
  situation(accountIds: number[], now = this.now()): string {
    const out: string[] = [];
    for (const id of accountIds) {
      const acc = this.d.accounts.account(id);
      if (!acc) continue;
      const name = this.d.accounts.list().find((a) => a.id === id)?.name ?? `Nick ${id}`;
      const convs = acc.inbox.conversations(5000);
      const waiting = acc.inbox.waitingReplies(now, 30 * 60_000, 3 * DAY).size;
      const human = convs.filter((c) => c.handoff_until > now).length;
      const silent = convs.filter((c) => c.thread_type === "user" && c.last_message_at < now - 30 * DAY && c.last_message_at > now - 180 * DAY).length;
      const emerging = this.d.insight
        .topicStats(id, { from: now - 7 * DAY, to: now })
        .filter((t) => t.customers >= 2 && t.customers > t.prevCustomers)
        .slice(0, 5)
        .map((t) => `${t.name} (${t.customers} khách, tuần trước ${t.prevCustomers})`);
      const quietGroups = this.d.groups
        .tracked(id)
        .filter((g) => (acc.inbox.conversation(g.group_id)?.last_message_at ?? 0) < now - 14 * DAY)
        .map((g) => `${g.name} (${g.member_count} thành viên)`)
        .slice(0, 5);
      const tasks = this.d.tasks?.list([id], 20) ?? [];
      const done = tasks.filter((t) => t.status === "xong" && now - t.finishedAt < 3 * DAY).map((t) => {
        const p = this.d.tasks!.progress(t.id);
        return `"${t.title}" (gửi ${p.sent}, trả lời ${p.replied}, cần bạn ${p.needYou})`;
      });
      const running = tasks.filter((t) => t.status === "dang_chay").map((t) => `"${t.title}"`);
      out.push(
        [
          `### ${name} (nick ${id})${acc.isConnected() ? "" : " — đang mất kết nối Zalo"}`,
          `Khách chờ trả lời > 30 phút: ${waiting}; khách đang chờ người thật: ${human}; chăm sóc tới hạn hôm nay: ${this.d.careDueToday(id, now)}`,
          `Khách im lặng 30–180 ngày: ${silent}`,
          `Chủ đề khách nhắc tăng tuần này: ${emerging.join("; ") || "không có"}`,
          `Nhóm theo dõi im hơn 14 ngày: ${quietGroups.join("; ") || "không có"}`,
          `Nhiệm vụ vừa xong: ${done.join("; ") || "không có"}; đang chạy: ${running.join(", ") || "không có"}`,
        ].join("\n"),
      );
    }
    return out.join("\n\n");
  }

  /** Đề xuất ngay (sáng tự chạy, hoặc chủ bấm). Trả mã đoạn chat đề xuất, null nếu không đề xuất được. */
  async run(who: string, accountIds: number[], toZalo: boolean): Promise<number | null> {
    if (this.running) return null;
    const engine = this.d.engine();
    if (!engine || !accountIds.length) return null;
    this.running = true;
    try {
      const raw = await engine.generate({
        system: [
          "Bạn là trợ lý nhân sự của chủ doanh nghiệp nhỏ, chăm khách qua Zalo. Mỗi sáng bạn đề xuất tối đa 3 việc nên làm hôm nay, dựa trên tình hình thật bên dưới (không bịa số).",
          "Ưu tiên việc mang lại doanh thu hoặc giữ khách: khách đang chờ, khách quan tâm chủ đề đang tăng, khách im lặng lâu nên hỏi thăm, nhóm lâu không tương tác, theo dõi tiếp khách sau nhiệm vụ vừa xong.",
          "Mỗi việc là một thẻ: <de_xuat tieu_de=\"tên việc ngắn\" ly_do=\"vì sao, kèm con số\">câu giao việc cho trợ lý, viết như chủ nói, đủ rõ đối tượng và mục đích (VD: Nhắn các khách im lặng hơn 30 ngày ở nick Thu Thảo, hỏi thăm và giới thiệu lịch khai giảng mới)</de_xuat>",
          "Trước các thẻ viết 1 câu chào ngắn tóm tình hình. Không có gì đáng làm thì chỉ viết 1 câu, không thẻ nào. Xưng em, gọi anh/chị.",
        ].join("\n"),
        messages: [{ role: "user", content: `Hôm nay ${vnDay(this.now())}. Tình hình:\n${this.situation(accountIds)}` }],
      });
      const { text, items } = parseSuggestions(raw);
      const day = new Date(this.now() + VN).toISOString().slice(5, 10).split("-").reverse().join("/");
      const threadId = this.d.store.createThread(who, `Đề xuất việc ${day}`, "sang");
      this.d.store.add({ who, threadId, role: "tro_ly", text: text || "Chào buổi sáng ạ.", cards: items.length ? [{ kind: "suggest", items }] : [] });
      if (toZalo && items.length && accountIds[0] !== undefined) {
        this.d.alert(
          accountIds[0],
          [`☀️ ${text}`, ...items.map((s, i) => `${i + 1}. ${s.title} — ${s.reason}`), 'Nhắn "bot làm việc 1" (hoặc 2, 3) để em lập kế hoạch, hoặc mở trang Trợ lý trong app.'].join("\n"),
        );
      }
      return threadId;
    } finally {
      this.running = false;
    }
  }
}
