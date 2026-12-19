import { type ReactNode, useCallback, useEffect, useState } from "react";
import { ArrowLeft, Bot, CalendarClock, CalendarPlus, CheckCircle2, CircleAlert, ClockAlert, Ellipsis, ListChecks, LoaderCircle, Pause, Play, Plus, Rocket, RotateCw, Square, Trash2 } from "lucide-react";
import { api } from "../api";
import { Popover, RichText, timeAndDay } from "../ui";
import { ScheduleForm } from "../schedules/ScheduleForm";
import { ScheduleRow, dayGroup, pastDay, timeOnly } from "../schedules/ScheduleRow";
import type { Schedule } from "../schedules/types";
import { ask } from "../dialog";

export type TaskStatus = "cho_duyet" | "dang_chay" | "tam_dung" | "xong" | "huy";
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
export interface TaskView {
  id: number;
  accountId: number;
  accountName: string;
  title: string;
  goal: "hoi_tham" | "feedback" | "gioi_thieu" | "khac";
  brief: string;
  targetText: string;
  samples: string[];
  maxTurns: number;
  replyDays: number;
  startAt: number;
  status: TaskStatus;
  skipped: { reason: string; count: number }[];
  report: string;
  createdAt: number;
  approvedAt: number;
  finishedAt: number;
  /** Số người bị bỏ vì vừa nhận tin nhiệm vụ khác trong 3 ngày (chỉ khi chờ duyệt). */
  recentSkipped?: number;
  /** Người nhận vừa nhận tin nhiệm vụ khác trong 3 ngày. */
  recentNotes?: { name: string; at: number }[];
  progress: TaskProgress;
}
interface Recipient {
  threadId: string;
  threadType: "user" | "group";
  name: string;
  status: "cho_gui" | "da_gui" | "loi" | "bo_qua" | "da_tra_loi" | "can_ban" | "xong";
  text: string;
  error: string;
  sentAt: number;
  repliedAt: number;
  outcome: string;
  flag: string;
}

export const STATUS_LABEL: Record<TaskStatus, string> = { cho_duyet: "Chờ duyệt", dang_chay: "Đang chạy", tam_dung: "Tạm dừng", xong: "Xong", huy: "Đã huỷ" };
const GOAL_LABEL = { hoi_tham: "Hỏi thăm", feedback: "Hỏi cảm nhận", gioi_thieu: "Giới thiệu sản phẩm", khac: "Khác" };
const R_LABEL: Record<Recipient["status"], string> = {
  cho_gui: "Chờ gửi",
  da_gui: "Đã gửi",
  loi: "Lỗi",
  bo_qua: "Bỏ qua",
  da_tra_loi: "Đã trả lời",
  can_ban: "Cần bạn",
  xong: "Xong",
};
const FLAG_LABEL: Record<string, string> = {
  muon_mua: "Muốn mua",
  khen: "Khen",
  che: "Chê",
  khieu_nai: "Khiếu nại",
  cau_hoi: "Có câu hỏi",
  khong_quan_tam: "Không quan tâm",
  binh_thuong: "Bình thường",
};

/** "YYYY-MM-DDTHH:MM" (ô chọn giờ) ↔ ms. */
const toLocal = (ms: number) => {
  if (!ms) return "";
  const d = new Date(ms - new Date().getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};

/** Thanh tiến độ: phần đã trả lời (đậm), đã gửi (vừa), còn lại (nền); số "cần bạn" nổi riêng. */
export function TaskBar({ p }: { p: TaskProgress }) {
  const pct = (n: number) => (p.total ? Math.round((n / p.total) * 100) : 0);
  return (
    <div className="task-bar-wrap">
      <div className="task-bar" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.sent} aria-label={`Đã gửi ${p.sent}/${p.total}`}>
        <span className="tb-replied" style={{ width: `${pct(p.replied)}%` }} />
        <span className="tb-sent" style={{ width: `${pct(p.sent - p.replied)}%` }} />
        <span className="tb-failed" style={{ width: `${pct(p.failed)}%` }} />
      </div>
      <div className="task-bar-legend small">
        <span>
          Đã gửi <b>{p.sent}</b>/{p.total}
        </span>
        <span>
          Trả lời <b>{p.replied}</b>
          {p.sent ? ` (${Math.round((p.replied / p.sent) * 100)}%)` : ""}
        </span>
        {p.needYou > 0 && <span className="tb-need">Cần bạn {p.needYou}</span>}
        {p.failed > 0 && <span className="muted">Lỗi {p.failed}</span>}
        {p.skipped > 0 && <span className="muted">Bỏ qua {p.skipped}</span>}
      </div>
    </div>
  );
}

