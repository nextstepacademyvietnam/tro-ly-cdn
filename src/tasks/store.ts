import type { DB } from "../server/db.js";

export type TaskStatus = "cho_duyet" | "dang_chay" | "tam_dung" | "xong" | "huy";
export type TaskGoal = "hoi_tham" | "feedback" | "gioi_thieu" | "khac";
export type RecipientStatus = "cho_gui" | "da_gui" | "loi" | "bo_qua" | "da_tra_loi" | "can_ban" | "xong";
export type RecipientFlag = "" | "muon_mua" | "khen" | "che" | "khieu_nai" | "cau_hoi" | "khong_quan_tam" | "binh_thuong";

/** Gửi tới ai: thành viên một nhóm (nhắn riêng), đăng vào nhóm, khách theo nhãn, khách lọc theo điều kiện. */
export type TaskTarget =
  | { kind: "members"; groupId: string; name: string }
  | { kind: "group"; groupId: string; name: string }
  | { kind: "label"; label: string }
  | { kind: "filter"; filter: "tu_khoa" | "im_lang" | "cho_tra_loi"; keyword?: string; days?: number; desc: string }
  /** Một hay vài khách cụ thể, theo tên (trong Hộp thư) hoặc số điện thoại (số chưa có thì tìm Zalo theo số). */
  | { kind: "people"; queries: string[] }
  /** Khách theo mức tiềm năng (chấm điểm khách), VD Rất tiềm năng + Sẵn sàng mua. */
  | { kind: "lead"; levels: string[]; desc: string };

export interface Task {
  id: number;
  accountId: number;
  who: string;
  title: string;
  goal: TaskGoal;
  /** Mục tiêu chi tiết và cách trò chuyện tiếp khi khách trả lời. */
  brief: string;
  target: TaskTarget;
  /** Tin mẫu (có {tên}, {xưng hô}); người nhận lần lượt nhận từng mẫu. */
  samples: string[];
  maxTurns: number;
  replyDays: number;
  profileId: number | null;
  startAt: number;
  status: TaskStatus;
  /** Người bị bỏ khỏi danh sách lúc lập (lý do, số người). */
  skipped: { reason: string; count: number }[];
  report: string;
  createdAt: number;
  approvedAt: number;
  finishedAt: number;
}

export interface Recipient {
  taskId: number;
  accountId: number;
  threadId: string;
  threadType: "user" | "group";
  name: string;
  status: RecipientStatus;
  text: string;
  error: string;
  sentAt: number;
  repliedAt: number;
  summarizedAt: number;
  outcome: string;
  flag: RecipientFlag;
}

export interface TaskProgress {
  total: number;
  pending: number;
  sent: number;
  failed: number;
  skipped: number;
  replied: number;
  needYou: number;
  done: number;
}

const json = <T>(raw: unknown, fallback: T): T => {
  try {
    return raw ? (JSON.parse(String(raw)) as T) : fallback;
  } catch {
    return fallback;
  }
};

function toTask(r: Record<string, unknown>): Task {
  return {
    id: Number(r.id),
    accountId: Number(r.account_id),
    who: String(r.who),
    title: String(r.title),
    goal: String(r.goal) as TaskGoal,
    brief: String(r.brief),
    target: json<TaskTarget>(r.target, { kind: "label", label: "" }),
    samples: json<string[]>(r.samples, []),
    maxTurns: Number(r.max_turns),
    replyDays: Number(r.reply_days),
    profileId: r.profile_id === null || r.profile_id === undefined ? null : Number(r.profile_id),
    startAt: Number(r.start_at),
    status: String(r.status) as TaskStatus,
    skipped: json(r.skipped, []),
    report: String(r.report),
    createdAt: Number(r.created_at),
    approvedAt: Number(r.approved_at),
    finishedAt: Number(r.finished_at),
  };
}

function toRecipient(r: Record<string, unknown>): Recipient {
  return {
    taskId: Number(r.task_id),
    accountId: Number(r.account_id),
    threadId: String(r.thread_id),
    threadType: r.thread_type === "group" ? "group" : "user",
    name: String(r.name),
    status: String(r.status) as RecipientStatus,
    text: String(r.text),
    error: String(r.error),
    sentAt: Number(r.sent_at),
    repliedAt: Number(r.replied_at),
    summarizedAt: Number(r.summarized_at),
    outcome: String(r.outcome),
    flag: String(r.flag) as RecipientFlag,
  };
}

