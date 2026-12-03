import { useCallback, useEffect, useState } from "react";
import { Check, Flame, RotateCcw, X } from "lucide-react";
import { api } from "../api";
import { shortTime } from "../ui";

/** Mức tiềm năng (khớp src/lead/score.ts). */
export type LeadLevel = "chua" | "tiem_nang" | "rat" | "san_sang" | "da_mua" | "khong_phu_hop";
export const LEVEL_LABEL: Record<LeadLevel, string> = {
  chua: "Chưa tiềm năng",
  tiem_nang: "Tiềm năng",
  rat: "Rất tiềm năng",
  san_sang: "Sẵn sàng mua",
  da_mua: "Đã mua",
  khong_phu_hop: "Không phù hợp",
};
/** Thứ tự hiện trong bộ lọc: nóng nhất trước. */
export const LEVEL_ORDER: LeadLevel[] = ["san_sang", "rat", "tiem_nang", "chua", "da_mua", "khong_phu_hop"];

type Signal = "noi_dau" | "mong_muon" | "hoi_mua" | "hoi_thanh_toan" | "tra_loi" | "tuong_tac" | "xem_video" | "khao_sat" | "workshop" | "ly_do_chua_mua";
type Mark = Signal | "da_mua" | "khong_phu_hop";

interface Reason {
  signal: Signal;
  label: string;
  points: number;
  at: number;
  quote?: string;
  source: "auto" | "tay";
}
interface LeadDetail {
  level: LeadLevel;
  score: number;
  rawScore: number;
  decay: number;
  reasons: Reason[];
  state: "da_mua" | "khong_phu_hop" | null;
  stateSource: "auto" | "tay" | null;
}
interface SignalInfo {
  key: Signal;
  label: string;
  points: number;
  defaultPoints: number;
  auto: boolean;
  how: string;
}
interface LeadMeta {
  config: { points: Record<Signal, number>; thresholds: { tiem_nang: number; rat: number; san_sang: number } };
  signals: SignalInfo[];
  zaloSync?: boolean;
  zaloLabels?: Partial<Record<LeadLevel, string>>;
  zaloPending?: number;
  zaloConflict?: string | null;
}

/** Nhãn màu mức tiềm năng. Ẩn mức "Chưa tiềm năng" trong danh sách cho đỡ rối (truyền showCold để hiện). */
export function LeadBadge({ level, score, showCold = false }: { level: LeadLevel; score?: number; showCold?: boolean }) {
  if (level === "chua" && !showCold) return null;
  return (
    <span className={`badge lead lead-${level}`} title={score !== undefined && level !== "da_mua" && level !== "khong_phu_hop" ? `${score} điểm` : undefined}>
      {level === "san_sang" && <Flame aria-hidden />}
      {LEVEL_LABEL[level]}
    </span>
  );
}