/** Thẻ nhiệm vụ trong chat Trợ lý: kế hoạch (sửa, duyệt, huỷ) hoặc tiến độ. Tự cập nhật. */
export function TaskCard({ taskId, onOpen }: { taskId: number; onOpen: (id: number) => void }) {
  const [t, setT] = useState<TaskView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [samples, setSamples] = useState<string[] | null>(null);
  const [start, setStart] = useState<string | null>(null);
  const load = useCallback(() => api<{ task: TaskView }>(`/api/tasks/${taskId}`).then((r) => setT(r.task)).catch((e) => setError((e as Error).message)), [taskId]);
  useEffect(() => {
    void load();
    const i = setInterval(() => void load(), 8000);
    return () => clearInterval(i);
  }, [load]);
  if (!t) return <div className="agent-card muted small">{error || "Đang tải kế hoạch…"}</div>;
  const editing = t.status === "cho_duyet";
  const curSamples = samples ?? t.samples;
  const dirty = samples !== null || start !== null;
  const save = async () => {
    await api(`/api/tasks/${t.id}`, { method: "PUT", body: { samples: curSamples, startAt: start === null ? undefined : start ? new Date(start).getTime() : 0 } });
    setSamples(null);
    setStart(null);
  };
  const act = async (path: string) => {
    setBusy(true);
    setError("");
    try {
      if (dirty) await save();
      await api(`/api/tasks/${t.id}/${path}`, { method: "POST" });
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="task-card">
      <div className="task-card-head">
        <ListChecks aria-hidden />
        <strong>{t.title}</strong>
        <span className={`badge task-st-${t.status}`}>{STATUS_LABEL[t.status]}</span>
      </div>
      <div className="small task-facts">
        <div>
          <span className="muted">Gửi tới:</span> {t.targetText} — <b>{t.progress.total} người</b>
          {t.skipped.length > 0 && <span className="muted"> (đã bỏ {t.skipped.map((s) => `${s.count} ${s.reason}`).join(", ")})</span>}
        </div>
        {editing && (t.recentSkipped ?? 0) > 0 && (
          <div>
            <button type="button" className="small-btn" disabled={busy} onClick={() => void act("include-recent")}>
              Gửi cả những người này
            </button>{" "}
            <span className="muted">{t.recentSkipped} người vừa nhận tin trong 3 ngày qua.</span>
          </div>
        )}
        {editing && (t.recentNotes?.length ?? 0) > 0 && (
          <div className="task-recent">
            <CircleAlert className="ic-inl" aria-hidden />{" "}
            {t.recentNotes!.length === 1 ? (
              <>Khách này vừa nhận tin {timeAndDay(t.recentNotes![0]!.at)}.</>
            ) : (
              <>
                {t.recentNotes!.length} người vừa nhận tin trong 3 ngày qua: {t.recentNotes!.slice(0, 5).map((r) => `${r.name} (${timeAndDay(r.at)})`).join(", ")}
                {t.recentNotes!.length > 5 ? "…" : "."}
              </>
            )}
          </div>
        )}
        <div>
          <span className="muted">Nick:</span> {t.accountName} · <span className="muted">Khách trả lời:</span> trợ lý trao đổi tiếp tối đa {t.maxTurns} lượt, tổng kết sau {t.replyDays} ngày
        </div>
        {t.brief && (
          <div>
            <span className="muted">Mục tiêu:</span> {t.brief}
          </div>
        )}
      </div>
      {editing ? (
        <div className="task-edit">
          {curSamples.map((s, i) => (
            <label key={i} className="task-sample">
              <span className="small muted">Tin mẫu {i + 1}</span>
              <textarea
                value={s}
                rows={3}
                onChange={(e) => setSamples(curSamples.map((x, j) => (j === i ? e.target.value : x)))}
                aria-label={`Tin mẫu ${i + 1}`}
              />
            </label>
          ))}
          <label className="task-start small">
            <span className="muted">Bắt đầu gửi</span>
            <input type="datetime-local" value={start ?? toLocal(t.startAt)} onChange={(e) => setStart(e.target.value)} />
            <span className="muted">{(start ?? toLocal(t.startAt)) ? "" : "(để trống = ngay khi duyệt)"}</span>
          </label>
          <p className="muted small">Gửi giãn cách 45–120 giây, tối đa 100 tin/ngày mỗi nick, nghỉ 21:30–07:30. {"{tên}"}, {"{xưng hô}"} được điền theo từng khách.</p>
          <div className="row">
            <button type="button" className="primary" disabled={busy || t.progress.total === 0} onClick={() => void act("approve")}>
              {busy ? <LoaderCircle className="spin" aria-hidden /> : <Rocket aria-hidden />} Duyệt và chạy
            </button>
            {dirty && (
              <button type="button" className="small-btn" disabled={busy} onClick={() => void save().then(load)}>
                Lưu sửa
              </button>
            )}
            <button type="button" className="link small danger" disabled={busy} onClick={() => void act("cancel")}>
              Huỷ kế hoạch
            </button>
          </div>
        </div>
      ) : (
        <>
          {t.status !== "huy" && <TaskBar p={t.progress} />}
          <button type="button" className="link small" onClick={() => onOpen(t.id)}>
            Xem chi tiết ở Nhiệm vụ →
          </button>
        </>
      )}
      {error && <div className="notice bad small">{error}</div>}
    </div>
  );
}

export type SendFilter = "chay" | "duyet" | "xong";

/** Một việc cần chủ shop xử lý, gom từ nhiệm vụ và lịch. */
interface NeedItem {
  key: string;
  level: "high" | "mid";
  icon: ReactNode;
  title: string;
  text: string;
  act: string;
  run: () => void;
}

/** Dòng nhiệm vụ (Nhờ trợ lý) trong danh sách Gửi tin. */
function TaskRow({ t, onOpen, onChanged }: { t: TaskView; onOpen: () => void; onChanged: () => void }) {
  const running = t.status === "dang_chay";
  const [time, day] = running ? ["Đang gửi", `${t.progress.sent}/${t.progress.total}`] : t.status === "cho_duyet" ? ["—", "Chờ duyệt"] : t.status === "tam_dung" ? ["—", "Tạm dừng"] : ["—", t.finishedAt ? timeAndDay(t.finishedAt) : STATUS_LABEL[t.status]];
  const act = (path: string) => api(`/api/tasks/${t.id}/${path}`, { method: "POST" }).then(onChanged);
  return (
    <li className="send-row-wrap">
      <div className="send-row" onClick={onOpen}>
        <span className="ico-tile" data-tone="brand">
          <Bot aria-hidden="true" />
        </span>
        <div className="send-row-main">
          <div className="send-row-title">
            <strong>{t.title}</strong>
            {t.status === "tam_dung" && <span className="status-pill paused">Tạm dừng</span>}
            {t.status === "cho_duyet" && <span className="badge" data-level="mid">Chờ duyệt</span>}
          </div>
          <div className="muted small send-row-meta">
            Nhờ trợ lý · {t.targetText} · Gửi một lần, theo dõi phản hồi
          </div>
          {t.status !== "huy" && t.status !== "cho_duyet" && <TaskBar p={t.progress} />}
        </div>
        <div className="send-when">
          <b>{time}</b>
          <span className="muted small">{day}</span>
        </div>
        <div onClick={(e) => e.stopPropagation()}>
          <Popover
            align="end"
            trigger={({ toggle }) => (
              <button type="button" className="icon-only ghost" aria-label="Thao tác" onClick={toggle}>
                <Ellipsis aria-hidden="true" />
              </button>
            )}
          >
            {(close) => (
              <>
                <button type="button" role="menuitem" className="menu-item" onClick={() => (close(), onOpen())}>
                  <ListChecks aria-hidden="true" /> Xem chi tiết
                </button>
                {running && (
                  <button type="button" role="menuitem" className="menu-item" onClick={() => (close(), void act("pause"))}>
                    <Pause aria-hidden="true" /> Tạm dừng
                  </button>
                )}
                {t.status === "tam_dung" && (
                  <button type="button" role="menuitem" className="menu-item" onClick={() => (close(), void act("resume"))}>
                    <Play aria-hidden="true" /> Chạy tiếp
                  </button>
                )}
              </>
            )}
          </Popover>
        </div>
      </div>
    </li>
  );
}

function SkeletonRows({ n }: { n: number }) {
  return (
    <div className="card send-list" aria-busy="true">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="sk-row">
          <span className="ico-tile" />
          <div>
            <span className="sk t" />
            <span className="sk s" />
          </div>
          <span className="sk" />
        </div>
      ))}
    </div>
  );
}

