import { Ban, Copy, Ellipsis, History, Pause, Pencil, Play, Repeat, Send, Trash2, UserRoundX, Users } from "lucide-react";
import { type ReactNode, useState } from "react";
import { api } from "../api";
import { ask } from "../dialog";
import { Popover } from "../ui";
import { RUN_LABEL, type Schedule, type ScheduleRun, fmtDateTime } from "./types";

interface MemberSendRow {
  id: number;
  userId: string;
  name: string;
  status: "pending" | "sent" | "failed" | "skipped" | "cancelled";
  error: string;
  doneAt: number;
}
const MEMBER_LABEL: Record<MemberSendRow["status"], string> = { pending: "Chờ gửi", sent: "Đã gửi", failed: "Lỗi", skipped: "Bỏ qua", cancelled: "Đã dừng" };
const MEMBER_TAG: Record<MemberSendRow["status"], string> = { pending: "mention", sent: "sent", failed: "failed", skipped: "missed", cancelled: "missed" };
const LAST_TAG: Record<string, string> = { failed: "Lượt trước: lỗi", missed: "Lượt trước: lỡ giờ" };

const VN = "Asia/Ho_Chi_Minh";
const hm = new Intl.DateTimeFormat("vi-VN", { timeZone: VN, hour: "2-digit", minute: "2-digit" });
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: VN });
const wd = new Intl.DateTimeFormat("vi-VN", { timeZone: VN, weekday: "long" });
const dm = { format: (ms: number) => dayKey.format(ms).slice(5).split("-").reverse().join("/") };
const DAY = 86_400_000;