/** Cột thông tin khách (Hộp thư): mức, điểm, vì sao, tick tay. */
export function LeadSection({ threadId, readOnly, onChanged }: { threadId: string; readOnly?: boolean; onChanged?: () => void }) {
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [meta, setMeta] = useState<LeadMeta | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const url = `/api/zalo/conversations/${encodeURIComponent(threadId)}/lead`;
  const load = useCallback(() => {
    api<{ lead: LeadDetail } & LeadMeta>(url)
      .then((r) => (setLead(r.lead), setMeta(r)))
      .catch((e) => setError((e as Error).message));
  }, [url]);
  useEffect(load, [load]);
  const mark = async (m: Mark, value: boolean | null) => {
    setBusy(m);
    setError("");
    try {
      const r = await api<{ lead: LeadDetail }>(url, { method: "PUT", body: { mark: m, value } });
      setLead(r.lead);
      onChanged?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  if (!lead || !meta) return <div className="info-sec">{error ? <div className="notice bad small">{error}</div> : <div className="info-title">Mức tiềm năng</div>}</div>;
  const t = meta.config.thresholds;
  const on = new Set(lead.reasons.map((r) => r.signal));
  // Tín hiệu chưa có: chỉ hiện những cái tick tay hay dùng (khảo sát, workshop, xem video) + những cái app tự nhận được để thêm nếu app sót.
  const missing = meta.signals.filter((s) => !on.has(s.key));
  const scored = lead.level !== "da_mua" && lead.level !== "khong_phu_hop";
  const pct = Math.min(100, Math.round((lead.score / Math.max(t.san_sang, 1)) * 100));
  return (
    <div className="info-sec lead-sec">
      <div className="info-title">Mức tiềm năng</div>
      <div className="lead-head">
        <LeadBadge level={lead.level} showCold />
        {scored && <span className="lead-score">{lead.score} điểm</span>}
        {lead.state && lead.stateSource === "auto" && <span className="muted small">Theo Insight</span>}
      </div>
      {scored && (
        <div className="lead-bar" aria-hidden>
          <span className={`lead-fill lead-${lead.level}`} style={{ width: `${pct}%` }} />
          <i style={{ left: `${(t.tiem_nang / t.san_sang) * 100}%` }} />
          <i style={{ left: `${(t.rat / t.san_sang) * 100}%` }} />
        </div>
      )}
      {lead.decay < 1 && <p className="info-hint">Khách im lâu nên điểm còn {lead.decay === 0.5 ? "một nửa" : "một phần tư"} ({lead.rawScore} điểm gốc).</p>}
      {error && <div className="notice bad small">{error}</div>}

      {lead.reasons.length > 0 ? (
        <ul className="lead-reasons">
          {lead.reasons.map((r) => (
            <li key={r.signal}>
              <span className="lead-reason-main">
                <span className="lead-reason-top">
                  <b>{r.label}</b>
                  <span className="lead-pts">+{r.points}</span>
                </span>
                {r.quote && <span className="lead-quote">"{r.quote}"</span>}
                <span className="muted small">
                  {r.source === "tay" ? "Tick tay" : "App tự nhận"} · {shortTime(r.at)}
                </span>
              </span>
              {!readOnly && (
                <button
                  type="button"
                  className="icon-only ghost lead-x"
                  disabled={busy === r.signal}
                  onClick={() => void mark(r.signal, r.source === "tay" && !meta.signals.find((s) => s.key === r.signal)?.auto ? null : false)}
                  aria-label={`Bỏ "${r.label}"`}
                  title="Bỏ tín hiệu này"
                >
                  <X aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="info-hint">Chưa có tín hiệu nào. App tự nhận khi khách chia sẻ nỗi đau, mong muốn, hỏi giá…; việc app không thấy được thì tick ở dưới.</p>
      )}

      {!readOnly && (
        <details className="lead-add">
          <summary className="link small">Tick thêm tín hiệu</summary>
          <div className="lead-add-list">
            {missing.map((s) => (
              <button key={s.key} type="button" className="lead-add-item" disabled={busy === s.key} onClick={() => void mark(s.key, true)}>
                <Check aria-hidden />
                <span>{s.label}</span>
                <span className="lead-pts">+{s.points}</span>
              </button>
            ))}
          </div>
        </details>
      )}

      {!readOnly && (
        <div className="lead-states">
          {lead.state === "da_mua" ? (
            <button type="button" className="small-btn" disabled={busy === "da_mua"} onClick={() => void mark("da_mua", lead.stateSource === "auto" ? false : null)}>
              <RotateCcw aria-hidden /> Bỏ "Đã mua"
            </button>
          ) : (
            <button type="button" className="small-btn" disabled={busy === "da_mua" || lead.state === "khong_phu_hop"} onClick={() => void mark("da_mua", true)}>
              Đánh dấu đã mua
            </button>
          )}
          {lead.state === "khong_phu_hop" ? (
            <button type="button" className="small-btn" disabled={busy === "khong_phu_hop"} onClick={() => void mark("khong_phu_hop", null)}>
              <RotateCcw aria-hidden /> Bỏ "Không phù hợp"
            </button>
          ) : (
            <button type="button" className="small-btn" disabled={busy === "khong_phu_hop"} onClick={() => void mark("khong_phu_hop", true)}>
              Không phù hợp
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface RisingLead {
  threadId: string;
  name: string;
  level: LeadLevel;
  score: number;
  changedAt: number;
  why: string;
}

/** Trang Hôm nay: khách vừa lên Rất tiềm năng / Sẵn sàng mua (3 ngày qua). */
export function RisingLeads({ onOpen }: { onOpen: (threadId: string) => void }) {
  const [list, setList] = useState<RisingLead[] | null>(null);
  useEffect(() => {
    const load = () =>
      api<{ rising: RisingLead[] }>("/api/leads/rising")
        .then((r) => setList(r.rising))
        .catch(() => setList([]));
    void load();
    const i = setInterval(load, 60_000);
    return () => clearInterval(i);
  }, []);
  if (!list || list.length === 0) return null;
  const hot = list.filter((l) => l.level === "san_sang").length;
  return (
    <section className="card today-mini" aria-labelledby="today-lead-h">
      <div className="today-head">
        <Flame aria-hidden />
        <h2 id="today-lead-h">Khách vừa nóng lên</h2>
        {hot > 0 && <span className="today-count">{hot} sẵn sàng mua</span>}
      </div>
      <ul className="today-list">
        {list.slice(0, 6).map((l) => (
          <li key={l.threadId}>
            <button type="button" className="today-item" onClick={() => onOpen(l.threadId)}>
              <span className="n lead-today-n">
                <span className="lead-today-name">{l.name || "Khách"}</span> <LeadBadge level={l.level} />
              </span>
              <span className="s">{l.why}</span>
            </button>
          </li>
        ))}
      </ul>
      {list.length > 6 && <span className="muted small">Còn {list.length - 6} khách nữa: lọc theo mức ở Hộp thư.</span>}
    </section>
  );
}

/** Cài đặt → Chấm điểm khách: điểm từng tín hiệu và ngưỡng các mức (dùng chung cả app). */
export function LeadSettings() {
  const [meta, setMeta] = useState<LeadMeta | null>(null);
  const [points, setPoints] = useState<Record<string, number>>({});
  const [th, setTh] = useState({ tiem_nang: 20, rat: 45, san_sang: 70 });
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const apply = (m: LeadMeta) => {
    setMeta(m);
    setPoints({ ...m.config.points });
    setTh({ ...m.config.thresholds });
  };
  useEffect(() => {
    api<LeadMeta>("/api/leads/config")
      .then(apply)
      .catch((e) => setError((e as Error).message));
  }, []);
  if (!meta) return <div className="muted">{error || "Đang tải…"}</div>;
  const save = async (body: unknown, done: string) => {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      apply(await api<LeadMeta>("/api/leads/config", { method: "PUT", body }));
      setMsg(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const num = (v: string) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
  return (
    <>
    <div className="card lead-settings">
      <div>
        <h2>Chấm điểm tiềm năng khách</h2>
        <p className="muted small">
          Mỗi tín hiệu khách có được cộng điểm một lần; tổng điểm ra mức tiềm năng hiện ở Hộp thư. Khách im quá 30 ngày điểm còn một nửa, quá 60 ngày còn một phần tư.
          Khách hỏi cách thanh toán là Sẵn sàng mua ngay. "Đã mua" và "Không phù hợp" là trạng thái, không tính điểm.
        </p>
      </div>
      <table className="lead-table">
        <thead>
          <tr>
            <th>Tín hiệu</th>
            <th>App biết bằng cách nào</th>
            <th className="num">Điểm</th>
          </tr>
        </thead>
        <tbody>
          {meta.signals.map((s) => (
            <tr key={s.key}>
              <td>{s.label}</td>
              <td className="muted small">{s.how}</td>
              <td className="num">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={points[s.key] ?? 0}
                  onChange={(e) => setPoints((p) => ({ ...p, [s.key]: num(e.target.value) }))}
                  aria-label={`Điểm cho "${s.label}"`}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="lead-th">
        <h3>Ngưỡng các mức</h3>
        <div className="lead-th-row">
          {(
            [
              ["tiem_nang", "Tiềm năng từ"],
              ["rat", "Rất tiềm năng từ"],
              ["san_sang", "Sẵn sàng mua từ"],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="field">
              <span className="label">
                <span className={`lead-dot lead-${k}`} aria-hidden /> {label}
              </span>
              <input type="number" min={1} max={100} value={th[k]} onChange={(e) => setTh((x) => ({ ...x, [k]: num(e.target.value) }))} />
            </label>
          ))}
        </div>
        <p className="muted small">Dưới {th.tiem_nang} điểm là Chưa tiềm năng.</p>
      </div>
      {error && <div className="notice bad small">{error}</div>}
      {msg && <div className="notice ok small">{msg}</div>}
      <div className="row-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => void save({ points, thresholds: th }, "Đã lưu. Điểm mọi khách được tính lại theo thang mới.")}>
          Lưu thang điểm
        </button>
        <button type="button" disabled={busy} onClick={() => void save({}, "Đã trả về thang điểm mặc định.")}>
          Về mặc định
        </button>
      </div>
    </div>
    <LeadZaloSync meta={meta} onChange={apply} />
    </>
  );
}

/** Đồng bộ mức sang nhãn Zalo: nhân viên thấy khách nóng ngay trên điện thoại. */
function LeadZaloSync({ meta, onChange }: { meta: LeadMeta; onChange: (m: LeadMeta) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const on = meta.zaloSync === true;
  const labels = Object.entries(meta.zaloLabels ?? {}) as [LeadLevel, string][];
  const toggle = async () => {
    setBusy(true);
    setError("");
    try {
      onChange(await api<LeadMeta>("/api/leads/config", { method: "PUT", body: { zaloSync: !on } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card lead-settings">
      <div className="lead-sync-head">
        <div>
          <h2>Hiện mức trên Zalo</h2>
          <p className="muted small">App gắn nhãn Zalo theo mức của từng khách, nhân viên mở Zalo trên điện thoại là thấy ai đang nóng. Mức đổi thì nhãn đổi theo.</p>
        </div>
        <button type="button" role="switch" className="switch" aria-checked={on} aria-label="Gắn nhãn Zalo theo mức tiềm năng" disabled={busy || !!meta.zaloConflict} onClick={() => void toggle()}>
          <i />
        </button>
      </div>
      <ul className="lead-sync-labels">
        {labels.map(([lv, name]) => (
          <li key={lv}>
            <span className={`lead-dot lead-${lv}`} aria-hidden /> {name}
          </li>
        ))}
      </ul>
      <p className="muted small">
        Khách Chưa tiềm năng và Không phù hợp không gắn nhãn nào. Mỗi phút app gắn vài khách cho Zalo khỏi chặn. Tắt thì app ngừng cập nhật, nhãn đã gắn vẫn giữ.
      </p>
      {meta.zaloConflict && <div className="notice bad small">Nhãn "{meta.zaloConflict}" đang dùng để chọn tính cách trợ lý, đổi tên nhãn tính cách đó rồi mới bật được.</div>}
      {on && !!meta.zaloPending && <div className="notice small">Còn {meta.zaloPending} khách chờ gắn nhãn, app đang gắn dần.</div>}
      {error && <div className="notice bad small">{error}</div>}
    </div>
  );
}