/**
 * Trang Gửi tin (gộp Lịch gửi và Nhiệm vụ). Việc cần bạn xử lý đứng đầu; phần còn lại xếp theo giờ gửi.
 * - Nhiệm vụ: trợ lý lập từ câu bạn nói, gửi một lần, theo dõi phản hồi, báo cáo. Chỉ chủ / quản lý (canTasks).
 * - Lịch gửi: bạn tự tạo, lặp lại được (nhắc lịch học, chào buổi sáng…). Hai loại dùng chung hàng đợi gửi an toàn.
 */
export function SendPage({
  openId,
  canTasks,
  initialFilter,
  onOpenThread,
  onAsk,
}: {
  openId: number | null;
  canTasks: boolean;
  initialFilter?: SendFilter;
  onOpenThread: (accountId: number, threadId: string) => void;
  onAsk: () => void;
}) {
  const [tasks, setTasks] = useState<TaskView[]>([]);
  const [schedules, setSchedules] = useState<Schedule[] | null>(null);
  const [filter, setFilter] = useState<SendFilter>(initialFilter ?? "chay");
  const [open, setOpen] = useState<number | null>(openId);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [error, setError] = useState("");
  const [busyNeed, setBusyNeed] = useState("");
  useEffect(() => setOpen(openId), [openId]);
  useEffect(() => {
    if (initialFilter) setFilter(initialFilter);
  }, [initialFilter]);
  const load = useCallback(() => {
    setError("");
    if (canTasks)
      api<{ tasks: TaskView[] }>("/api/tasks")
        .then((r) => setTasks(r.tasks))
        .catch((e) => setError((e as Error).message));
    api<{ schedules: Schedule[] }>("/api/schedules")
      .then((r) => setSchedules(r.schedules))
      .catch((e) => setError((e as Error).message));
  }, [canTasks]);
  useEffect(() => {
    load();
    const i = setInterval(load, 10_000);
    return () => clearInterval(i);
  }, [load]);
  if (open) return <TaskDetail id={open} onBack={() => (setOpen(null), load())} onOpenThread={onOpenThread} />;

  const head = (
    <div className="page-head">
      <div>
        <h2>Gửi tin</h2>
        <p className="muted small">
          Mọi tin gửi chủ động cho khách và nhóm: nhờ trợ lý lập kế hoạch, hoặc tự tạo lịch lặp lại. Tất cả đi qua hàng chờ an toàn: giãn cách, tối đa 100 tin riêng mỗi ngày, nghỉ 21:30–07:30.
        </p>
      </div>
      {canTasks ? (
        <Popover
          align="end"
          trigger={({ toggle }) => (
            <button type="button" className="primary" onClick={toggle}>
              <Plus aria-hidden /> Gửi tin mới
            </button>
          )}
        >
          {(close) => (
            <div className="send-new-menu">
              <button type="button" onClick={() => (close(), onAsk())}>
                <Bot aria-hidden />
                <span>
                  <b>Nhờ trợ lý</b>
                  <span className="muted small">Nói việc cần gửi, trợ lý chọn người nhận, viết tin, theo dõi phản hồi. Bạn duyệt rồi chạy.</span>
                </span>
              </button>
              <button type="button" onClick={() => (close(), setCreating(true))}>
                <CalendarPlus aria-hidden />
                <span>
                  <b>Tự tạo lịch</b>
                  <span className="muted small">Tự viết tin, chọn nơi nhận, giờ gửi; lặp hằng ngày / tuần / tháng được.</span>
                </span>
              </button>
            </div>
          )}
        </Popover>
      ) : (
        <button type="button" className="primary" onClick={() => setCreating(true)}>
          <Plus aria-hidden /> Gửi tin mới
        </button>
      )}
    </div>
  );
  const forms = (
    <>
      {creating && <ScheduleForm onClose={() => setCreating(false)} onSaved={() => (setCreating(false), load())} />}
      {editing && <ScheduleForm initial={editing} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), load())} />}
    </>
  );

  if (!schedules) {
    if (error)
      return (
        <div className="page-stack">
          {head}
          <div className="notice bad err-row" role="alert">
            <CircleAlert size={16} aria-hidden="true" />
            <span className="grow">Không tải được danh sách tin gửi. App trên máy có thể đang khởi động lại.</span>
            <button type="button" className="small-btn" onClick={load}>
              <RotateCw size={14} aria-hidden="true" /> Thử lại
            </button>
          </div>
        </div>
      );
    return (
      <div className="page-stack">
        {head}
        <SkeletonRows n={2} />
        <SkeletonRows n={4} />
      </div>
    );
  }

  const live = (sc: Schedule) => sc.status === "active" || sc.status === "paused";
  const retryRun = async (key: string, runId: number) => {
    setBusyNeed(key);
    try {
      await api(`/api/schedule-runs/${runId}/retry`, { method: "POST" });
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyNeed("");
    }
  };
  const sendNow = async (key: string, sc: Schedule) => {
    if (!(await ask({ title: `Gửi ngay “${sc.title || "lịch này"}”?`, message: "Lịch hẹn vẫn giữ nguyên.", confirm: "Gửi ngay" }))) return;
    setBusyNeed(key);
    try {
      await api(`/api/schedules/${sc.id}/send-now`, { method: "POST" });
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyNeed("");
    }
  };

  // Cần bạn xử lý: lượt lỗi, lượt lỡ giờ, khách trả lời cần bạn, kế hoạch chờ duyệt.
  const needs: NeedItem[] = [];
  const needSchedule = new Set<number>();
  for (const sc of schedules.filter(live)) {
    const r = sc.lastRuns[0];
    if (r?.status === "failed") {
      needSchedule.add(sc.id);
      needs.push({ key: `f${sc.id}`, level: "high", icon: <CircleAlert aria-hidden="true" />, title: sc.title || sc.text.slice(0, 80), text: `Lượt ${timeOnly(r.doneAt)} ${pastDay(r.doneAt)} lỗi${r.error ? `: ${r.error}` : ""}`, act: "Gửi lại", run: () => void retryRun(`f${sc.id}`, r.id) });
    } else if (r?.status === "missed") {
      needSchedule.add(sc.id);
      needs.push({ key: `m${sc.id}`, level: "mid", icon: <ClockAlert aria-hidden="true" />, title: sc.title || sc.text.slice(0, 80), text: `Lỡ giờ ${timeOnly(r.plannedAt || r.doneAt)} ${pastDay(r.plannedAt || r.doneAt)}${r.error ? ` (${r.error})` : ""}`, act: "Gửi ngay", run: () => void sendNow(`m${sc.id}`, sc) });
    }
  }
  const needTask = new Set<number>();
  for (const t of tasks) {
    if (t.status === "cho_duyet") {
      needTask.add(t.id);
      needs.push({ key: `d${t.id}`, level: "mid", icon: <Bot aria-hidden="true" />, title: t.title, text: "Trợ lý đã lập kế hoạch, chờ bạn duyệt tin mẫu", act: "Xem và duyệt", run: () => setOpen(t.id) });
    } else if (t.status === "dang_chay" && t.progress.needYou > 0) {
      needTask.add(t.id);
      needs.push({ key: `n${t.id}`, level: "high", icon: <CircleAlert aria-hidden="true" />, title: t.title, text: `${t.progress.needYou} khách trả lời cần bạn trả lời tiếp`, act: "Mở hội thoại", run: () => setOpen(t.id) });
    }
  }
  needs.sort((a, b) => (a.level === b.level ? 0 : a.level === "high" ? -1 : 1));

  const groups: Record<SendFilter, { tasks: TaskView[]; schedules: Schedule[] }> = {
    chay: { tasks: tasks.filter((t) => t.status === "dang_chay" || t.status === "tam_dung"), schedules: schedules.filter(live) },
    duyet: { tasks: tasks.filter((t) => t.status === "cho_duyet"), schedules: [] },
    xong: { tasks: tasks.filter((t) => t.status === "xong" || t.status === "huy"), schedules: schedules.filter((x) => !live(x)) },
  };
  const tabs: [SendFilter, string][] = [["chay", "Đang chạy"], ...(canTasks ? ([["duyet", "Chờ duyệt"]] as [SendFilter, string][]) : []), ["xong", "Đã xong"]];
  const g = groups[filter];
  const nothing = !tasks.length && !schedules.length;
  const scheduleRow = (sc: Schedule) => <ScheduleRow key={`s${sc.id}`} s={sc} onChanged={load} onEdit={setEditing} />;
  const taskRow = (t: TaskView) => <TaskRow key={`t${t.id}`} t={t} onOpen={() => setOpen(t.id)} onChanged={load} />;

  let list: ReactNode;
  if (filter === "chay") {
    // Việc đã nằm ở ô Cần bạn thì không lặp lại trong danh sách.
    const ts = g.tasks.filter((t) => !needTask.has(t.id));
    const ss = g.schedules.filter((x) => !needSchedule.has(x.id));
    const at = (x: Schedule) => (x.members && x.members.pending > 0 ? Date.now() : (x.nextRunAt ?? Number.MAX_SAFE_INTEGER));
    const by = (k: "nay" | "mai" | "sau") => ss.filter((x) => dayGroup(at(x)) === k).sort((a, b) => at(a) - at(b));
    const sections: [string, ReactNode[]][] = [
      ["Hôm nay", [...ts.filter((t) => t.status === "dang_chay").map(taskRow), ...by("nay").map(scheduleRow)]],
      ["Ngày mai", by("mai").map(scheduleRow)],
      ["Sau đó", [...by("sau").map(scheduleRow), ...ts.filter((t) => t.status !== "dang_chay").map(taskRow)]],
    ];
    const shown = sections.filter(([, rows]) => rows.length);
    list = shown.length ? (
      <section className="card send-list">
        {shown.map(([label, rows]) => (
          <div key={label}>
            <div className="send-day">{label}</div>
            <ul className="send-rows">{rows}</ul>
          </div>
        ))}
      </section>
    ) : (
      <div className="card muted small">{needs.length ? "Những việc còn lại đều nằm ở ô Cần bạn xử lý." : "Chưa có gì đang gửi."}</div>
    );
  } else {
    const rows = [...g.tasks.map(taskRow), ...g.schedules.map(scheduleRow)];
    list = rows.length ? (
      <section className="card send-list">
        <ul className="send-rows">{rows}</ul>
      </section>
    ) : (
      <div className="card muted small">{filter === "duyet" ? "Không có kế hoạch nào chờ duyệt." : "Chưa có gì đã xong."}</div>
    );
  }

  return (
    <div className="page-stack">
      {head}
      {error && <div className="notice bad small">{error}</div>}
      {nothing ? (
        <div className="card empty-block">
          <span className="ico-tile lg">
            <CalendarClock aria-hidden="true" />
          </span>
          <h3>Chưa có tin nào đang gửi</h3>
          <p className="muted">Nhờ trợ lý nhắn từng người trong một nhóm và theo dõi ai trả lời, hoặc tự tạo lịch nhắc lặp lại hằng tuần.</p>
          <div className="row">
            {canTasks && (
              <button type="button" className="primary" onClick={onAsk}>
                <Bot aria-hidden="true" /> Nhờ trợ lý
              </button>
            )}
            <button type="button" className={canTasks ? "" : "primary"} onClick={() => setCreating(true)}>
              <CalendarPlus aria-hidden="true" /> Tự tạo lịch
            </button>
          </div>
        </div>
      ) : (
        <>
          {needs.length > 0 && (
            <section className="card need-card">
              <div className="need-head">
                <strong>Cần bạn xử lý</strong>
                <span className="badge" data-level="high">
                  {needs.length}
                </span>
              </div>
              {needs.map((n) => (
                <div key={n.key} className="need-row">
                  <span className="ico-tile" data-tone={n.level}>
                    {n.icon}
                  </span>
                  <div className="need-text">
                    <strong>{n.title}</strong>
                    <span className="muted small">{n.text}</span>
                  </div>
                  <button type="button" className="small-btn" disabled={busyNeed === n.key} onClick={n.run}>
                    {busyNeed === n.key ? "Đang làm…" : n.act}
                  </button>
                </div>
              ))}
            </section>
          )}
          <div className="seg" role="tablist" aria-label="Lọc">
            {tabs.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>
                {label} ({groups[k].tasks.length + groups[k].schedules.length})
              </button>
            ))}
          </div>
          {list}
        </>
      )}
      {forms}
    </div>
  );
}

