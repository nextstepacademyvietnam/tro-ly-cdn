import { AlarmClock, Image as ImageIcon } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { ScheduleForm } from "./ScheduleForm";
import { RUN_LABEL, STATUS_LABEL, type Schedule, type ScheduleRun, fmtDateTime, URGENCY_LABEL } from "./types";
import { ask } from "../dialog";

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

/** Danh sách lịch, mỗi lịch có trạng thái, lượt kế tiếp, kết quả gửi và các nút thao tác. */
export function ScheduleList({
  schedules,
  onChanged,
  compact = false,
}: {
  schedules: Schedule[];
  onChanged: () => void;
  compact?: boolean;
}) {
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [runs, setRuns] = useState<ScheduleRun[]>([]);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<{ id: number; text: string } | null>(null);
  const [people, setPeople] = useState<{ id: number; list: MemberSendRow[] } | null>(null);
  const togglePeople = (id: number) => {
    if (people?.id === id) return setPeople(null);
    setPeople({ id, list: [] });
    api<{ sends: MemberSendRow[] }>(`/api/schedules/${id}/members`)
      .then((r) => setPeople({ id, list: r.sends }))
      .catch(() => setPeople(null));
  };

  const act = async (s: Schedule, path: string, opts: { method?: string; question?: Parameters<typeof ask>[0] } = {}) => {
    if (opts.question && !(await ask(opts.question))) return;
    setBusy(s.id);
    setError(null);
    try {
      await api(path, { method: opts.method ?? "POST" });
      onChanged();
      if (open === s.id) loadRuns(s.id);
    } catch (err) {
      setError({ id: s.id, text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const loadRuns = (id: number) => api<{ runs: ScheduleRun[] }>(`/api/schedules/${id}`).then((r) => setRuns(r.runs));
  const toggle = (id: number) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    setRuns([]);
    loadRuns(id);
  };

  if (schedules.length === 0) return <p className="muted small">Chưa có lịch nào.</p>;

  return (
    <>
      <ul className="schedules">
        {schedules.map((s) => {
          const names = s.targets.map((t) => t.name || t.threadId);
          const targetName = (id: string) => s.targets.find((t) => t.threadId === id)?.name || id;
          return (
            <li key={s.id} className={`sched ${s.status}`}>
              <div className="row between">
                <span className={`status-pill ${s.status}`}>{STATUS_LABEL[s.status]}</span>
                {s.nextRunAt && s.status === "active" && <span className="small"><AlarmClock className="ic-inl" aria-label="Lần gửi tới" /> {fmtDateTime(s.nextRunAt)}</span>}
                {s.nextRunAt && s.status === "paused" && <span className="small muted">Lượt kế: {fmtDateTime(s.nextRunAt)}</span>}
              </div>
              {s.title && <strong>{s.title}</strong>}
              <div className="small muted">
                {s.summary}
                {s.mentionAll && <span className="run-tag mention">@All</span>}
                {s.urgency > 0 && <span className={`run-tag ${s.urgency === 2 ? "failed" : "missed"}`}>{URGENCY_LABEL[s.urgency]}</span>}
                {s.aiMode !== "off" && <span className="run-tag mention">{s.aiMode === "draft" ? "AI soạn · chờ duyệt" : "AI soạn · tự gửi"}</span>}
                {s.targets.some((t) => t.threadType === "members") && <span className="run-tag mention">Nhắn riêng thành viên</span>}
              </div>
              <div className="sched-text">
                {s.aiMode !== "off" ? (
                  <>
                    <span className="muted">Chủ đề cho AI: </span>
                    {s.aiBrief}
                  </>
                ) : (
                  <>
                    {s.images.length > 0 && <span className="muted"><ImageIcon className="ic-inl" aria-hidden /> {s.images.length} ảnh · </span>}
                    {s.text || <em className="muted">(chỉ có ảnh)</em>}
                  </>
                )}
              </div>
              {!compact || s.targets.length > 1 ? (
                <div className="small muted">
                  Gửi tới: {names.slice(0, 3).join(", ")}
                  {names.length > 3 && ` và ${names.length - 3} nơi khác`}
                </div>
              ) : null}
              <div className="small">
                {s.stats.sent > 0 && <span className="run-tag sent">Đã gửi {s.stats.sent}</span>}
                {s.stats.failed > 0 && <span className="run-tag failed">Lỗi {s.stats.failed}</span>}
                {s.stats.missed > 0 && <span className="run-tag missed">Lỡ giờ {s.stats.missed}</span>}
                {s.stats.drafted > 0 && <span className="run-tag mention">Đã soạn nháp {s.stats.drafted}</span>}
                {(s.stats.sent || s.stats.failed || s.stats.missed || s.stats.drafted) > 0 && (
                  <button className="link small" onClick={() => toggle(s.id)}>
                    {open === s.id ? "Ẩn lịch sử" : "Lịch sử gửi"}
                  </button>
                )}
              </div>

              {s.members && (
                <div className="small member-progress">
                  <span>
                    Nhắn riêng lượt gần nhất: <b>{s.members.sent}</b>/{s.members.total} đã gửi
                    {s.members.pending > 0 && ` · còn chờ ${s.members.pending}`}
                    {s.members.failed > 0 && ` · lỗi ${s.members.failed}`}
                    {s.members.cancelled > 0 && ` · đã dừng ${s.members.cancelled}`}
                  </span>
                  {s.members.pending > 0 && (
                    <span className="muted"> · mỗi tin cách 45–120 giây, tối đa 100 người/ngày, không gửi 21:30–07:30</span>
                  )}
                  <span className="row">
                    <button className="link small" onClick={() => togglePeople(s.id)}>
                      {people?.id === s.id ? "Ẩn người nhận" : "Xem người nhận"}
                    </button>
                    {s.members.pending > 0 && (
                      <button
                        className="link small danger"
                        onClick={() => act(s, `/api/schedules/${s.id}/members/cancel`, { question: { title: `Dừng ${s.members!.pending} tin nhắn riêng còn chờ gửi?`, message: "Tin đã gửi giữ nguyên, tin còn chờ sẽ không gửi nữa.", confirm: "Dừng gửi" } })}
                        disabled={busy === s.id}
                      >
                        Dừng gửi
                      </button>
                    )}
                  </span>
                  {people?.id === s.id && (
                    <ul className="runs">
                      {people.list.length === 0 && <li className="muted small">Đang tải…</li>}
                      {people.list.slice(0, 200).map((p) => (
                        <li key={p.id} className="small">
                          <span className={`run-tag ${MEMBER_TAG[p.status]}`}>{MEMBER_LABEL[p.status]}</span> {p.name || p.userId}
                          {p.doneAt > 0 && p.status !== "pending" && ` · ${fmtDateTime(p.doneAt)}`}
                          {p.error && <div className="muted">{p.error}</div>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="sched-actions">
                {s.status !== "cancelled" && (
                  <button className="link" onClick={() => setEditing(s)} disabled={busy === s.id}>
                    Sửa
                  </button>
                )}
                {s.status === "active" && (
                  <button className="link" onClick={() => act(s, `/api/schedules/${s.id}/pause`)} disabled={busy === s.id}>
                    Tạm dừng
                  </button>
                )}
                {s.status === "paused" && (
                  <button className="link" onClick={() => act(s, `/api/schedules/${s.id}/resume`)} disabled={busy === s.id}>
                    Chạy lại
                  </button>
                )}
                {s.status !== "cancelled" && (
                  <button
                    className="link"
                    onClick={() =>
                      act(s, `/api/schedules/${s.id}/send-now`, {
                        question: s.targets.some((t) => t.threadType === "members")
                          ? { title: "Bắt đầu nhắn riêng từng thành viên ngay?", message: "Tin gửi giãn cách trong hàng chờ. Lịch hẹn vẫn giữ nguyên.", confirm: "Nhắn ngay" }
                          : { title: `Gửi ngay tới ${names.length} hội thoại?`, message: "Lịch hẹn vẫn giữ nguyên.", confirm: "Gửi ngay" },
                      })
                    }
                    disabled={busy === s.id}
                  >
                    {busy === s.id ? "Đang gửi…" : "Gửi ngay"}
                  </button>
                )}
                <button className="link" onClick={() => act(s, `/api/schedules/${s.id}/duplicate`)} disabled={busy === s.id}>
                  Nhân bản
                </button>
                {(s.status === "active" || s.status === "paused") && (
                  <button
                    className="link danger"
                    onClick={() => act(s, `/api/schedules/${s.id}/cancel`, { question: { title: "Huỷ lịch này?", message: "Lịch sẽ dừng hẳn nhưng vẫn giữ trong lịch sử.", confirm: "Huỷ lịch", cancel: "Giữ lịch" } })}
                    disabled={busy === s.id}
                  >
                    Huỷ
                  </button>
                )}
                <button
                  className="link danger"
                  onClick={() => act(s, `/api/schedules/${s.id}`, { method: "DELETE", question: { title: "Xoá hẳn lịch này?", message: "Xoá luôn lịch sử gửi của nó. Không khôi phục được.", confirm: "Xoá lịch", danger: true } })}
                  disabled={busy === s.id}
                >
                  Xoá
                </button>
              </div>
              {error?.id === s.id && <div className="notice bad small">{error.text}</div>}

              {open === s.id && (
                <ul className="runs">
                  {runs.length === 0 && <li className="muted small">Đang tải…</li>}
                  {runs.map((r) => (
                    <li key={r.id} className="small">
                      <span className={`run-tag ${r.status}`}>{RUN_LABEL[r.status]}</span> {targetName(r.threadId)} · {fmtDateTime(r.doneAt)}
                      {r.manual && <span className="muted"> · gửi tay</span>}
                      {r.error && <div className="muted">{r.error}</div>}
                      {r.text && <div className="run-text">{r.text}</div>}
                      {r.status === "drafted" && <div className="muted">Nháp nằm ở Cần xử lý của hội thoại này, duyệt rồi mới gửi.</div>}
                      {r.status !== "sent" && r.status !== "drafted" && (
                        <button className="link small" onClick={() => act(s, `/api/schedule-runs/${r.id}/retry`)} disabled={busy === s.id}>
                          Gửi lại
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {editing && (
        <ScheduleForm
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
    </>
  );
}
