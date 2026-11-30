import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";

type Kind = "noi_dau" | "mong_muon" | "ly_do_chua_mua" | "cau_hoi" | "khen" | "che" | "doi_thu";

export interface DashTopic {
  id: number;
  kind: Kind;
  name: string;
  customers: number;
  quotes: number;
  prevCustomers: number;
  bought: number;
  known: number;
}

export interface DashData {
  range: { from: number; to: number; label: string };
  totals: { customers: number; quotes: number; bought: number; notBought: number };
  byKind: { kind: Kind; customers: number; quotes: number }[];
  daily: { day: string; customers: number; quotes: number }[];
  topics: DashTopic[];
}

type SortKey = "customers" | "quotes" | "delta" | "rate" | "name";

/** Danh sách mọi ngày trong khoảng (giờ Việt Nam), kể cả ngày không có ai chia sẻ. */
function allDays(from: number, to: number): string[] {
  const out: string[] = [];
  const start = Date.parse(new Date(from + 7 * 3_600_000).toISOString().slice(0, 10));
  const end = Date.parse(new Date(to - 1 + 7 * 3_600_000).toISOString().slice(0, 10));
  for (let d = start; d <= end && out.length < 400; d += 86_400_000) out.push(new Date(d).toISOString().slice(0, 10));
  return out;
}
const dm = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
const rateOf = (t: DashTopic) => (t.known >= 3 ? t.bought / t.known : null);

/**
 * Dashboard Insight: khách chia sẻ theo ngày, theo loại ý, tình trạng mua, và bảng chủ đề sắp xếp được.
 * Một màu cho mọi cột (một chuỗi số liệu); con số luôn ghi bằng chữ cạnh cột.
 */
