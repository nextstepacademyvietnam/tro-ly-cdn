import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Download, FileSpreadsheet, FileText, Lightbulb, MessageSquareQuote, Sparkles, Trash2, TrendingUp, X } from "lucide-react";
import { can, api, getCurrentAccount } from "../api";
import { fullDate } from "../ui";
import { InsightDashboard } from "./InsightDashboard";
import { ask } from "../dialog";

type Kind = "noi_dau" | "mong_muon" | "ly_do_chua_mua" | "cau_hoi" | "khen" | "che" | "doi_thu";
type Buy = "da_mua" | "chua_mua" | "khong_ro";
const KIND_LABEL: Record<Kind, string> = {
  noi_dau: "Nỗi đau",
  mong_muon: "Mong muốn",
  ly_do_chua_mua: "Lý do chưa mua",
  cau_hoi: "Câu hỏi hay gặp",
  khen: "Khen",
  che: "Chê, phàn nàn",
  doi_thu: "Đối thủ",
};
const KINDS = Object.keys(KIND_LABEL) as Kind[];
const BUY_LABEL: Record<Buy, string> = { da_mua: "Đã mua", chua_mua: "Chưa mua", khong_ro: "Chưa rõ" };
/** 0 = tự chọn ngày. */
const PERIODS: [number, string][] = [
  [1, "Hôm nay"],
  [2, "2 ngày"],
  [7, "7 ngày"],
  [30, "30 ngày"],
  [90, "90 ngày"],
  [0, "Tự chọn"],
];
const LOOKBACK = [1, 2, 7, 30];
/** Nửa đêm (giờ Việt Nam) của ngày YYYY-MM-DD. */
const vnMidnight = (day: string) => new Date(`${day}T00:00:00+07:00`).getTime();
const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

interface Quote {
  id: number;
  threadId: string;
  kind: Kind;
  topic: string;
  idea: string;
  quote: string;
  saidAt: number;
  buy: Buy;
  customer: string;
  stage?: string;
}
interface Topic {
  id: number;
  kind: Kind;
  name: string;
  customers: number;
  quotes: number;
  prevCustomers: number;
  bought: number;
  known: number;
  top: Quote[];
}
interface Assessment {
  overview: string;
  insights: string[];
  concerns: string[];
  buyVsLeft: string;
  actions: string[];
  topicNotes: Record<number, string>;
  createdAt: number;
}
interface Data {
  enabled: boolean;
  progress: { scanned: number; pending: number; today: number; cap: number; lookbackDays: number };
  range: { from: number; to: number; label: string };
  totals: { customers: number; quotes: number; bought: number; notBought: number };
  byKind: { kind: Kind; customers: number; quotes: number }[];
  daily: { day: string; customers: number; quotes: number }[];
  topics: Topic[];
  assessment: Assessment | null;
}

const trend = (t: Topic): { text: string; up: boolean } | null => {
  if (t.customers >= 3 && t.customers >= t.prevCustomers * 2) return { text: t.prevCustomers ? `Mới nổi · kỳ trước ${t.prevCustomers}` : "Mới nổi", up: true };
  if (!t.prevCustomers) return null;
  const d = t.customers - t.prevCustomers;
  return d === 0 ? null : { text: d > 0 ? `Tăng ${d} so với kỳ trước` : `Giảm ${-d} so với kỳ trước`, up: d > 0 };
};

/**
 * Insight khách hàng: khách đang nói gì (nỗi đau, mong muốn, lý do chưa mua…), gom theo chủ đề, đếm theo số khách,
 * kèm câu nguyên văn. Đánh giá tổng hợp của AI và xuất báo cáo PDF / Excel.
 */