/** Nhiệm vụ và người nhận của từng nhiệm vụ. */
export class TaskStore {
  constructor(private readonly db: DB) {}

  create(
    t: Omit<Task, "id" | "status" | "report" | "createdAt" | "approvedAt" | "finishedAt">,
    recipients: { threadId: string; threadType: "user" | "group"; name: string }[],
    now = Date.now(),
  ): number {
    this.db.exec("BEGIN");
    try {
      const id = Number(
        this.db
          .prepare(
            `INSERT INTO tasks (account_id, who, title, goal, brief, target, samples, max_turns, reply_days, profile_id, start_at, skipped, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            t.accountId,
            t.who,
            t.title.slice(0, 200),
            t.goal,
            t.brief.slice(0, 4000),
            JSON.stringify(t.target),
            JSON.stringify(t.samples),
            t.maxTurns,
            t.replyDays,
            t.profileId,
            t.startAt,
            JSON.stringify(t.skipped),
            now,
          ).lastInsertRowid,
      );
      this.insertRecipients(id, t.accountId, recipients);
      this.db.exec("COMMIT");
      return id;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  get(id: number): Task | undefined {
    const r = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return r ? toTask(r) : undefined;
  }

  list(accountIds: number[], limit = 100): Task[] {
    if (!accountIds.length) return [];
    return (
      this.db.prepare(`SELECT * FROM tasks WHERE account_id IN (${accountIds.map(() => "?").join(",")}) ORDER BY id DESC LIMIT ?`).all(...accountIds, limit) as Record<string, unknown>[]
    ).map(toTask);
  }

  byStatus(status: TaskStatus): Task[] {
    return (this.db.prepare("SELECT * FROM tasks WHERE status = ? ORDER BY id").all(status) as Record<string, unknown>[]).map(toTask);
  }

  update(id: number, patch: Partial<Pick<Task, "samples" | "startAt" | "maxTurns" | "replyDays" | "brief" | "title" | "profileId">>) {
    const cols: string[] = [];
    const vals: unknown[] = [];
    const set = (c: string, v: unknown) => (cols.push(`${c} = ?`), vals.push(v));
    if (patch.samples) set("samples", JSON.stringify(patch.samples));
    if (patch.startAt !== undefined) set("start_at", patch.startAt);
    if (patch.maxTurns !== undefined) set("max_turns", patch.maxTurns);
    if (patch.replyDays !== undefined) set("reply_days", patch.replyDays);
    if (patch.brief !== undefined) set("brief", patch.brief.slice(0, 4000));
    if (patch.title !== undefined) set("title", patch.title.slice(0, 200));
    if (patch.profileId !== undefined) set("profile_id", patch.profileId);
    if (!cols.length) return;
    this.db.prepare(`UPDATE tasks SET ${cols.join(", ")} WHERE id = ?`).run(...(vals as (string | number | null)[]), id);
  }

  setStatus(id: number, status: TaskStatus, now = Date.now()) {
    const extra = status === "dang_chay" ? ", approved_at = CASE WHEN approved_at = 0 THEN ? ELSE approved_at END" : status === "xong" || status === "huy" ? ", finished_at = ?" : "";
    this.db.prepare(`UPDATE tasks SET status = ?${extra} WHERE id = ?`).run(...(extra ? [status, now, id] : [status, id]));
  }

  setReport(id: number, report: string) {
    this.db.prepare("UPDATE tasks SET report = ? WHERE id = ?").run(report.slice(0, 20_000), id);
  }

  // ---------- Người nhận ----------
  recipients(taskId: number): Recipient[] {
    return (this.db.prepare("SELECT * FROM task_recipients WHERE task_id = ? ORDER BY rowid").all(taskId) as Record<string, unknown>[]).map(toRecipient);
  }

  progress(taskId: number): TaskProgress {
    const rows = this.db.prepare("SELECT status, COUNT(*) AS n FROM task_recipients WHERE task_id = ? GROUP BY status").all(taskId) as { status: RecipientStatus; n: number }[];
    const p: TaskProgress = { total: 0, pending: 0, sent: 0, failed: 0, skipped: 0, replied: 0, needYou: 0, done: 0 };
    for (const r of rows) {
      const n = Number(r.n);
      p.total += n;
      if (r.status === "cho_gui") p.pending += n;
      else if (r.status === "loi") p.failed += n;
      else if (r.status === "bo_qua") p.skipped += n;
      else {
        p.sent += n; // đã gửi (kể cả đã trả lời, cần bạn, xong)
        if (r.status === "da_tra_loi" || r.status === "can_ban" || r.status === "xong") p.replied += n;
        if (r.status === "can_ban") p.needYou += n;
        if (r.status === "xong") p.done += n;
      }
    }
    return p;
  }

  /** Các nick còn tin nhiệm vụ chờ gửi (nhiệm vụ đang chạy, tới giờ bắt đầu). */
  queueAccounts(now: number): number[] {
    return (
      this.db
        .prepare("SELECT DISTINCT r.account_id FROM task_recipients r JOIN tasks t ON t.id = r.task_id WHERE r.status = 'cho_gui' AND t.status = 'dang_chay' AND t.start_at <= ?")
        .all(now) as { account_id: number }[]
    ).map((r) => Number(r.account_id));
  }

  /** Người nhận kế tiếp của một nick (nhiệm vụ cũ trước). */
  nextSend(accountId: number, now: number): (Recipient & { task: Task }) | undefined {
    const r = this.db
      .prepare(
        `SELECT r.* FROM task_recipients r JOIN tasks t ON t.id = r.task_id
         WHERE r.account_id = ? AND r.status = 'cho_gui' AND t.status = 'dang_chay' AND t.start_at <= ? ORDER BY t.id, r.rowid LIMIT 1`,
      )
      .get(accountId, now) as Record<string, unknown> | undefined;
    if (!r) return undefined;
    const rec = toRecipient(r);
    return { ...rec, task: this.get(rec.taskId)! };
  }

  /** Thứ tự của người nhận trong nhiệm vụ (để xoay vòng tin mẫu). */
  sentIndex(taskId: number): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM task_recipients WHERE task_id = ? AND status <> 'cho_gui'").get(taskId) as { n: number }).n;
  }

  markSent(taskId: number, threadId: string, text: string, now: number) {
    this.db.prepare("UPDATE task_recipients SET status = 'da_gui', text = ?, sent_at = ?, error = '' WHERE task_id = ? AND thread_id = ?").run(text.slice(0, 4000), now, taskId, threadId);
  }

  markFailed(taskId: number, threadId: string, error: string) {
    this.db.prepare("UPDATE task_recipients SET status = 'loi', error = ? WHERE task_id = ? AND thread_id = ?").run(error.slice(0, 500), taskId, threadId);
  }

  markSkipped(taskId: number, threadId: string, reason: string) {
    this.db.prepare("UPDATE task_recipients SET status = 'bo_qua', error = ? WHERE task_id = ? AND thread_id = ?").run(reason.slice(0, 500), taskId, threadId);
  }

  /** Tin nhiệm vụ đã gửi riêng (không tính đăng nhóm) của một nick từ mốc `since` (để giữ trần mỗi ngày chung). */
  sentSince(accountId: number, since: number): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM task_recipients WHERE account_id = ? AND thread_type = 'user' AND sent_at >= ?").get(accountId, since) as { n: number }).n;
  }

  /** Khách đã nhận tin của bất kỳ nhiệm vụ nào từ mốc `since` (để không nhắn dồn một người) → lần nhận gần nhất. */
  recentlyMessaged(accountId: number, since: number): Map<string, number> {
    const rows = this.db
      .prepare("SELECT thread_id, MAX(sent_at) AS at FROM task_recipients WHERE account_id = ? AND sent_at >= ? GROUP BY thread_id")
      .all(accountId, since) as { thread_id: string; at: number }[];
    return new Map(rows.map((r) => [r.thread_id, Number(r.at)]));
  }

  /** Thay danh sách người nhận của kế hoạch CHƯA duyệt (chưa gửi ai). */
  replaceRecipients(taskId: number, recipients: { threadId: string; threadType: "user" | "group"; name: string }[], skipped: Task["skipped"]) {
    const t = this.get(taskId);
    if (!t || t.status !== "cho_duyet") throw new Error("Chỉ sửa được kế hoạch đang chờ duyệt");
    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM task_recipients WHERE task_id = ?").run(taskId);
      this.insertRecipients(taskId, t.accountId, recipients);
      this.db.prepare("UPDATE tasks SET skipped = ? WHERE id = ?").run(JSON.stringify(skipped), taskId);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private insertRecipients(taskId: number, accountId: number, recipients: { threadId: string; threadType: "user" | "group"; name: string }[]) {
    const ins = this.db.prepare("INSERT OR IGNORE INTO task_recipients (task_id, account_id, thread_id, thread_type, name) VALUES (?, ?, ?, ?, ?)");
    for (const r of recipients) ins.run(taskId, accountId, r.threadId, r.threadType, r.name.slice(0, 200));
  }

  /** Nhiệm vụ đang trò chuyện với khách này (đã gửi, còn trong số ngày chờ phản hồi, nhiệm vụ đang chạy). */
  activeFor(accountId: number, threadId: string, now: number): (Recipient & { task: Task }) | undefined {
    const r = this.db
      .prepare(
        `SELECT r.* FROM task_recipients r JOIN tasks t ON t.id = r.task_id
         WHERE r.account_id = ? AND r.thread_id = ? AND r.thread_type = 'user' AND r.status IN ('da_gui', 'da_tra_loi') AND t.status = 'dang_chay'
           AND r.sent_at > 0 AND r.sent_at >= ? - t.reply_days * 86400000
         ORDER BY r.sent_at DESC LIMIT 1`,
      )
      .get(accountId, threadId, now) as Record<string, unknown> | undefined;
    if (!r) return undefined;
    const rec = toRecipient(r);
    return { ...rec, task: this.get(rec.taskId)! };
  }

  markReplied(taskId: number, threadId: string, now: number) {
    this.db
      .prepare("UPDATE task_recipients SET status = CASE WHEN status = 'da_gui' THEN 'da_tra_loi' ELSE status END, replied_at = ? WHERE task_id = ? AND thread_id = ?")
      .run(now, taskId, threadId);
  }

  markNeedYou(taskId: number, threadId: string, reason: string) {
    this.db.prepare("UPDATE task_recipients SET status = 'can_ban', error = ? WHERE task_id = ? AND thread_id = ?").run(reason.slice(0, 300), taskId, threadId);
  }

  /** Người đã trả lời mà hội thoại im từ `quietBefore`, chưa tóm tắt (hoặc có tin mới sau lần tóm tắt trước). */
  toSummarize(quietBefore: number, limit = 3): (Recipient & { task: Task; lastAt: number })[] {
    const rows = this.db
      .prepare(
        `SELECT r.*, c.last_message_at AS last_at FROM task_recipients r
         JOIN tasks t ON t.id = r.task_id
         JOIN conversations c ON c.account_id = r.account_id AND c.thread_id = r.thread_id
         WHERE r.replied_at > 0 AND r.status IN ('da_tra_loi', 'can_ban', 'xong') AND t.status IN ('dang_chay', 'tam_dung', 'xong')
           AND c.last_message_at <= ? AND c.last_message_at > r.summarized_at
         ORDER BY r.replied_at LIMIT ?`,
      )
      .all(quietBefore, limit) as Record<string, unknown>[];
    return rows.map((r) => {
      const rec = toRecipient(r);
      return { ...rec, task: this.get(rec.taskId)!, lastAt: Number(r.last_at) };
    });
  }

  setOutcome(taskId: number, threadId: string, outcome: string, flag: RecipientFlag, at: number) {
    this.db.prepare("UPDATE task_recipients SET outcome = ?, flag = ?, summarized_at = ? WHERE task_id = ? AND thread_id = ?").run(outcome.slice(0, 1000), flag, at, taskId, threadId);
  }

  /** Nhiệm vụ đang chạy đã gửi hết và hết số ngày chờ phản hồi (tính từ tin gửi cuối). */
  readyToFinish(now: number): Task[] {
    return (
      this.db
        .prepare(
          `SELECT t.* FROM tasks t WHERE t.status = 'dang_chay'
             AND NOT EXISTS (SELECT 1 FROM task_recipients r WHERE r.task_id = t.id AND r.status = 'cho_gui')
             AND COALESCE((SELECT MAX(sent_at) FROM task_recipients r WHERE r.task_id = t.id), t.approved_at) + t.reply_days * 86400000 <= ?`,
        )
        .all(now) as Record<string, unknown>[]
    ).map(toTask);
  }
}
