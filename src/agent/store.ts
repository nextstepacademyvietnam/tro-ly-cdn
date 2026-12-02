import type { DB } from "../server/db.js";

/** Thẻ đính kèm một tin của trợ lý (giao diện vẽ riêng). */
export type AgentCard =
  /** Việc trợ lý đã làm ngay (gắn nhãn, thêm kiến thức…); undoable = còn hoàn tác được. */
  | { kind: "done"; items: string[]; undoable: boolean; undone?: boolean }
  /** Một nhiệm vụ (kế hoạch chờ duyệt, tiến độ, báo cáo): giao diện đọc trạng thái mới nhất theo mã. */
  | { kind: "task"; taskId: number }
  /** Đề xuất việc (buổi sáng hoặc chủ bấm): mỗi việc một nút "Làm việc này" gửi câu giao việc cho Trợ lý. */
  | { kind: "suggest"; items: { title: string; reason: string; command: string }[] };

export interface AgentMessage {
  id: number;
  /** Cuộc trò chuyện của ai: "may" = chủ máy (app bằng mật khẩu máy, Cloud của tôi); quản lý thì theo email. */
  who: string;
  role: "chu" | "tro_ly";
  /** Tin đến từ đâu: trang Trợ lý trong app, hay Zalo (Cloud của tôi / nick admin). */
  channel: "app" | "zalo";
  /** Người gõ (tên / email khi quản lý đăng nhập bằng email công ty). */
  author: string;
  text: string;
  cards: AgentCard[];
  createdAt: number;
}

export interface AgentMemory {
  id: number;
  text: string;
  source: string;
  createdAt: number;
}

interface MessageRow {
  id: number;
  who: string;
  role: "chu" | "tro_ly";
  channel: string;
  author: string;
  text: string;
  cards: string;
  created_at: number;
}

const parseCards = (raw: string): AgentCard[] => {
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as AgentCard[]) : [];
  } catch {
    return [];
  }
};

/** Cuộc trò chuyện giữa chủ và trợ lý (một cuộc liên tục cho cả máy) và bộ nhớ lâu dài của trợ lý. */
export class AgentStore {
  constructor(private readonly db: DB) {}

  add(m: { who?: string; role: AgentMessage["role"]; channel?: AgentMessage["channel"]; author?: string; text: string; cards?: AgentCard[] }, now = Date.now()): number {
    const r = this.db
      .prepare("INSERT INTO agent_messages (who, role, channel, author, text, cards, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(m.who ?? "may", m.role, m.channel ?? "app", (m.author ?? "").slice(0, 120), m.text.slice(0, 20_000), JSON.stringify(m.cards ?? []), now);
    return Number(r.lastInsertRowid);
  }

  /** Các tin gần nhất, cũ trước mới sau. */
  recent(who: string, limit = 50, beforeId?: number): AgentMessage[] {
    const rows = (
      beforeId
        ? this.db.prepare("SELECT * FROM agent_messages WHERE who = ? AND id < ? ORDER BY id DESC LIMIT ?").all(who, beforeId, limit)
        : this.db.prepare("SELECT * FROM agent_messages WHERE who = ? ORDER BY id DESC LIMIT ?").all(who, limit)
    ) as unknown as MessageRow[];
    return rows.reverse().map((r) => ({
      id: Number(r.id),
      who: r.who,
      role: r.role,
      channel: r.channel === "zalo" ? "zalo" : "app",
      author: r.author,
      text: r.text,
      cards: parseCards(r.cards),
      createdAt: Number(r.created_at),
    }));
  }

  get(id: number): AgentMessage | undefined {
    const r = this.db.prepare("SELECT * FROM agent_messages WHERE id = ?").get(id) as MessageRow | undefined;
    return r
      ? { id: Number(r.id), who: r.who, role: r.role, channel: r.channel === "zalo" ? "zalo" : "app", author: r.author, text: r.text, cards: parseCards(r.cards), createdAt: Number(r.created_at) }
      : undefined;
  }

  setCards(id: number, cards: AgentCard[]) {
    this.db.prepare("UPDATE agent_messages SET cards = ? WHERE id = ?").run(JSON.stringify(cards), id);
  }

  /** Xoá cuộc trò chuyện (bộ nhớ lâu dài giữ nguyên). */
  clear(who: string) {
    this.db.prepare("DELETE FROM agent_messages WHERE who = ?").run(who);
  }

  // ---------- Bộ nhớ lâu dài ----------
  memories(): AgentMemory[] {
    return (this.db.prepare("SELECT id, text, source, created_at FROM agent_memory ORDER BY id").all() as { id: number; text: string; source: string; created_at: number }[]).map(
      (r) => ({ id: Number(r.id), text: r.text, source: r.source, createdAt: Number(r.created_at) }),
    );
  }

  remember(text: string, source = "", now = Date.now()): number {
    const t = text.trim().slice(0, 1000);
    const dup = this.db.prepare("SELECT id FROM agent_memory WHERE text = ?").get(t) as { id: number } | undefined;
    if (dup) return Number(dup.id);
    return Number(this.db.prepare("INSERT INTO agent_memory (text, source, created_at) VALUES (?, ?, ?)").run(t, source.slice(0, 120), now).lastInsertRowid);
  }

  forget(id: number): boolean {
    return Number(this.db.prepare("DELETE FROM agent_memory WHERE id = ?").run(id).changes) > 0;
  }
}