export function InsightDashboard({
  data,
  kindLabel,
  onPickKind,
  onOpenTopic,
}: {
  data: DashData;
  kindLabel: Record<Kind, string>;
  onPickKind: (k: Kind) => void;
  onOpenTopic: (t: DashTopic) => void;
}) {
  const days = useMemo(() => {
    const map = new Map(data.daily.map((d) => [d.day, d]));
    return allDays(data.range.from, data.range.to).map((day) => map.get(day) ?? { day, customers: 0, quotes: 0 });
  }, [data]);
  const [hover, setHover] = useState<number | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "customers", desc: true });

  const maxDay = Math.max(1, ...days.map((d) => d.customers));
  const maxKind = Math.max(1, ...data.byKind.map((k) => k.customers));
  const maxTopic = Math.max(1, ...data.topics.map((t) => t.customers));
  const unknown = Math.max(0, data.totals.customers - data.totals.bought - data.totals.notBought);
  const buyParts = [
    { key: "bought", label: "Đã mua", n: data.totals.bought },
    { key: "not", label: "Chưa mua", n: data.totals.notBought },
    { key: "unknown", label: "Chưa rõ", n: unknown },
  ];
  const buyTotal = Math.max(1, data.totals.customers);
  const labelEvery = Math.max(1, Math.ceil(days.length / 10));
  const shown = hover !== null ? days[hover] : null;
  const peak = days.reduce((m, d) => (d.customers > m.customers ? d : m), days[0] ?? { day: "", customers: 0, quotes: 0 });

  const rows = useMemo(() => {
    const val = (t: DashTopic): number | string => {
      if (sort.key === "name") return t.name.toLowerCase();
      if (sort.key === "delta") return t.customers - t.prevCustomers;
      if (sort.key === "rate") return rateOf(t) ?? -1;
      return t[sort.key];
    };
    return [...data.topics].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const c = x < y ? -1 : x > y ? 1 : 0;
      return sort.desc ? -c : c;
    });
  }, [data.topics, sort]);
  const th = (key: SortKey, label: string, num = false) => (
    <th className={num ? "n" : undefined} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined}>
      <button type="button" className="dash-sort" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "name" }))}>
        {label}
        {sort.key === key && (sort.desc ? <ArrowDown aria-hidden /> : <ArrowUp aria-hidden />)}
      </button>
    </th>
  );

  return (
    <div className="dash">
      <section className="card dash-card dash-wide" aria-labelledby="dash-daily-h">
        <div className="dash-head">
          <h3 id="dash-daily-h">Khách chia sẻ theo ngày</h3>
          <span className="small muted">
            {shown
              ? `${dm(shown.day)}: ${shown.customers} khách · ${shown.quotes} câu`
              : peak.customers
                ? `Cao nhất ${dm(peak.day)}: ${peak.customers} khách`
                : data.range.label}
          </span>
        </div>
        <div className="dash-cols" role="img" aria-label={`Số khách chia sẻ mỗi ngày, ${data.range.label}`} onMouseLeave={() => setHover(null)}>
          {days.map((d, i) => (
            <div
              key={d.day}
              className={hover === i ? "dash-col on" : "dash-col"}
              onMouseEnter={() => setHover(i)}
              title={`${dm(d.day)}: ${d.customers} khách · ${d.quotes} câu`}
            >
              <span className="dash-col-bar" style={{ height: d.customers ? `${Math.max(3, (d.customers / maxDay) * 100)}%` : 0 }} />
            </div>
          ))}
        </div>
        <div className="dash-xaxis" aria-hidden>
          {days.map((d, i) => (
            <span key={d.day}>{i % labelEvery === 0 || i === days.length - 1 ? dm(d.day) : ""}</span>
          ))}
        </div>
      </section>

      <section className="card dash-card" aria-labelledby="dash-kind-h">
        <div className="dash-head">
          <h3 id="dash-kind-h">Theo loại ý</h3>
          <span className="small muted">số khách · bấm để lọc</span>
        </div>
        <ul className="dash-bars">
          {data.byKind.map((k) => (
            <li key={k.kind}>
              <button type="button" className="dash-bar-row" onClick={() => onPickKind(k.kind)} title={`${kindLabel[k.kind]}: ${k.customers} khách, ${k.quotes} câu`}>
                <span className="dash-bar-label">{kindLabel[k.kind]}</span>
                <span className="dash-bar-track">
                  <i style={{ width: `${(k.customers / maxKind) * 100}%` }} />
                </span>
                <span className="dash-bar-val">{k.customers}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="card dash-card" aria-labelledby="dash-buy-h">
        <div className="dash-head">
          <h3 id="dash-buy-h">Tình trạng mua</h3>
          <span className="small muted">{data.totals.customers} khách có chia sẻ</span>
        </div>
        <div className="dash-stack" role="img" aria-label={buyParts.map((p) => `${p.label} ${p.n}`).join(", ")}>
          {buyParts
            .filter((p) => p.n > 0)
            .map((p) => (
              <span key={p.key} className={`dash-seg ${p.key}`} style={{ width: `${(p.n / buyTotal) * 100}%` }} title={`${p.label}: ${p.n} khách`} />
            ))}
        </div>
        <ul className="dash-legend">
          {buyParts.map((p) => (
            <li key={p.key}>
              <span className={`dash-dot ${p.key}`} aria-hidden />
              <span>{p.label}</span>
              <b>{p.n}</b>
              <span className="muted">{Math.round((p.n / buyTotal) * 100)}%</span>
            </li>
          ))}
        </ul>
        <p className="small muted">Tình trạng mua do AI đánh giá theo nội dung hội thoại.</p>
      </section>

      <section className="card dash-card dash-wide dash-table-card" aria-labelledby="dash-table-h">
        <div className="dash-head">
          <h3 id="dash-table-h">Bảng chủ đề</h3>
          <span className="small muted">{data.topics.length} chủ đề · bấm tiêu đề cột để sắp xếp, bấm một dòng để xem câu khách nói</span>
        </div>
        <div className="dash-table-wrap">
          <table className="dash-table">
            <thead>
              <tr>
                <th>Loại</th>
                {th("name", "Chủ đề")}
                {th("customers", "Số khách", true)}
                {th("quotes", "Số câu", true)}
                {th("delta", "So kỳ trước", true)}
                {th("rate", "Đã mua", true)}
                <th aria-label="Mở" />
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const delta = t.customers - t.prevCustomers;
                const rate = rateOf(t);
                const rising = t.customers >= 3 && t.customers >= t.prevCustomers * 2;
                return (
                  <tr key={t.id} onClick={() => onOpenTopic(t)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onOpenTopic(t)}>
                    <td>
                      <span className={`badge kind-${t.kind}`}>{kindLabel[t.kind]}</span>
                    </td>
                    <td className="dash-topic">
                      {t.name}
                      {rising && <span className="badge ok">Mới nổi</span>}
                    </td>
                    <td className="n">
                      <span className="dash-inline">
                        <span className="dash-inline-track">
                          <i style={{ width: `${(t.customers / maxTopic) * 100}%` }} />
                        </span>
                        <b>{t.customers}</b>
                      </span>
                    </td>
                    <td className="n">{t.quotes}</td>
                    <td className="n">
                      {delta > 0 ? <span className="dash-up">+{delta}</span> : delta < 0 ? <span className="muted">{delta}</span> : <span className="muted">0</span>}
                    </td>
                    <td className="n" title={rate === null ? "Cần ít nhất 3 khách rõ tình trạng mua" : `${t.bought}/${t.known} khách rõ tình trạng`}>
                      {rate === null ? <span className="muted">—</span> : `${Math.round(rate * 100)}%`}
                    </td>
                    <td className="dash-go">
                      <ChevronRight aria-hidden />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
