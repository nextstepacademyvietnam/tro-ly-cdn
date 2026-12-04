import type { Schedule, ScheduleStore, ScheduleTarget, Urgency } from "./store.js";

/** Cách gửi của lịch: tag tất cả (chỉ nhóm), mức độ tin. */
export interface SendOptions {
  mentionAll: boolean;
  urgency: Urgency;
}

/** Nơi thực sự gửi tin (Zalo). Tách ra để test được bộ chạy lịch. */
export interface ScheduleSender {
  isConnected(accountId: number): boolean;
  send(accountId: number, target: ScheduleTarget, text: string, imagePaths: string[], opts?: SendOptions): Promise<void>;
  /** Thành viên hiện tại của nhóm để nhắn riêng (đã bỏ chính nick và người xin không nhận tin). */
  groupMembers?(accountId: number, groupId: string): Promise<{ id: string; name: string }[]>;
}

/**
 * Nhắn riêng từng thành viên nhóm: gửi qua hàng chờ, mỗi tin cách nhau 45–120 giây (ngẫu nhiên), tối đa
 * 100 người mỗi ngày mỗi nick, không gửi 21:30–07:30. Nhắn hàng loạt cho người chưa kết bạn rất dễ bị Zalo khoá nick.
 */
export const MEMBER_GAP_MIN_MS = 45_000;
export const MEMBER_GAP_MAX_MS = 120_000;
export const MEMBER_DAILY_CAP = 100;
const VN_OFFSET = 7 * 3_600_000;
/** 21:30–07:30 giờ Việt Nam: không nhắn riêng hàng loạt (giống giờ yên lặng của lời chào). */
export function memberQuiet(now: number): boolean {
  const d = new Date(now + VN_OFFSET);
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return m >= 21 * 60 + 30 || m < 7 * 60 + 30;
}
/** Nửa đêm hôm nay theo giờ Việt Nam (mốc đếm trần mỗi ngày). */
export function vnDayStart(now: number): number {
  const d = new Date(now + VN_OFFSET);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - VN_OFFSET;
}

/** AI soạn tin cho lịch "AI soạn" và đưa nháp vào hàng chờ duyệt. Gắn sau khi app có mô hình AI. */
export interface ScheduleComposer {
  /** Viết một tin mới theo chủ đề của lịch; `previous` = các tin đã viết gần đây (tránh lặp). */
  compose(s: Schedule, previous: string[]): Promise<string>;
  /** Đưa tin vào hàng chờ duyệt của hội thoại (thay nháp lịch này còn treo trước đó). */
  draft(s: Schedule, target: ScheduleTarget, text: string): Promise<void>;
}

/**
 * Tin của Nhiệm vụ (src/tasks): đi chung hàng chờ nhắn riêng — cùng giãn cách, cùng trần ngày (tính gộp), cùng giờ
 * yên lặng. Tách interface để bộ chạy lịch không phụ thuộc module nhiệm vụ.
 */
export interface TaskSendQueue {
  queueAccounts(now: number): number[];
  sentSince(accountId: number, since: number): number;
  next(accountId: number, now: number): { taskId: number; threadId: string; threadType: "user" | "group"; name: string; text: string } | null;
  finishSend(item: { taskId: number; threadId: string; text: string }, error: string | null, now: number): void;
}

export const GRACE_MS = 30 * 60_000;
export const TICK_MS = 15_000;

/**
 * Mỗi 15 giây tìm lịch đến hạn và gửi.
 * - Zalo chưa kết nối: chờ; trễ quá 30 phút thì ghi "Lỡ giờ" cho từng hội thoại.
 * - Lịch lặp luôn sang lượt kế tiếp sau khi xử lý.
 */
export class ScheduleRunner {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private composer: ScheduleComposer | null = null;
  /** Mốc sớm nhất được gửi tin nhắn riêng kế tiếp, theo tài khoản (giãn cách ngẫu nhiên). */
  private readonly memberNextAt = new Map<number, number>();
  /** Thay được trong test. */
  random: () => number = Math.random;
  /** Hàng chờ tin nhiệm vụ (gắn sau khi tạo). */
  tasks: TaskSendQueue | null = null;

  constructor(
    private readonly store: ScheduleStore,
    private readonly sender: ScheduleSender,
    private readonly log: (msg: string, extra?: object) => void = () => {},
  ) {}