export function InsightPage({ onOpenThread, onNeedEngine }: { onOpenThread: (threadId: string) => void; onNeedEngine: () => void }) {
  const [days, setDays] = useState(30);
  const [custom, setCustom] = useState(() => ({ from: today(), to: today() }));
  const [kind, setKind] = useState<Kind | "">("");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Record<number, Quote[] | "loading">>({});
  const [assessing, setAssessing] = useState(false);
  const [assessError, setAssessError] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [view, setView] = useState<"dash" | "list">(() => (localStorage.getItem("insight.view") === "list" ? "list" : "dash"));
  const pickView = (v: "dash" | "list") => {
    setView(v);
    try {
      localStorage.setItem("insight.view", v);
    } catch {
      /* trình duyệt chặn lưu */
    }
  };

  const customOk = days !== 0 || (Boolean(custom.from) && Boolean(custom.to) && custom.from <= custom.to);
  const rangeQ = days ? `days=${days}` : `from=${vnMidnight(custom.from)}&to=${vnMidnight(custom.to) + 86_400_000}`;
  const q = `${rangeQ}${kind ? `&kinds=${kind}` : ""}`;
  const load = useCallback(() => {
    if (!customOk) return;
    api<Data>(`/api/insight?${q}`)
      .then((d) => {
        setData(d);
        setError("");
      })
      .catch((e) => setError((e as Error).message));
  }, [q, customOk]);
  useEffect(() => {
    setOpen({});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  const toggleTopic = (t: Topic) => {
    if (open[t.id]) {
      setOpen(({ [t.id]: _, ...rest }) => rest);
      return;
    }
    setOpen((o) => ({ ...o, [t.id]: "loading" }));
    api<{ quotes: Quote[] }>(`/api/insight/topics/${t.id}?${q}`)
      .then((r) => setOpen((o) => ({ ...o, [t.id]: r.quotes })))
      .catch(() => setOpen(({ [t.id]: _, ...rest }) => rest));
  };

  const removeQuote = async (topicId: number, id: number) => {
    if (!(await ask({ title: "Bỏ câu này khỏi Insight?", message: "Dùng khi AI ghi sai hoặc đây không phải ý của khách.", confirm: "Bỏ câu này" }))) return;
    await api(`/api/insight/quotes/${id}`, { method: "DELETE" });
    setOpen((o) => (Array.isArray(o[topicId]) ? { ...o, [topicId]: (o[topicId] as Quote[]).filter((x) => x.id !== id) } : o));
    load();
  };

  const assess = async () => {
    setAssessing(true);
    setAssessError("");
    try {
      await api("/api/insight/assess", { body: Object.fromEntries(new URLSearchParams(q)) });
      load();
    } catch (e) {
      setAssessError((e as Error).message);
    } finally {
      setAssessing(false);
    }
  };

  const saveSettings = async (body: { enabled?: boolean; lookbackDays?: number }) => {
    await api("/api/insight/settings", { method: "PUT", body });
    load();
  };

  const a = data?.assessment ?? null;
  const maxCustomers = Math.max(1, ...(data?.topics ?? []).map((t) => t.customers));

  return (
    <div className="insight">
      <div className="insight-bar">
        <div className="seg" role="group" aria-label="Khoảng thời gian">
          {PERIODS.map(([d, label]) => (
            <button key={d} type="button" className={days === d ? "active" : ""} onClick={() => setDays(d)}>
              {label}
            </button>
          ))}
        </div>
        {days === 0 && (
          <span className="insight-dates">
            <input type="date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} aria-label="Từ ngày" />
            <span className="muted">đến</span>
            <input type="date" value={custom.to} min={custom.from || undefined} max={today()} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} aria-label="Đến ngày" />
          </span>
        )}
        <select value={kind} onChange={(e) => setKind(e.target.value as Kind | "")} aria-label="Loại ý">
          <option value="">Mọi loại ý</option>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
        {can("xuat_du_lieu") && (
          <button type="button" className="primary push" onClick={() => setExportOpen(true)} disabled={!data?.topics.length}>
            <Download aria-hidden />
            Xuất báo cáo
          </button>
        )}
      </div>

      {error && <div className="notice bad small">{error}</div>}

      {data && (
        <>
          <div className="insight-kpis">
            <div className="card insight-kpi">
              <b>{data.totals.customers}</b>
              <span>khách có chia sẻ</span>
            </div>
            <div className="card insight-kpi">
              <b>{data.totals.quotes}</b>
              <span>câu nói được ghi lại</span>
            </div>
            <div className="card insight-kpi">
              <b>{data.totals.bought}</b>
              <span>khách đã mua</span>
            </div>
            <div className="card insight-kpi">
              <b>{data.totals.notBought}</b>
              <span>khách chưa mua</span>
            </div>
          </div>

          <div className="insight-scan small muted">
            <button type="button" className="switch" role="switch" aria-checked={data.enabled} aria-label="Tự ghi ý khách" onClick={() => saveSettings({ enabled: !data.enabled })}>
              <i />
            </button>
            <span>
              {data.enabled ? "Đang tự ghi ý khách từ chat riêng" : "Đã tắt tự ghi ý khách"} · chỉ đọc tin trong
            </span>
            <select
              className="insight-lookback"
              value={data.progress.lookbackDays}
              onChange={(e) => saveSettings({ lookbackDays: Number(e.target.value) })}
              aria-label="Chỉ đọc tin trong bao nhiêu ngày gần nhất"
            >
              {LOOKBACK.map((d) => (
                <option key={d} value={d}>
                  {d} ngày gần nhất
                </option>
              ))}
            </select>
            <span>
              · đã đọc {data.progress.scanned} hội thoại
              {data.progress.pending > 0 && data.enabled ? `, còn ${data.progress.pending} chờ đọc (mỗi phút một hội thoại, tối đa ${data.progress.cap}/ngày)` : ""}
            </span>
          </div>

          {data.topics.length > 0 && (
            <div className="seg insight-view" role="tablist" aria-label="Cách xem">
              <button type="button" role="tab" aria-selected={view === "dash"} className={view === "dash" ? "active" : ""} onClick={() => pickView("dash")}>
                Dashboard
              </button>
              <button type="button" role="tab" aria-selected={view === "list"} className={view === "list" ? "active" : ""} onClick={() => pickView("list")}>
                Chi tiết câu khách nói
              </button>
            </div>
          )}

          {view === "dash" && data.topics.length > 0 && (
            <InsightDashboard
              data={data}
              kindLabel={KIND_LABEL}
              onPickKind={(k) => setKind(k)}
              onOpenTopic={(t) => {
                pickView("list");
                const full = data.topics.find((x) => x.id === t.id);
                if (full && !open[t.id]) toggleTopic(full);
                setTimeout(() => document.getElementById(`topic-${t.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
              }}
            />
          )}

          <section className="card insight-ai" aria-labelledby="insight-ai-h">
            <div className="today-head">
              <Sparkles aria-hidden />
              <h2 id="insight-ai-h">Đánh giá tổng hợp của AI</h2>
              {a && <span className="small muted">tạo lúc {new Date(a.createdAt).toLocaleString("vi-VN")}</span>}
              <button type="button" className={a ? "small push" : "primary small push"} onClick={assess} disabled={assessing || !data.topics.length}>
                {assessing ? "AI đang đọc… (1–2 phút)" : a ? "Đánh giá lại" : "Tạo đánh giá của AI"}
              </button>
            </div>
            {assessError && (
              <div className="notice bad small">
                {assessError}
                {assessError.includes("mô hình AI") && (
                  <button type="button" className="link small" onClick={onNeedEngine}>
                    Chọn mô hình
                  </button>
                )}
              </div>
            )}
            {a ? (
              <div className="insight-ai-body">
                <p className="small muted">Đây là nhận định của AI dựa trên câu khách nói bên dưới. Đọc kèm câu nguyên văn để kiểm chứng.</p>
                {a.overview && <p>{a.overview}</p>}
                {a.insights.length > 0 && (
                  <>
                    <h3>Insight chính</h3>
                    <ul>{a.insights.map((x, i) => <li key={i}>{x}</li>)}</ul>
                  </>
                )}
                {a.concerns.length > 0 && (
                  <>
                    <h3>Điểm đáng lo, mâu thuẫn</h3>
                    <ul>{a.concerns.map((x, i) => <li key={i}>{x}</li>)}</ul>
                  </>
                )}
                {a.buyVsLeft && (
                  <>
                    <h3>Khách đã mua và khách chưa mua</h3>
                    <p>{a.buyVsLeft}</p>
                  </>
                )}
                {a.actions.length > 0 && (
                  <>
                    <h3>Đề xuất hành động</h3>
                    <ul>{a.actions.map((x, i) => <li key={i}>{x}</li>)}</ul>
                  </>
                )}
              </div>
            ) : (
              <p className="small muted">
                {data.topics.length
                  ? "Bấm Tạo đánh giá để AI đọc toàn bộ chủ đề và câu nói của khách trong khoảng thời gian này, rồi viết nhận định và đề xuất."
                  : "Chưa có dữ liệu để đánh giá."}
              </p>
            )}
          </section>

          {data.topics.length === 0 ? (
            <div className="card ib-empty">
              <span className="ic">
                <MessageSquareQuote aria-hidden />
              </span>
              <div className="t">Chưa có ý nào của khách trong khoảng này</div>
              <p>
                Trợ lý đọc chat riêng với khách (đợi khách nhắn xong 30 phút) và ghi lại nỗi đau, mong muốn, lý do chưa mua… kèm câu nguyên văn. Hội thoại
                đầu tiên sẽ hiện sau vài phút.
              </p>
            </div>
          ) : view === "dash" ? null : (
            <section className="insight-topics" aria-label="Chủ đề">
              {data.topics.map((t) => {
                const tr = trend(t);
                const list = open[t.id];
                const note = a?.topicNotes?.[t.id];
                return (
                  <article key={t.id} id={`topic-${t.id}`} className="card insight-topic">
                    <div className="insight-topic-head">
                      <span className={`badge kind-${t.kind}`}>{KIND_LABEL[t.kind]}</span>
                      <h3>{t.name}</h3>
                      {tr && (
                        <span className={tr.up ? "badge ok" : "badge tag"}>
                          {tr.up && <TrendingUp aria-hidden />}
                          {tr.text}
                        </span>
                      )}
                    </div>
                    <div className="insight-meter" aria-hidden>
                      <i style={{ width: `${(t.customers / maxCustomers) * 100}%` }} />
                    </div>
                    <div className="small muted">
                      <b className="fg">{t.customers} khách</b> · {t.quotes} câu
                      {t.known >= 3 && ` · ${Math.round((t.bought / t.known) * 100)}% đã mua (${t.bought}/${t.known} khách rõ tình trạng)`}
                    </div>
                    {note && (
                      <p className="insight-note small">
                        <Lightbulb aria-hidden /> {note}
                      </p>
                    )}
                    <ul className="insight-quotes">
                      {(Array.isArray(list) ? list : t.top).map((x) => (
                        <li key={x.id}>
                          <q>{x.quote}</q>
                          <div className="small muted insight-by">
                            <button type="button" className="link small" onClick={() => onOpenThread(x.threadId)} title="Mở hội thoại">
                              {x.customer || "Khách"}
                            </button>
                            <span>· {fullDate(x.saidAt)}</span>
                            {x.stage && <span>· {x.stage}</span>}
                            <span>· {BUY_LABEL[x.buy]}</span>
                            {Array.isArray(list) && (
                              <button type="button" className="icon-only insight-del" onClick={() => removeQuote(t.id, x.id)} aria-label="Bỏ câu này" title="Bỏ câu này (AI ghi sai)">
                                <Trash2 aria-hidden />
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                    {t.quotes > t.top.length || Array.isArray(list) ? (
                      <button type="button" className="link small insight-more" onClick={() => toggleTopic(t)} disabled={list === "loading"}>
                        {list === "loading" ? (
                          "Đang tải…"
                        ) : Array.isArray(list) ? (
                          <>
                            <ChevronUp aria-hidden /> Thu gọn
                          </>
                        ) : (
                          <>
                            <ChevronDown aria-hidden /> Xem tất cả {t.quotes} câu
                          </>
                        )}
                      </button>
                    ) : null}
                  </article>
                );
              })}
            </section>
          )}
        </>
      )}

      {exportOpen && data && <ExportDialog q={q} kind={kind} label={data.range.label} hasAssessment={Boolean(a)} onClose={() => setExportOpen(false)} />}
    </div>
  );
}

/** Hộp xuất báo cáo: chọn PDF hay Excel, hiện tên khách hay ẩn tên. */
function ExportDialog({ q, kind, label, hasAssessment, onClose }: { q: string; kind: string; label: string; hasAssessment: boolean; onClose: () => void }) {
  const [names, setNames] = useState(false);
  const [busy, setBusy] = useState<"" | "pdf" | "xlsx">("");
  const [err, setErr] = useState("");

  const download = async (format: "pdf" | "xlsx") => {
    setBusy(format);
    setErr("");
    try {
      const headers: Record<string, string> = {};
      const acc = getCurrentAccount();
      if (acc) headers["x-cdn-account"] = String(acc);
      const res = await fetch(`/api/insight/export?${q}&format=${format}&names=${names ? 1 : 0}`, { headers, credentials: "same-origin" });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Lỗi ${res.status}`);
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `insight-khach-hang.${format}`;
      const url = URL.createObjectURL(blob);
      const el = document.createElement("a");
      el.href = url;
      el.download = name;
      document.body.appendChild(el);
      el.click();
      el.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-body card insight-export" role="dialog" aria-modal="true" aria-labelledby="insight-export-h" onClick={(e) => e.stopPropagation()}>
        <div className="today-head">
          <h2 id="insight-export-h">Xuất báo cáo Insight</h2>
          <button type="button" className="icon-only push" onClick={onClose} aria-label="Đóng">
            <X aria-hidden />
          </button>
        </div>
        <p className="small muted">
          {label}
          {kind ? ` · chỉ ${KIND_LABEL[kind as Kind]}` : ""}. Câu trong báo cáo là nguyên văn tin nhắn của khách, app chép thẳng từ hội thoại đã lưu.
        </p>
        {!hasAssessment && <div className="notice warn small">Chưa có đánh giá của AI cho khoảng này. Bấm "Tạo đánh giá của AI" trước nếu muốn báo cáo có phần nhận định.</div>}
        <div className="insight-names">
          <label>
            <input type="radio" checked={!names} onChange={() => setNames(false)} /> <b>Ẩn tên khách</b>
            <span className="small muted"> · khách hiện thành "Khách #A12", không có số điện thoại, không có đường dẫn hội thoại. Dùng khi gửi ra ngoài.</span>
          </label>
          <label>
            <input type="radio" checked={names} onChange={() => setNames(true)} /> <b>Hiện tên khách</b>
            <span className="small muted"> · dùng nội bộ; file Excel có thêm đường dẫn mở lại hội thoại trong app.</span>
          </label>
        </div>
        {err && <div className="notice bad small">{err}</div>}
        <div className="row insight-export-btns">
          <button type="button" className="primary" onClick={() => download("pdf")} disabled={Boolean(busy)}>
            <FileText aria-hidden />
            {busy === "pdf" ? "Đang in PDF…" : "Báo cáo PDF"}
          </button>
          <button type="button" onClick={() => download("xlsx")} disabled={Boolean(busy)}>
            <FileSpreadsheet aria-hidden />
            {busy === "xlsx" ? "Đang tạo…" : "Bảng Excel"}
          </button>
        </div>
      </div>
    </div>
  );
}
