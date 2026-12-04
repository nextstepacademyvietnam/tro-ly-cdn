import type { DB } from "../server/db.js";

/** Thẻ đính kèm một tin của trợ lý (giao diện vẽ riêng). */
export type AgentCard =
  /** Việc trợ lý đã làm ngay (gắn nhãn, thêm kiến thức…); undoable = còn hoàn tác được. */
  | { kind: "done"; items: string[]; undoable: boolean; undone?: boolean }
  /** Một nhiệm vụ (kế hoạch chờ duyệt, tiến độ, báo cáo): giao diện đọc trạng thái mới nhất theo mã. */
  | { kind: "task"; taskId: number }
  /** Đề xuất việc (buổi sáng hoặc chủ bấm): mỗi việc một nút "Làm việc này" gửi câu giao việc cho Trợ lý. */
  | { kind: "suggest"; items: { title: string; reason: string; command: string }[] }
  /**
   * Đề xuất lưu kiến thức (sau khi đọc file / chủ kể): mỗi mục một ô tick, chủ bấm Lưu thì app làm các mục đã chọn.
   * call = thẻ ghi sẽ chạy; saved = các mục đã lưu; results = kết quả từng mục.
   */
  | {
      kind: "save";
      items: { label: string; call: { tag: string; attrs: Record<string, string>; body: string } }[];
      saved?: number[];
      results?: string[];
      undoable?: boolean;
      undone?: boolean;
    };

export interface AgentFileRef {
  id: number;
  name: string;
  chars: number;
}

export interface AgentThread {
  id: number;
  title: string;
  /** chat = đoạn chat thường; zalo = lệnh từ Zalo Cloud; sang = đề xuất buổi sáng; nhiem_vu = báo cáo nhiệm vụ. */
  kind: string;
  createdAt: number;
  updatedAt: number;
}

export interface AgentMessage {
  id: number;
  /** Cuộc trò chuyện của ai: "may" = chủ máy (app bằng mật khẩu máy, Cloud của tôi); quản lý thì theo email. */
  who: string;
  threadId: number;
  /** File chủ gửi kèm tin. */
  files: AgentFileRef[];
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
  thread_id: number;
  files: string;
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

const parseFiles = (raw: string): AgentFileRef[] => {
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as AgentFileRef[]) : [];
  } catch {
    return [];
  }
};