  setComposer(c: ScheduleComposer | null): void {
    this.composer = c;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const s of this.store.due(now)) {
        const planned = s.nextRunAt!;
        const late = now - planned;
        if (late > GRACE_MS) {
          for (const t of s.targets) {
            this.store.addRun({ scheduleId: s.id, threadId: t.threadId, plannedAt: planned, status: "missed", error: "Lúc đến giờ, Zalo chưa kết nối hoặc app đang tắt", doneAt: now, manual: false });
          }
          this.store.advance(s.id, planned, now);
          this.log("Lịch lỡ giờ", { id: s.id });
          continue;
        }
        if (!this.sender.isConnected(s.accountId)) continue; // còn trong 30 phút gửi bù: chờ kết nối
        // Sang lượt kế tiếp trước khi gửi, để lỗi giữa chừng không làm gửi lặp.
        this.store.advance(s.id, planned, now);
        await this.sendToAll(s, planned, false);
      }
      await this.memberTick(now);
    } finally {
      this.running = false;
    }
  }

  /** Gửi tối đa một tin nhắn riêng thành viên cho mỗi tài khoản, đúng giãn cách, trần ngày, giờ yên lặng. */
  async memberTick(now = Date.now()): Promise<void> {
    if (memberQuiet(now)) return;
    const accounts = new Set([...this.store.memberAccounts(), ...(this.tasks?.queueAccounts(now) ?? [])]);
    for (const accountId of accounts) {
      if (now < (this.memberNextAt.get(accountId) ?? 0)) continue;
      if (!this.sender.isConnected(accountId)) continue;
      const day = vnDayStart(now);
      if (this.store.memberSentSince(accountId, day) + (this.tasks?.sentSince(accountId, day) ?? 0) >= MEMBER_DAILY_CAP) continue;
      const m = this.store.nextMemberSend(accountId);
      if (!m) {
        if (await this.taskSend(accountId, now)) this.memberNextAt.set(accountId, now + MEMBER_GAP_MIN_MS + Math.floor(this.random() * (MEMBER_GAP_MAX_MS - MEMBER_GAP_MIN_MS)));
        continue;
      }
      const s = this.store.get(m.scheduleId);
      if (!s || s.status === "cancelled") {
        this.store.finishMemberSend(m.id, "cancelled", "Lịch đã huỷ", now);
        continue;
      }
      const images = m.imageIds.flatMap((id) => {
        const media = this.store.media(id);
        return media ? [this.store.mediaPath(media)] : [];
      });
      try {
        await this.sender.send(accountId, { threadId: m.userId, threadType: "user", name: m.name }, m.text, images, { mentionAll: false, urgency: s.urgency });
        this.store.finishMemberSend(m.id, "sent", "", now);
      } catch (err) {
        this.store.finishMemberSend(m.id, "failed", (err as Error).message, now);
        this.log("Nhắn riêng thành viên lỗi", { id: s.id, error: (err as Error).message });
      }
      this.memberNextAt.set(accountId, now + MEMBER_GAP_MIN_MS + Math.floor(this.random() * (MEMBER_GAP_MAX_MS - MEMBER_GAP_MIN_MS)));
    }
  }

  /** Gửi một tin nhiệm vụ của nick (nếu có). Trả true nếu đã thử gửi. */
  private async taskSend(accountId: number, now: number): Promise<boolean> {
    const item = this.tasks?.next(accountId, now);
    if (!item) return false;
    try {
      await this.sender.send(accountId, { threadId: item.threadId, threadType: item.threadType, name: item.name }, item.text, [], { mentionAll: false, urgency: 0 });
      this.tasks!.finishSend(item, null, now);
    } catch (err) {
      this.tasks!.finishSend(item, (err as Error).message, now);
      this.log("Gửi tin nhiệm vụ lỗi", { task: item.taskId, error: (err as Error).message });
    }
    return true;
  }

  /** Đích "từng thành viên của nhóm": lấy danh sách hiện tại, xếp hàng mỗi người một tin; ghi một lượt tóm tắt. */
  private async enqueueMembers(s: Schedule, t: ScheduleTarget, planned: number, manual: boolean, text: string, imageIds: number[]) {
    try {
      if (!this.sender.groupMembers) throw new Error("Chưa đọc được thành viên nhóm");
      const members = await this.sender.groupMembers(s.accountId, t.threadId);
      if (!members.length) throw new Error("Nhóm không có thành viên nào để nhắn (hoặc nick không còn trong nhóm)");
      const n = this.store.enqueueMembers(s, planned, t.threadId, members, text, imageIds);
      this.store.addRun({
        scheduleId: s.id, threadId: t.threadId, plannedAt: planned, status: "sent", doneAt: Date.now(), manual, text: s.aiMode === "off" ? "" : text,
        error: `Đã xếp hàng nhắn riêng ${n} thành viên (gửi giãn cách, tối đa ${MEMBER_DAILY_CAP} người/ngày)`,
      });
    } catch (err) {
      this.store.addRun({ scheduleId: s.id, threadId: t.threadId, plannedAt: planned, status: "failed", error: (err as Error).message, doneAt: Date.now(), manual });
      this.log("Nhắn riêng thành viên: không xếp được hàng", { id: s.id, error: (err as Error).message });
    }
  }

  /** Gửi ngay mọi hội thoại của lịch (nút "Gửi ngay"), không đổi lịch. */
  async sendNow(scheduleId: number): Promise<void> {
    const s = this.store.get(scheduleId);
    if (!s) throw new Error("Không có lịch này");
    if (!this.sender.isConnected(s.accountId)) throw new Error("Zalo chưa kết nối");
    await this.sendToAll(s, Date.now(), true);
  }

  /** Gửi lại một lượt bị lỗi hoặc lỡ giờ. */
  async retry(runId: number): Promise<void> {
    const run = this.store.run(runId);
    if (!run) throw new Error("Không có lượt gửi này");
    const s = this.store.get(run.scheduleId);
    if (!s) throw new Error("Lịch đã bị xoá");
    const target = s.targets.find((t) => t.threadId === run.threadId) ?? { threadId: run.threadId, threadType: "user" as const, name: "" };
    if (!this.sender.isConnected(s.accountId)) throw new Error("Zalo chưa kết nối");
    if (target.threadType === "members") {
      await this.enqueueMembers(s, target, run.plannedAt, true, s.aiMode === "off" ? s.text : run.text || (await this.compose(s)), s.aiMode === "off" ? s.imageIds : []);
      this.store.updateRun(runId, "sent", "Đã xếp hàng lại (người đã nhận ở lượt này không bị nhắn lại)");
      return;
    }
    try {
      // Lịch AI soạn: gửi lại đúng tin đã viết ở lượt đó; lượt chưa viết được thì viết mới.
      const text = s.aiMode === "off" ? s.text : run.text || (await this.compose(s));
      await this.sender.send(s.accountId, target, text, s.aiMode === "off" ? this.imagePaths(s) : [], { mentionAll: s.mentionAll, urgency: s.urgency });
      this.store.updateRun(runId, "sent", "");
    } catch (err) {
      this.store.updateRun(runId, "failed", (err as Error).message);
      throw err;
    }
  }

  private imagePaths(s: Schedule): string[] {
    return s.imageIds.flatMap((id) => {
      const m = this.store.media(id);
      return m ? [this.store.mediaPath(m)] : [];
    });
  }

  private async compose(s: Schedule): Promise<string> {
    if (!this.composer) throw new Error("Chưa có mô hình AI để soạn tin (Cài đặt → Mô hình AI)");
    const text = (await this.composer.compose(s, this.store.recentTexts(s.id))).trim();
    if (!text) throw new Error("AI không viết ra nội dung");
    return text;
  }

  private async sendToAll(s: Schedule, planned: number, manual: boolean) {
    if (s.aiMode !== "off") return this.composeForAll(s, planned, manual);
    const images = this.imagePaths(s);
    for (const t of s.targets) {
      if (t.threadType === "members") {
        await this.enqueueMembers(s, t, planned, manual, s.text, s.imageIds);
        continue;
      }
      try {
        await this.sender.send(s.accountId, t, s.text, images, { mentionAll: s.mentionAll, urgency: s.urgency });
        this.store.addRun({ scheduleId: s.id, threadId: t.threadId, plannedAt: planned, status: "sent", error: "", doneAt: Date.now(), manual });
      } catch (err) {
        this.store.addRun({ scheduleId: s.id, threadId: t.threadId, plannedAt: planned, status: "failed", error: (err as Error).message, doneAt: Date.now(), manual });
        this.log("Gửi lịch lỗi", { id: s.id, error: (err as Error).message });
      }
    }
  }

  /** Lịch AI soạn: viết MỘT tin cho lượt này (biến {tên}, {xưng hô} vẫn điền riêng từng nơi lúc gửi), rồi chờ duyệt hoặc tự gửi. */
  private async composeForAll(s: Schedule, planned: number, manual: boolean) {
    let text: string;
    try {
      text = await this.compose(s);
    } catch (err) {
      const error = `AI không soạn được: ${(err as Error).message}`;
      for (const t of s.targets) this.store.addRun({ scheduleId: s.id, threadId: t.threadId, plannedAt: planned, status: "failed", error, doneAt: Date.now(), manual });
      this.log("Lịch AI soạn lỗi", { id: s.id, error });
      return;
    }
    for (const t of s.targets) {
      if (t.threadType === "members") {
        await this.enqueueMembers(s, t, planned, manual, text, []);
        continue;
      }
      try {
        if (s.aiMode === "draft") {
          await this.composer!.draft(s, t, text);
          this.store.addRun({ scheduleId: s.id, threadId: t.threadId, plannedAt: planned, status: "drafted", error: "", doneAt: Date.now(), manual, text });
        } else {
          await this.sender.send(s.accountId, t, text, [], { mentionAll: s.mentionAll, urgency: s.urgency });
          this.store.addRun({ scheduleId: s.id, threadId: t.threadId, plannedAt: planned, status: "sent", error: "", doneAt: Date.now(), manual, text });
        }
      } catch (err) {
        this.store.addRun({ scheduleId: s.id, threadId: t.threadId, plannedAt: planned, status: "failed", error: (err as Error).message, doneAt: Date.now(), manual, text });
        this.log("Gửi lịch lỗi", { id: s.id, error: (err as Error).message });
      }
    }
  }
}