function TaskDetail({ id, onBack, onOpenThread }: { id: number; onBack: () => void; onOpenThread: (accountId: number, threadId: string) => void }) {
  const [data, setData] = useState<{ task: TaskView; recipients: Recipient[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState<"all" | "replied" | "need">("all");
  const load = useCallback(() => api<{ task: TaskView; recipients: Recipient[] }>(`/api/tasks/${id}`).then(setData).catch((e) => setError((e as Error).message)), [id]);
  useEffect(() => {
    void load();
    const i = setInterval(() => void load(), 8000);
    return () => clearInterval(i);
  }, [load]);
  if (!data) return <div className="muted">{error || "Đang tải…"}</div>;
  const t = data.task;
  const act = async (path: string, question?: Parameters<typeof ask>[0]) => {
    if (question && !(await ask(question))) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/tasks/${t.id}/${path}`, { method: "POST" });
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const rows = data.recipients.filter((r) => (show === "replied" ? r.repliedAt > 0 : show === "need" ? r.status === "can_ban" : true));
  return (
    <div className="tasks">
      <button type="button" className="link small task-back" onClick={onBack}>
        <ArrowLeft aria-hidden /> Tất cả nhiệm vụ
      </button>
      {t.status === "cho_duyet" ? (
        <TaskCard taskId={t.id} onOpen={() => undefined} />
      ) : (
        <div className="card stack-sm">
          <div className="task-row-head">
            <h2>{t.title}</h2>
            <span className={`badge task-st-${t.status}`}>{STATUS_LABEL[t.status]}</span>
          </div>
          <div className="muted small">
            {t.accountName} · {GOAL_LABEL[t.goal]} · {t.targetText} · duyệt {t.approvedAt ? timeAndDay(t.approvedAt) : "—"}
            {t.finishedAt ? ` · xong ${timeAndDay(t.finishedAt)}` : ""}
          </div>
          {t.status !== "huy" && <TaskBar p={t.progress} />}
          {t.brief && <p className="small">Mục tiêu: {t.brief}</p>}
          <details className="small">
            <summary>Tin mẫu ({t.samples.length})</summary>
            <ol className="task-samples">
              {t.samples.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </details>
          <div className="row">
            {t.status === "dang_chay" && (
              <button type="button" className="small-btn" disabled={busy} onClick={() => void act("pause")}>
                <Pause aria-hidden /> Tạm dừng
              </button>
            )}
            {t.status === "tam_dung" && (
              <button type="button" className="small-btn" disabled={busy} onClick={() => void act("resume")}>
                <Play aria-hidden /> Chạy tiếp
              </button>
            )}
            {(t.status === "dang_chay" || t.status === "tam_dung") && (
              <button type="button" className="small-btn" disabled={busy} onClick={() => void act("finish", { title: "Kết thúc nhiệm vụ?", message: "Người chưa gửi sẽ bỏ qua, trợ lý viết báo cáo ngay.", confirm: "Kết thúc nhiệm vụ" })}>
                <Square aria-hidden /> Kết thúc và báo cáo
              </button>
            )}
          </div>
          {error && <div className="notice bad small">{error}</div>}
        </div>
      )}
      {t.report && (
        <div className="card">
          <strong>
            <CheckCircle2 aria-hidden className="inline-ico" /> Báo cáo
          </strong>
          <div className="agent-text small"><RichText text={t.report} /></div>
        </div>
      )}
      {t.status !== "cho_duyet" && (
        <div className="card">
          <div className="row between">
            <strong>Người nhận ({data.recipients.length})</strong>
            <div className="seg small" role="tablist" aria-label="Lọc người nhận">
              {(
                [
                  ["all", "Tất cả"],
                  ["replied", `Đã trả lời (${t.progress.replied})`],
                  ["need", `Cần bạn (${t.progress.needYou})`],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={show === k} onClick={() => setShow(k)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="table-wrap">
            <table className="task-table">
              <thead>
                <tr>
                  <th>Khách</th>
                  <th>Trạng thái</th>
                  <th>Phản hồi</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.threadId}>
                    <td>
                      <button type="button" className="link" onClick={() => onOpenThread(t.accountId, r.threadId)}>
                        {r.name || (r.threadType === "group" ? "Nhóm" : "Khách")}
                      </button>
                      {r.sentAt > 0 && <div className="muted small">gửi {timeAndDay(r.sentAt)}</div>}
                    </td>
                    <td>
                      <span className={`badge rs-${r.status}`}>{R_LABEL[r.status]}</span>
                      {r.flag && r.flag !== "binh_thuong" && <span className={`badge flag-${r.flag}`}>{FLAG_LABEL[r.flag] ?? r.flag}</span>}
                    </td>
                    <td className="small">{r.outcome || (r.status === "can_ban" || r.status === "loi" || r.status === "bo_qua" ? r.error : r.repliedAt ? "Đã trả lời, đang tóm tắt…" : "")}</td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={3} className="muted small">
                      Chưa có ai.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {t.status === "huy" && (
        <p className="muted small">
          <Trash2 aria-hidden className="inline-ico" /> Kế hoạch đã huỷ, không gửi tin nào.
        </p>
      )}
    </div>
  );
}
