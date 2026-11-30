/**
 * Báo cáo Insight khách hàng: gom dữ liệu, dựng trang HTML để in, in ra PDF bằng Edge / Chrome chạy ngầm, và bảng Excel.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type Assessment, type BuyStatus, type InsightKind, BUY_LABEL, KIND_LABEL, anonLabel } from "./prompt.js";
import type { InsightQuote, InsightStore, TopicStat } from "./store.js";
import { type Sheet, buildXlsx } from "./xlsx.js";

export interface ReportOptions {
  from: number;
  to: number;
  kinds?: InsightKind[];
  /** true = hiện tên khách (dùng nội bộ); false = "Khách #A12", không đường dẫn hội thoại. */
  names: boolean;
  /** Gốc đường dẫn mở hội thoại trong app, VD http://127.0.0.1:3000 */
  appUrl: string;
}

export interface ReportQuote extends InsightQuote {
  customer: string;
  stage: string;
}

export interface ReportData {
  accountName: string;
  range: string;
  createdAt: number;
  totals: { customers: number; quotes: number; bought: number; notBought: number };
  topics: (TopicStat & { quotesList: ReportQuote[]; note: string })[];
  assessment: Assessment | null;
  assessedAt: number;
  names: boolean;
  appUrl: string;
}

const dfmt = (ms: number, time = false) =>
  new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(time ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(ms);

export const rangeLabel = (from: number, to: number) => `${dfmt(from)} – ${dfmt(to - 1)}`;

export function buildReport(
  store: InsightStore,
  accountId: number,
  o: ReportOptions,
  look: { accountName: string; customerName(threadId: string): string; stage(threadId: string): string },
): ReportData {
  const f = { from: o.from, to: o.to, kinds: o.kinds };
  const saved = store.report<Assessment>(accountId, o.from, o.to);
  const who = (t: string) => (o.names ? look.customerName(t) || anonLabel(t) : anonLabel(t));
  const topics = store.topicStats(accountId, f).map((t) => ({
    ...t,
    quotesList: store.quotes(accountId, { ...f, topicId: t.id }).map((q) => ({ ...q, customer: who(q.threadId), stage: look.stage(q.threadId) })),
    note: saved?.data.topicNotes?.[t.id] ?? "",
  }));
  return {
    accountName: look.accountName,
    range: rangeLabel(o.from, o.to),
    createdAt: Date.now(),
    totals: store.totals(accountId, f),
    topics,
    assessment: saved?.data ?? null,
    assessedAt: saved?.createdAt ?? 0,
    names: o.names,
    appUrl: o.appUrl,
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const trend = (t: TopicStat) => {
  if (!t.prevCustomers) return t.customers >= 3 ? "Mới nổi" : "Mới";
  const d = t.customers - t.prevCustomers;
  if (t.customers >= 3 && t.customers >= t.prevCustomers * 2) return `Mới nổi (kỳ trước ${t.prevCustomers})`;
  return d > 0 ? `Tăng ${d} (kỳ trước ${t.prevCustomers})` : d < 0 ? `Giảm ${-d} (kỳ trước ${t.prevCustomers})` : `Như kỳ trước`;
};
const rate = (t: TopicStat) => (t.known >= 3 ? `${Math.round((t.bought / t.known) * 100)}% đã mua (${t.bought}/${t.known} khách rõ tình trạng)` : "");

/** Trang HTML của báo cáo (in thành PDF). */
export function reportHtml(r: ReportData): string {
  const a = r.assessment;
  const kinds = [...new Set(r.topics.map((t) => t.kind))] as InsightKind[];
  const list = (xs: string[]) => (xs.length ? `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
  const overview = a
    ? `<section class="ai">
  <h2>Đánh giá tổng hợp của AI</h2>
  <p class="ai-note">Phần này là nhận định của AI dựa trên số liệu và câu nói của khách bên dưới${r.assessedAt ? `, tạo lúc ${dfmt(r.assessedAt, true)}` : ""}. Đọc kèm câu nguyên văn để kiểm chứng.</p>
  ${a.overview ? `<h3>Bức tranh chung</h3><p>${esc(a.overview)}</p>` : ""}
  ${a.insights.length ? `<h3>Insight chính</h3>${list(a.insights)}` : ""}
  ${a.concerns.length ? `<h3>Điểm đáng lo, mâu thuẫn</h3>${list(a.concerns)}` : ""}
  ${a.buyVsLeft ? `<h3>Khách đã mua và khách chưa mua</h3><p>${esc(a.buyVsLeft)}</p>` : ""}
  ${a.actions.length ? `<h3>Đề xuất hành động</h3>${list(a.actions)}` : ""}
</section>`
    : `<section class="ai"><h2>Đánh giá tổng hợp của AI</h2><p class="ai-note">Chưa có đánh giá cho khoảng thời gian này. Bấm "Tạo đánh giá của AI" trên trang Insight rồi xuất lại.</p></section>`;

  const table = `<table class="sum"><thead><tr><th>Loại</th><th>Chủ đề</th><th class="n">Số khách</th><th>Xu hướng</th><th>Đã mua</th></tr></thead><tbody>${r.topics
    .slice(0, 40)
    .map(
      (t) =>
        `<tr><td>${KIND_LABEL[t.kind]}</td><td>${esc(t.name)}</td><td class="n">${t.customers}</td><td>${esc(trend(t))}</td><td>${t.known >= 3 ? `${Math.round((t.bought / t.known) * 100)}%` : "—"}</td></tr>`,
    )
    .join("")}</tbody></table>`;

  const details = kinds
    .map((k) => {
      const ts = r.topics.filter((t) => t.kind === k);
      return `<section class="kind"><h2>${KIND_LABEL[k]}</h2>${ts
        .map(
          (t) => `<article class="topic">
  <h3>${esc(t.name)} <span class="meta">${t.customers} khách · ${t.quotes} câu · ${esc(trend(t))}${rate(t) ? ` · ${esc(rate(t))}` : ""}</span></h3>
  ${t.note ? `<p class="note"><b>AI nhận xét:</b> ${esc(t.note)}</p>` : ""}
  <ol class="quotes">${t.quotesList
    .map(
      (q) =>
        `<li><q>${esc(q.quote)}</q><div class="by">${esc(q.customer)} · ${dfmt(q.saidAt)}${q.stage ? ` · ${esc(q.stage)}` : ""} · ${BUY_LABEL[q.buy as BuyStatus]}</div></li>`,
    )
    .join("")}</ol>
</article>`,
        )
        .join("")}</section>`;
    })
    .join("");

  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Insight khách hàng ${esc(r.range)}</title>
<style>
@page { size: A4; margin: 16mm 14mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", "Be Vietnam Pro", Arial, sans-serif; color: #1f2937; font-size: 10.5pt; line-height: 1.5; margin: 0; }
h1 { font-size: 20pt; margin: 0 0 4px; color: #0f172a; }
h2 { font-size: 14pt; margin: 22px 0 8px; color: #0f172a; border-bottom: 2px solid #e5e7eb; padding-bottom: 4px; }
h3 { font-size: 11.5pt; margin: 14px 0 6px; color: #111827; }
.sub { color: #6b7280; margin: 0 0 14px; }
.kpis { display: flex; gap: 10px; margin: 12px 0; }
.kpi { flex: 1; border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 10px; }
.kpi b { display: block; font-size: 16pt; color: #0f172a; }
.kpi span { color: #6b7280; font-size: 9pt; }
.ai { background: #f5f8ff; border: 1px solid #dbe4ff; border-radius: 10px; padding: 4px 16px 10px; }
.ai h2 { border: 0; }
.ai-note { color: #4b5563; font-size: 9pt; font-style: italic; }
ul { margin: 4px 0 8px 18px; padding: 0; }
li { margin: 3px 0; }
table.sum { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
table.sum th, table.sum td { border-bottom: 1px solid #e5e7eb; padding: 5px 6px; text-align: left; vertical-align: top; }
table.sum th { background: #f3f4f6; }
td.n, th.n { text-align: right; }
.topic { break-inside: auto; margin-bottom: 12px; }
.topic h3 { break-after: avoid; }
.meta { font-weight: 400; color: #6b7280; font-size: 9pt; }
.note { background: #f9fafb; border-left: 3px solid #93c5fd; padding: 6px 10px; margin: 4px 0 8px; }
ol.quotes { margin: 0 0 0 20px; padding: 0; }
ol.quotes li { margin: 0 0 7px; break-inside: avoid; }
q { quotes: "“" "”"; color: #111827; }
.by { color: #6b7280; font-size: 8.5pt; }
.foot { margin-top: 24px; color: #9ca3af; font-size: 8.5pt; }
</style></head><body>
<h1>Insight khách hàng</h1>
<p class="sub">${esc(r.accountName)} · ${esc(r.range)} · xuất lúc ${dfmt(r.createdAt, true)}${r.names ? "" : " · đã ẩn tên khách"}</p>
<div class="kpis">
  <div class="kpi"><b>${r.totals.customers}</b><span>khách có chia sẻ</span></div>
  <div class="kpi"><b>${r.totals.quotes}</b><span>câu nói được ghi lại</span></div>
  <div class="kpi"><b>${r.totals.bought}</b><span>khách đã mua</span></div>
  <div class="kpi"><b>${r.totals.notBought}</b><span>khách chưa mua</span></div>
</div>
${overview}
<h2>Các chủ đề lớn nhất</h2>
${table}
${details}
<p class="foot">Câu trong ngoặc kép là nguyên văn tin nhắn của khách, app chép thẳng từ hội thoại đã lưu và đối chiếu với tin gốc. Tình trạng mua do AI đánh giá theo hội thoại.</p>
</body></html>`;
}

/** Bảng Excel: mỗi dòng một câu khách nói + trang tổng chủ đề. */
export function reportXlsx(r: ReportData): Buffer {
  const quotes: Sheet = {
    name: "Câu khách nói",
    widths: r.names ? [12, 22, 16, 10, 16, 28, 70, 40, 40] : [12, 16, 16, 10, 16, 28, 70, 40],
    rows: [
      ["Ngày", "Khách", "Giai đoạn", "Đã mua?", "Loại ý", "Chủ đề", "Câu nguyên văn", "AI diễn giải", ...(r.names ? ["Mở hội thoại"] : [])],
      ...r.topics.flatMap((t) =>
        t.quotesList.map((q) => [
          dfmt(q.saidAt),
          q.customer,
          q.stage,
          BUY_LABEL[q.buy as BuyStatus],
          KIND_LABEL[q.kind],
          q.topic,
          q.quote,
          q.idea,
          ...(r.names ? [`${r.appUrl}/?trang=hop&hoi=${encodeURIComponent(q.threadId)}`] : []),
        ]),
      ),
    ],
  };
  const topics: Sheet = {
    name: "Chủ đề",
    widths: [16, 34, 10, 10, 26, 14, 60],
    rows: [
      ["Loại", "Chủ đề", "Số khách", "Số câu", "Xu hướng", "Tỉ lệ đã mua", "AI nhận xét"],
      ...r.topics.map((t) => [KIND_LABEL[t.kind], t.name, t.customers, t.quotes, trend(t), t.known >= 3 ? `${Math.round((t.bought / t.known) * 100)}%` : "", t.note]),
    ],
  };
  const sheets = [quotes, topics];
  const a = r.assessment;
  if (a) {
    sheets.push({
      name: "Đánh giá AI",
      widths: [26, 100],
      rows: [
        ["Mục", "Nội dung (nhận định của AI)"],
        ["Bức tranh chung", a.overview],
        ...a.insights.map((x, i) => [`Insight ${i + 1}`, x]),
        ...a.concerns.map((x, i) => [`Điểm đáng lo ${i + 1}`, x]),
        ["Đã mua và chưa mua", a.buyVsLeft],
        ...a.actions.map((x, i) => [`Đề xuất ${i + 1}`, x]),
      ],
    });
  }
  return buildXlsx(sheets);
}

/** Edge / Chrome trên máy để in PDF (Windows có sẵn Edge). */
export function findBrowser(): string | null {
  const env = process.env;
  const cands = [
    env.TRO_LY_BROWSER,
    env["PROGRAMFILES(X86)"] && path.join(env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe"),
    env.PROGRAMFILES && path.join(env.PROGRAMFILES, "Microsoft/Edge/Application/msedge.exe"),
    env.PROGRAMFILES && path.join(env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
    env["PROGRAMFILES(X86)"] && path.join(env["PROGRAMFILES(X86)"], "Google/Chrome/Application/chrome.exe"),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
  ].filter(Boolean) as string[];
  return cands.find((p) => fs.existsSync(p)) ?? null;
}

/** In trang HTML ra PDF bằng trình duyệt chạy ngầm (hồ sơ trình duyệt riêng, không đụng trình duyệt đang mở). */
export async function htmlToPdf(html: string, timeoutMs = 90_000): Promise<Buffer> {
  const browser = findBrowser();
  if (!browser) throw new Error("Không tìm thấy Edge hoặc Chrome trên máy để in PDF");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tro-ly-insight-"));
  const htmlFile = path.join(dir, "bao-cao.html");
  const pdfFile = path.join(dir, "bao-cao.pdf");
  fs.writeFileSync(htmlFile, html, "utf8");
  try {
    await new Promise<void>((resolve, reject) => {
      const p = spawn(
        browser,
        [
          "--headless=new",
          "--disable-gpu",
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-extensions",
          `--user-data-dir=${path.join(dir, "profile")}`,
          "--no-pdf-header-footer",
          `--print-to-pdf=${pdfFile}`,
          `file:///${htmlFile.replace(/\\/g, "/")}`,
        ],
        { stdio: "ignore", windowsHide: true },
      );
      const t = setTimeout(() => {
        p.kill();
        reject(new Error("In PDF quá lâu"));
      }, timeoutMs);
      p.on("error", (e) => {
        clearTimeout(t);
        reject(e);
      });
      p.on("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
    if (!fs.existsSync(pdfFile) || fs.statSync(pdfFile).size === 0) throw new Error("Trình duyệt không in được PDF");
    return fs.readFileSync(pdfFile);
  } finally {
    // Trình duyệt có thể còn giữ file vài giây sau khi thoát: xoá không được thì để Windows dọn thư mục tạm.
    setTimeout(() => fs.rm(dir, { recursive: true, force: true }, () => undefined), 5_000).unref();
  }
}
