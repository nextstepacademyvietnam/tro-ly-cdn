import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, ListChecks, LoaderCircle, Pause, Play, Rocket, Square, Trash2 } from "lucide-react";
import { api } from "../api";
import { timeAndDay } from "../ui";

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
            <button type="button" className="primary" disabled={busy} onClick={() => void act("approve")}>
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

/** Trang Nhiệm vụ: danh sách có thanh tiến độ, bấm vào xem chi tiết người nhận và phản hồi. */
export function TasksPage({ openId, onOpenThread, onAsk }: { openId: number | null; onOpenThread: (accountId: number, threadId: string) => void; onAsk: () => void }) {
  const [tasks, setTasks] = useState<TaskView[] | null>(null);
  const [filter, setFilter] = useState<"chay" | "duyet" | "xong">("chay");
  const [open, setOpen] = useState<number | null>(openId);
  const [error, setError] = useState("");
  useEffect(() => setOpen(openId), [openId]);
  const load = useCallback(() => api<{ tasks: TaskView[] }>("/api/tasks").then((r) => setTasks(r.tasks)).catch((e) => setError((e as Error).message)), []);
  useEffect(() => {
    void load();
    const i = setInterval(() => void load(), 10_000);
    return () => clearInterval(i);
  }, [load]);
  if (open) return <TaskDetail id={open} onBack={() => (setOpen(null), void load())} onOpenThread={onOpenThread} />;
  if (!tasks) return <div className="muted">{error || "Đang tải…"}</div>;
  const groups = {
    chay: tasks.filter((t) => t.status === "dang_chay" || t.status === "tam_dung"),
    duyet: tasks.filter((t) => t.status === "cho_duyet"),
    xong: tasks.filter((t) => t.status === "xong" || t.status === "huy"),
  };
  const list = groups[filter];
  return (
    <div className="tasks">
      <div className="tasks-head">
        <div>
          <h2>Nhiệm vụ</h2>
          <p className="muted small">Việc bạn giao cho Trợ lý: nhắn hỏi thăm, hỏi cảm nhận, giới thiệu sản phẩm cho một nhóm khách. Giao việc mới ở trang Trợ lý.</p>
        </div>
        <button type="button" className="primary" onClick={onAsk}>
          Giao việc mới
        </button>
      </div>
      <div className="seg" role="tablist" aria-label="Lọc nhiệm vụ">
        {(
          [
            ["chay", "Đang chạy"],
            ["duyet", "Chờ duyệt"],
            ["xong", "Đã xong"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>
            {label} ({groups[k].length})
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <div className="card muted small">
          {filter === "duyet" ? "Không có kế hoạch nào chờ duyệt." : filter === "chay" ? 'Chưa có nhiệm vụ nào đang chạy. Vào Trợ lý và nhắn, VD: "Nhắn từng người trong nhóm X hỏi cảm nhận về workshop vừa rồi".' : "Chưa có nhiệm vụ nào xong."}
        </div>
      ) : (
        <div className="task-list">
          {list.map((t) => (
            <button key={t.id} type="button" className="card task-row" onClick={() => setOpen(t.id)}>
              <div className="task-row-head">
                <strong>{t.title}</strong>
                <span className={`badge task-st-${t.status}`}>{STATUS_LABEL[t.status]}</span>
              </div>
              <div className="muted small">
                {t.accountName} · {GOAL_LABEL[t.goal]} · {t.targetText}
                {t.status === "cho_duyet" ? "" : t.startAt > Date.now() ? ` · bắt đầu ${timeAndDay(t.startAt)}` : ""}
              </div>
              {t.status !== "huy" && <TaskBar p={t.progress} />}
            </button>
          ))}
        </div>
      )}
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
  const act = async (path: string, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return;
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
              <button type="button" className="small-btn" disabled={busy} onClick={() => void act("finish", "Kết thúc nhiệm vụ? Người chưa gửi sẽ bỏ qua, trợ lý viết báo cáo ngay.")}>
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
          <div className="agent-text small">{t.report}</div>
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