/** "nay" / "mai" / "sau" theo ngày Việt Nam, để xếp nhóm Hôm nay / Ngày mai / Sau đó. */
export function dayGroup(ms: number): "nay" | "mai" | "sau" {
  const k = dayKey.format(ms);
  if (k <= dayKey.format(Date.now())) return "nay";
  if (k === dayKey.format(Date.now() + DAY)) return "mai";
  return "sau";
}
/** Giờ (đậm) và ngày (nhỏ) ở cột phải của dòng. */
export function whenParts(ms: number): [string, string] {
  const g = dayGroup(ms);
  const day = g === "nay" ? "Hôm nay" : g === "mai" ? "Ngày mai" : ms - Date.now() < 6 * DAY ? cap(wd.format(ms)) : dm.format(ms);
  return [hm.format(ms), day];
}
/** Ngày của một lượt đã qua: "hôm nay", "hôm qua" hoặc "dd/mm". */
export function pastDay(ms: number): string {
  const k = dayKey.format(ms);
  if (k === dayKey.format(Date.now())) return "hôm nay";
  if (k === dayKey.format(Date.now() - DAY)) return "hôm qua";
  return dm.format(ms);
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const timeOnly = (ms: number) => hm.format(ms);

/** Nơi nhận ngắn gọn cho dòng meta. */
export function targetText(s: Schedule): string {
  const t = s.targets;
  if (!t.length) return "Chưa chọn nơi nhận";
  const label = (x: Schedule["targets"][number]) => (x.threadType === "members" ? `Nhắn riêng thành viên “${x.name || x.threadId}”` : x.threadType === "group" ? `Nhóm “${x.name || x.threadId}”` : x.name || x.threadId);
  return t.length === 1 ? label(t[0]!) : `${label(t[0]!)} và ${t.length - 1} nơi khác`;
}

/** Một lịch gửi trong danh sách Gửi tin: tên, nơi nhận, lần tới; mọi thao tác trong menu ⋯. */
export function ScheduleRow({ s, onChanged, onEdit }: { s: Schedule; onChanged: () => void; onEdit: (s: Schedule) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [runs, setRuns] = useState<ScheduleRun[] | null>(null);
  const [people, setPeople] = useState<MemberSendRow[] | null>(null);
  const names = s.targets.map((t) => t.name || t.threadId);
  const targetName = (id: string) => s.targets.find((t) => t.threadId === id)?.name || id;
  const loadRuns = () => api<{ runs: ScheduleRun[] }>(`/api/schedules/${s.id}`).then((r) => setRuns(r.runs));

  const act = async (path: string, opts: { method?: string; question?: Parameters<typeof ask>[0] } = {}) => {
    if (opts.question && !(await ask(opts.question))) return;
    setBusy(true);
    setError("");
    try {
      await api(path, { method: opts.method ?? "POST" });
      onChanged();
      if (runs) void loadRuns();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const toggleRuns = () => {
    if (runs) return setRuns(null);
    setRuns([]);
    void loadRuns();
  };
  const togglePeople = () => {
    if (people) return setPeople(null);
    setPeople([]);
    api<{ sends: MemberSendRow[] }>(`/api/schedules/${s.id}/members`)
      .then((r) => setPeople(r.sends))
      .catch(() => setPeople(null));
  };
  const sendNow = () =>
    act(`/api/schedules/${s.id}/send-now`, {
      question: s.targets.some((t) => t.threadType === "members")
        ? { title: "Bắt đầu nhắn riêng từng thành viên ngay?", message: "Tin gửi giãn cách trong hàng chờ. Lịch hẹn vẫn giữ nguyên.", confirm: "Nhắn ngay" }
        : { title: `Gửi ngay tới ${names.length} hội thoại?`, message: "Lịch hẹn vẫn giữ nguyên.", confirm: "Gửi ngay" },
    });

  const once = s.recurrence.type === "once";
  const last = s.lastRuns[0];
  const m = s.members;
  const sending = m && m.pending > 0;
  const live = s.status === "active" || s.status === "paused";
  const [time, day] = sending ? ["Đang gửi", `${m.sent}/${m.total}`] : s.nextRunAt && live ? whenParts(s.nextRunAt) : ["—", s.status === "done" ? "Đã xong" : s.status === "cancelled" ? "Đã huỷ" : ""];
  const pct = (n: number) => (m?.total ? (n / m.total) * 100 : 0);

  return (
    <li className="send-row-wrap">
      <div className="send-row" onClick={toggleRuns}>
        <span className="ico-tile">{once ? <Send aria-hidden="true" /> : <Repeat aria-hidden="true" />}</span>
        <div className="send-row-main">
          <div className="send-row-title">
            <strong>{s.title || s.text.slice(0, 80) || "(chỉ có ảnh)"}</strong>
            {s.status === "paused" ? (
              <span className="status-pill paused">Tạm dừng</span>
            ) : last && live && LAST_TAG[last.status] ? (
              <span className={`run-tag ${last.status}`}>{LAST_TAG[last.status]}</span>
            ) : null}
          </div>
          <div className="muted small send-row-meta">
            {once ? "Gửi một lần" : "Lặp lại"} · {targetText(s)} · {s.summary}
            {s.aiMode !== "off" && ` · ${s.aiMode === "draft" ? "AI soạn, chờ duyệt" : "AI soạn, tự gửi"}`}
          </div>
          {m && m.total > 0 && (
            <div className="task-bar-wrap">
              <div className="task-bar" role="progressbar" aria-valuemin={0} aria-valuemax={m.total} aria-valuenow={m.sent} aria-label={`Đã gửi ${m.sent}/${m.total}`}>
                <span className="tb-sent" style={{ width: `${pct(m.sent)}%` }} />
                <span className="tb-failed" style={{ width: `${pct(m.failed)}%` }} />
              </div>
              <div className="task-bar-legend small">
                <span>
                  Đã gửi {m.sent}/{m.total}
                </span>
                {m.failed > 0 && <span className="muted">Lỗi {m.failed}</span>}
                {m.cancelled > 0 && <span className="muted">Đã dừng {m.cancelled}</span>}
              </div>
            </div>
          )}
        </div>
        <div className="send-when">
          <b>{time}</b>
          <span className="muted small">{day}</span>
        </div>
        <div onClick={(e) => e.stopPropagation()}>
          <Popover
            align="end"
            trigger={({ toggle }) => (
              <button type="button" className="icon-only ghost" aria-label="Thao tác" onClick={toggle} disabled={busy}>
                <Ellipsis aria-hidden="true" />
              </button>
            )}
          >
            {(close) => {
              const item = (icon: ReactNode, label: string, run: () => void, danger = false) => (
                <button type="button" role="menuitem" className={danger ? "menu-item danger" : "menu-item"} onClick={() => (close(), run())}>
                  {icon}
                  {label}
                </button>
              );
              return (
                <>
                  {item(<History aria-hidden="true" />, runs ? "Ẩn lịch sử gửi" : "Lịch sử gửi", toggleRuns)}
                  {m && item(<Users aria-hidden="true" />, people ? "Ẩn người nhận" : "Xem người nhận", togglePeople)}
                  {s.status !== "cancelled" && item(<Send aria-hidden="true" />, "Gửi ngay", () => void sendNow())}
                  {s.status !== "cancelled" && item(<Pencil aria-hidden="true" />, "Sửa", () => onEdit(s))}
                  {s.status === "active" && item(<Pause aria-hidden="true" />, "Tạm dừng", () => void act(`/api/schedules/${s.id}/pause`))}
                  {s.status === "paused" && item(<Play aria-hidden="true" />, "Chạy lại", () => void act(`/api/schedules/${s.id}/resume`))}
                  {item(<Copy aria-hidden="true" />, "Nhân bản", () => void act(`/api/schedules/${s.id}/duplicate`))}
                  <hr className="menu-sep" />
                  {sending &&
                    item(
                      <UserRoundX aria-hidden="true" />,
                      "Dừng nhắn riêng",
                      () => void act(`/api/schedules/${s.id}/members/cancel`, { question: { title: `Dừng ${m.pending} tin nhắn riêng còn chờ gửi?`, message: "Tin đã gửi giữ nguyên, tin còn chờ sẽ không gửi nữa.", confirm: "Dừng gửi" } }),
                      true,
                    )}
                  {live &&
                    item(
                      <Ban aria-hidden="true" />,
                      "Huỷ lịch",
                      () => void act(`/api/schedules/${s.id}/cancel`, { question: { title: "Huỷ lịch này?", message: "Lịch sẽ dừng hẳn nhưng vẫn giữ trong lịch sử.", confirm: "Huỷ lịch", cancel: "Giữ lịch" } }),
                      true,
                    )}
                  {item(
                    <Trash2 aria-hidden="true" />,
                    "Xoá",
                    () => void act(`/api/schedules/${s.id}`, { method: "DELETE", question: { title: "Xoá hẳn lịch này?", message: "Xoá luôn lịch sử gửi của nó. Không khôi phục được.", confirm: "Xoá lịch", danger: true } }),
                    true,
                  )}
                </>
              );
            }}
          </Popover>
        </div>
      </div>
      {error && <div className="notice bad small send-row-extra">{error}</div>}
      {people && (
        <ul className="runs send-row-extra">
          {people.length === 0 && <li className="muted small">Đang tải…</li>}
          {people.slice(0, 200).map((p) => (
            <li key={p.id} className="small">
              <span className={`run-tag ${MEMBER_TAG[p.status]}`}>{MEMBER_LABEL[p.status]}</span> {p.name || p.userId}
              {p.doneAt > 0 && p.status !== "pending" && ` · ${fmtDateTime(p.doneAt)}`}
              {p.error && <div className="muted">{p.error}</div>}
            </li>
          ))}
        </ul>
      )}
      {runs && (
        <ul className="runs send-row-extra">
          {runs.length === 0 && <li className="muted small">Chưa gửi lượt nào.</li>}
          {runs.map((r) => (
            <li key={r.id} className="small">
              <span className={`run-tag ${r.status}`}>{RUN_LABEL[r.status]}</span> {targetName(r.threadId)} · {fmtDateTime(r.doneAt)}
              {r.manual && <span className="muted"> · gửi tay</span>}
              {r.error && <div className="muted">{r.error}</div>}
              {r.text && <div className="run-text">{r.text}</div>}
              {r.status === "drafted" && <div className="muted">Nháp nằm ở Cần xử lý của hội thoại này, duyệt rồi mới gửi.</div>}
              {r.status !== "sent" && r.status !== "drafted" && (
                <button className="link small" onClick={() => void act(`/api/schedule-runs/${r.id}/retry`)} disabled={busy}>
                  Gửi lại
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
