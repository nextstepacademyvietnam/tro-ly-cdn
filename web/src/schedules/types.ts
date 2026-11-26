export type RecurrenceType = "once" | "daily" | "weekly" | "monthly";
export type ScheduleStatus = "active" | "paused" | "cancelled" | "done";
export type RunStatus = "sent" | "failed" | "missed" | "drafted";
export type AiMode = "off" | "draft" | "auto";
export type Urgency = 0 | 1 | 2;
export const URGENCY_LABEL: Record<Urgency, string> = { 0: "Thường", 1: "Quan trọng", 2: "Khẩn cấp" };

export interface Recurrence {
  type: RecurrenceType;
  date: string;
  time: string;
  weekdays?: number[];
  monthDay?: number;
  endDate?: string;
}

export interface Target {
  threadId: string;
  /** "members" = nhắn riêng từng thành viên của nhóm threadId (danh sách lấy lúc đến giờ). */
  threadType: "user" | "group" | "members";
  name: string;
}

export interface MemberProgress {
  total: number;
  pending: number;
  sent: number;
  failed: number;
  skipped: number;
  cancelled: number;
  lastDoneAt: number;
}

export interface ScheduleRun {
  id: number;
  scheduleId: number;
  threadId: string;
  plannedAt: number;
  status: RunStatus;
  error: string;
  doneAt: number;
  manual: boolean;
  text?: string;
}

export interface Schedule {
  id: number;
  title: string;
  text: string;
  imageIds: number[];
  images: { id: number; url: string }[];
  targets: Target[];
  recurrence: Recurrence;
  /** Tag tất cả (@All) khi gửi vào nhóm. */
  mentionAll: boolean;
  /** 0 thường, 1 quan trọng, 2 khẩn cấp. */
  urgency: Urgency;
  /** off = gửi nội dung soạn sẵn; draft = AI viết mới mỗi lượt, chờ duyệt; auto = AI viết và tự gửi. */
  aiMode: AiMode;
  aiBrief: string;
  aiProfileId: number | null;
  status: ScheduleStatus;
  nextRunAt: number | null;
  summary: string;
  quietHours: boolean;
  stats: { sent: number; failed: number; missed: number; drafted: number };
  lastRuns: ScheduleRun[];
  /** Lịch nhắn riêng thành viên nhóm: tiến độ lượt gần nhất. */
  members?: MemberProgress | null;
  updatedAt: number;
}

export const STATUS_LABEL: Record<ScheduleStatus, string> = {
  active: "Chờ gửi",
  paused: "Tạm dừng",
  cancelled: "Đã huỷ",
  done: "Hoàn tất",
};

export const RUN_LABEL: Record<RunStatus, string> = {
  sent: "Đã gửi",
  failed: "Lỗi",
  missed: "Lỡ giờ",
  drafted: "Chờ duyệt",
};

export const fmtDateTime = (ms: number) =>
  new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(ms);

/** Hôm nay theo giờ Việt Nam, YYYY-MM-DD. */
export const vnToday = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