/** Tên đoạn chat từ câu đầu: dòng đầu, tối đa ~48 ký tự, cắt ở ranh giới từ. */
export function titleOf(text: string): string {
  const line = text.trim().split("\n")[0]!.replace(/\s+/g, " ");
  if (line.length <= 48) return line || "Đoạn chat";
  const cut = line.slice(0, 48);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 30))}…`;
}

/** Cuộc trò chuyện giữa chủ và trợ lý (một cuộc liên tục cho cả máy) và bộ nhớ lâu dài của trợ lý. */
export class AgentStore {
  constructor(private readonly db: DB) {}

  add(m: { who?: string; threadId?: number; files?: AgentFileRef[]; role: AgentMessage["role"]; channel?: AgentMessage["channel"]; author?: string; text: string; cards?: AgentCard[] }, now = Date.now()): number {
    const who = m.who ?? "may";
    const threadId = m.threadId ?? this.ensureThread(who, "chat", "Trò chuyện", now);
    // Đoạn chat chưa có tên: lấy câu đầu tiên của chủ.
    if (m.role === "chu") this.db.prepare("UPDATE agent_threads SET title = ? WHERE id = ? AND title = ''").run(titleOf(m.text), threadId);
    this.db.prepare("UPDATE agent_threads SET updated_at = ? WHERE id = ?").run(now, threadId);
    const r = this.db
      .prepare("INSERT INTO agent_messages (who, thread_id, files, role, channel, author, text, cards, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(who, threadId, JSON.stringify(m.files ?? []), m.role, m.channel ?? "app", (m.author ?? "").slice(0, 120), m.text.slice(0, 20_000), JSON.stringify(m.cards ?? []), now);
    return Number(r.lastInsertRowid);
  }

  /** Các tin gần nhất, cũ trước mới sau. */
  /** Các tin gần nhất của một đoạn chat (không truyền đoạn = mọi đoạn của người đó), cũ trước mới sau. */
  recent(who: string, limit = 50, beforeId?: number, threadId?: number): AgentMessage[] {
    const t = threadId ? " AND thread_id = ?" : "";
    const args: (string | number)[] = threadId ? [who, threadId] : [who];
    const rows = (
      beforeId
        ? this.db.prepare(`SELECT * FROM agent_messages WHERE who = ?${t} AND id < ? ORDER BY id DESC LIMIT ?`).all(...args, beforeId, limit)
        : this.db.prepare(`SELECT * FROM agent_messages WHERE who = ?${t} ORDER BY id DESC LIMIT ?`).all(...args, limit)
    ) as unknown as MessageRow[];
    return rows.reverse().map((r) => ({
      id: Number(r.id),
      who: r.who,
      threadId: Number(r.thread_id),
      files: parseFiles(r.files),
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
      ? { id: Number(r.id), who: r.who, threadId: Number(r.thread_id), files: parseFiles(r.files), role: r.role, channel: r.channel === "zalo" ? "zalo" : "app", author: r.author, text: r.text, cards: parseCards(r.cards), createdAt: Number(r.created_at) }
      : undefined;
  }

  setCards(id: number, cards: AgentCard[]) {
    this.db.prepare("UPDATE agent_messages SET cards = ? WHERE id = ?").run(JSON.stringify(cards), id);
  }

  /** Xoá mọi đoạn chat của một người (bộ nhớ lâu dài giữ nguyên). */
  clear(who: string) {
    this.db.prepare("DELETE FROM agent_messages WHERE who = ?").run(who);
    this.db.prepare("DELETE FROM agent_threads WHERE who = ?").run(who);
  }

  // ---------- Đoạn chat ----------
  threads(who: string, limit = 100): AgentThread[] {
    return (
      this.db.prepare("SELECT id, title, kind, created_at, updated_at FROM agent_threads WHERE who = ? ORDER BY updated_at DESC LIMIT ?").all(who, limit) as {
        id: number;
        title: string;
        kind: string;
        created_at: number;
        updated_at: number;
      }[]
    ).map((r) => ({ id: Number(r.id), title: r.title, kind: r.kind, createdAt: Number(r.created_at), updatedAt: Number(r.updated_at) }));
  }

  thread(who: string, id: number): AgentThread | undefined {
    return this.threads(who, 1000).find((t) => t.id === id);
  }

  createThread(who: string, title = "", kind = "chat", now = Date.now()): number {
    return Number(this.db.prepare("INSERT INTO agent_threads (who, title, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(who, title.slice(0, 120), kind, now, now).lastInsertRowid);
  }

  /** Đoạn chat cố định theo loại (Zalo, báo cáo nhiệm vụ…; "chat" = đoạn gần nhất). Chưa có thì tạo. */
  ensureThread(who: string, kind: string, title: string, now = Date.now()): number {
    const r = this.db.prepare("SELECT id FROM agent_threads WHERE who = ? AND kind = ? ORDER BY updated_at DESC LIMIT 1").get(who, kind) as { id: number } | undefined;
    return r ? Number(r.id) : this.createThread(who, title, kind, now);
  }

  renameThread(who: string, id: number, title: string): boolean {
    return Number(this.db.prepare("UPDATE agent_threads SET title = ? WHERE who = ? AND id = ?").run(title.trim().slice(0, 120), who, id).changes) > 0;
  }

  deleteThread(who: string, id: number): boolean {
    const n = Number(this.db.prepare("DELETE FROM agent_threads WHERE who = ? AND id = ?").run(who, id).changes);
    if (n) this.db.prepare("DELETE FROM agent_messages WHERE who = ? AND thread_id = ?").run(who, id);
    return n > 0;
  }

  // ---------- File chủ gửi trong chat ----------
  addFile(who: string, name: string, text: string, bytes: number, now = Date.now()): AgentFileRef {
    const id = Number(this.db.prepare("INSERT INTO agent_files (who, name, text, bytes, created_at) VALUES (?, ?, ?, ?, ?)").run(who, name.slice(0, 200), text, bytes, now).lastInsertRowid);
    return { id, name: name.slice(0, 200), chars: text.length };
  }

  file(who: string, id: number): { id: number; name: string; text: string; bytes: number } | undefined {
    return this.db.prepare("SELECT id, name, text, bytes FROM agent_files WHERE who = ? AND id = ?").get(who, id) as { id: number; name: string; text: string; bytes: number } | undefined;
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
