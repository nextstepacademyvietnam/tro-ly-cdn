/**
 * Insight khách hàng — phần thuần: các loại ý, lời dặn AI, đọc kết quả, đối chiếu câu trích với tin nhắn gốc.
 * Không đụng DB hay Zalo để test được.
 *
 * Nguyên tắc: câu trích trong báo cáo luôn là CHỮ CỦA KHÁCH lấy từ tin nhắn đã lưu. AI chỉ chỉ ra tin nào và đoạn nào;
 * đoạn AI đưa không có thật trong tin của khách thì bị loại.
 */

export const INSIGHT_KINDS = ["noi_dau", "mong_muon", "ly_do_chua_mua", "cau_hoi", "khen", "che", "doi_thu"] as const;
export type InsightKind = (typeof INSIGHT_KINDS)[number];

export const KIND_LABEL: Record<InsightKind, string> = {
  noi_dau: "Nỗi đau",
  mong_muon: "Mong muốn",
  ly_do_chua_mua: "Lý do chưa mua",
  cau_hoi: "Câu hỏi hay gặp",
  khen: "Khen",
  che: "Chê, phàn nàn",
  doi_thu: "Đối thủ được nhắc",
};

export const BUY_STATUSES = ["da_mua", "chua_mua", "khong_ro"] as const;
export type BuyStatus = (typeof BUY_STATUSES)[number];
export const BUY_LABEL: Record<BuyStatus, string> = { da_mua: "Đã mua", chua_mua: "Chưa mua", khong_ro: "Chưa rõ" };

export interface ScanMessage {
  id: number;
  direction: "in" | "out";
  source: string;
  text: string | null;
  kind: string;
  created_at: number;
}

export interface ExtractedItem {
  kind: InsightKind;
  topic: string;
  idea: string;
  messageId: number;
  /** Đúng chữ của khách, lấy từ tin nhắn gốc (đã gộp khoảng trắng). */
  quote: string;
  saidAt: number;
}

const hm = (ms: number) =>
  new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(ms);

/** Gộp khoảng trắng, bỏ ngoặc kép bao ngoài. */
export const squash = (s: string) =>
  s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“”'‘’«»]+|["“”'‘’«»]+$/g, "")
    .trim();

/** Chuẩn hoá tên chủ đề để gộp chủ đề trùng: chữ thường, bỏ dấu câu, gộp khoảng trắng. */
export const normTopic = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[.,;:!?"“”'‘’()[\]{}…\-–—/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Tin của khách có chữ để phân tích (bỏ sticker, ảnh không chữ…). */
export const readable = (m: ScanMessage) => m.direction === "in" && Boolean(m.text?.trim());

/**
 * Bản ghi hội thoại cho AI: tin của khách mang mã [#id] để AI chỉ đúng tin; tin bên mình không có mã (không trích).
 * `fromAt`: tin trước mốc này chỉ để hiểu ngữ cảnh, không ghi ý.
 */
export function scanTranscript(messages: ScanMessage[], customerName: string, fromAt: number): string {
  const lines: string[] = [];
  let marked = false;
  for (const m of messages) {
    if (!marked && m.created_at > fromAt && fromAt > 0) {
      lines.push("----- TIN MỚI (chỉ ghi ý từ phần dưới đây) -----");
      marked = true;
    }
    const body = (m.text?.trim() || `[${m.kind}]`).slice(0, 2000);
    if (m.direction === "in") lines.push(`[#${m.id}] [${hm(m.created_at)}] ${customerName || "Khách"}: ${body}`);
    else lines.push(`[${hm(m.created_at)}] ${m.source === "ai" ? "Trợ lý" : "Bên mình"}: ${body}`);
  }
  return lines.join("\n");
}

/** Lời dặn AI ghi ý từ một hội thoại. `topics`: chủ đề đã có theo loại (để dùng lại đúng tên, không đẻ chủ đề trùng). */
export function extractSystemPrompt(o: { ownerName: string; topics: Partial<Record<InsightKind, string[]>> }): string {
  const known = INSIGHT_KINDS.map((k) => {
    const list = o.topics[k] ?? [];
    return list.length ? `- ${k}: ${list.map((t) => `"${t}"`).join(", ")}` : "";
  })
    .filter(Boolean)
    .join("\n");
  return `Bạn là chuyên viên nghiên cứu khách hàng của ${o.ownerName}. Đọc hội thoại Zalo giữa một khách và bên mình,
ghi lại những gì KHÁCH chia sẻ để hiểu khách (insight). KHÔNG trả lời khách.

Mỗi ý là một thẻ:
<y loai="LOẠI" chu_de="tên chủ đề ngắn" tin="MÃ_TIN" y="diễn giải ý trong 1 câu">đoạn trích NGUYÊN VĂN từ tin đó</y>

LOẠI là một trong:
- noi_dau: khó khăn, nỗi đau, vấn đề khách đang gặp
- mong_muon: điều khách muốn đạt được, kỳ vọng
- ly_do_chua_mua: lý do khách chần chừ, chưa mua, từ chối (giá, thời gian, chưa tin, phải hỏi người khác…)
- cau_hoi: câu hỏi khách hỏi về sản phẩm, dịch vụ, cách học, cách làm
- khen: lời khen về sản phẩm, dịch vụ, người tư vấn
- che: lời chê, phàn nàn, không hài lòng
- doi_thu: khách nhắc tới bên khác, khoá khác, sản phẩm khác để so sánh

Luật bắt buộc:
- "tin" là số trong [#số] ở đầu tin của khách. Chỉ trích tin của khách, không trích tin bên mình.
- Đoạn trích phải CHÉP Y NGUYÊN chữ trong tin đó (giữ cả lỗi chính tả, viết tắt, tiếng lóng), không sửa, không tóm tắt,
  không ghép hai tin. Trích đúng phần nói lên ý, có thể là cả tin.
- Chỉ ghi ý từ phần TIN MỚI (nếu có dòng đánh dấu). Phần trên chỉ để hiểu ngữ cảnh.
- Bỏ qua chào hỏi, cảm ơn, "ok", "dạ", tin không nói lên điều gì về khách.
- "chu_de" ngắn 2–7 chữ, khái quát để nhiều khách dùng chung (VD "Không có thời gian học", "Giá cao so với thu nhập").
  Nếu ý khớp một chủ đề đã có dưới đây thì DÙNG ĐÚNG tên đó.
- Không có ý nào đáng ghi thì không viết thẻ <y> nào.
- Hội thoại không phải với khách hàng (đồng nghiệp, người nhà, bạn bè, việc nội bộ, đối tác giao việc) thì không ghi ý nào.

Cuối cùng ghi tình trạng mua của khách theo toàn bộ hội thoại:
<mua>da_mua | chua_mua | khong_ro</mua>
(da_mua = khách đã chuyển khoản, đã đăng ký, đã là học viên/khách hàng; chua_mua = đã được tư vấn nhưng chưa mua; khong_ro = chưa đủ thông tin)

Không viết gì ngoài các thẻ.
${known ? `\nChủ đề đã có (dùng lại đúng tên khi khớp):\n${known}\n` : ""}`;
}

export function extractUserPrompt(o: { today: string; customerName: string; transcript: string }): string {
  return `Hôm nay: ${o.today}
Khách: ${o.customerName || "(không rõ tên)"}

Hội thoại:
${o.transcript}`;
}

const attr = (tagSrc: string, key: string): string => {
  const m = tagSrc.match(new RegExp(`${key}\\s*=\\s*"([^"]*)"`, "i"));
  return m ? m[1]!.trim() : "";
};

/**
 * Tìm `quote` trong `text` (bỏ qua khác biệt khoảng trắng, hoa thường). Có thì trả đúng đoạn chữ gốc, không có thì null.
 */
export function findQuote(text: string, quote: string): string | null {
  const src = squash(text);
  const q = squash(quote);
  if (q.length < 2) return null;
  const at = src.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return null;
  return src.slice(at, at + q.length);
}

/**
 * Đọc kết quả AI, đối chiếu từng câu trích với tin nhắn của khách. Câu trích không có thật thì bỏ.
 * `messages`: chỉ các tin được phép trích (tin mới của khách).
 */
export function parseExtraction(raw: string, messages: ScanMessage[]): { items: ExtractedItem[]; buy: BuyStatus | null; dropped: number } {
  const byId = new Map(messages.filter(readable).map((m) => [m.id, m]));
  const items: ExtractedItem[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const m of raw.matchAll(/<y\b([^>]*)>([\s\S]*?)<\/y>/gi)) {
    const head = m[1] ?? "";
    const kind = attr(head, "loai") as InsightKind;
    const topic = squash(attr(head, "chu_de")).slice(0, 80);
    const idea = squash(attr(head, "y")).slice(0, 300);
    const body = m[2] ?? "";
    if (!INSIGHT_KINDS.includes(kind) || !topic) {
      dropped++;
      continue;
    }
    const wanted = Number.parseInt(attr(head, "tin").replace(/^#/, ""), 10);
    // Đúng tin AI chỉ trước, không thấy thì dò các tin mới khác của khách (AI hay ghi nhầm mã).
    const order = [byId.get(wanted), ...[...byId.values()].filter((x) => x.id !== wanted)].filter(Boolean) as ScanMessage[];
    let hit: { msg: ScanMessage; quote: string } | null = null;
    for (const msg of order) {
      const q = findQuote(msg.text ?? "", body);
      if (q) {
        hit = { msg, quote: q };
        break;
      }
    }
    if (!hit) {
      dropped++;
      continue;
    }
    const key = `${kind}|${hit.msg.id}|${hit.quote.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ kind, topic, idea, messageId: hit.msg.id, quote: hit.quote.slice(0, 1000), saidAt: hit.msg.created_at });
  }
  const b = (raw.match(/<mua>\s*([a-z_]+)\s*<\/mua>/i)?.[1] ?? "").toLowerCase() as BuyStatus;
  return { items, buy: BUY_STATUSES.includes(b) ? b : null, dropped };
}

// ---------- Đánh giá tổng hợp ----------

export interface AssessTopicInput {
  id: number;
  kind: InsightKind;
  name: string;
  customers: number;
  prevCustomers: number;
  boughtRate: number | null;
  quotes: string[];
}

export interface Assessment {
  overview: string;
  insights: string[];
  concerns: string[];
  buyVsLeft: string;
  actions: string[];
  topicNotes: Record<number, string>;
}

export function assessSystemPrompt(ownerName: string): string {
  return `Bạn là chuyên gia nghiên cứu khách hàng và tư vấn kinh doanh cho ${ownerName}.
Dưới đây là số liệu và câu nói NGUYÊN VĂN của khách hàng trong một khoảng thời gian, đã gom theo chủ đề.
Hãy viết đánh giá tổng hợp bằng tiếng Việt, thẳng thắn, cụ thể, có căn cứ là số khách và câu khách nói.
Không bịa số liệu ngoài dữ liệu đã cho. Khi nêu căn cứ, ghi số khách (VD "37 khách").

Trả về ĐÚNG các thẻ sau, không viết gì ngoài thẻ:
<buc_tranh>3–6 câu: khách kỳ này là ai, đang gặp vấn đề gì, muốn gì</buc_tranh>
<insight>một insight quan trọng kèm căn cứ (lặp lại thẻ này cho 3–5 insight)</insight>
<diem_lo>một điểm đáng lo hoặc mâu thuẫn (lặp lại 1–3 thẻ)</diem_lo>
<mua_vs_bo>2–4 câu so sánh khách đã mua và khách chưa mua: lý do nào làm mất đơn nhiều nhất (nếu đủ dữ liệu)</mua_vs_bo>
<de_xuat>một việc nên làm cụ thể: chỉnh offer, câu trả lời nên thêm cho bot, chủ đề content (lặp lại 3–6 thẻ)</de_xuat>
<nhan_xet chu_de="MÃ">2–3 câu nhận xét về chủ đề này (viết cho các chủ đề lớn nhất, mỗi chủ đề một thẻ)</nhan_xet>`;
}

export function assessUserPrompt(o: { range: string; totals: string; topics: AssessTopicInput[] }): string {
  const blocks = o.topics.map((t) => {
    const trend = t.prevCustomers ? ` (kỳ trước ${t.prevCustomers})` : " (kỳ trước 0)";
    const rate = t.boughtRate === null ? "" : ` · trong số khách nhắc chủ đề này đã rõ tình trạng, ${Math.round(t.boughtRate * 100)}% đã mua`;
    return `[MÃ ${t.id}] ${KIND_LABEL[t.kind]} — "${t.name}": ${t.customers} khách${trend}${rate}
${t.quotes.map((q) => `  • "${q}"`).join("\n")}`;
  });
  return `Khoảng thời gian: ${o.range}
${o.totals}

Các chủ đề (xếp theo số khách):
${blocks.join("\n\n")}`;
}

const tags = (raw: string, name: string): string[] =>
  [...raw.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "gi"))].map((m) => m[1]!.trim()).filter(Boolean);

export function parseAssessment(raw: string): Assessment {
  const topicNotes: Record<number, string> = {};
  for (const m of raw.matchAll(/<nhan_xet\s[^>]*chu_de\s*=\s*"#?(\d+)"[^>]*>([\s\S]*?)<\/nhan_xet>/gi)) {
    const t = m[2]!.trim();
    if (t) topicNotes[Number(m[1])] = t;
  }
  return {
    overview: tags(raw, "buc_tranh")[0] ?? "",
    insights: tags(raw, "insight"),
    concerns: tags(raw, "diem_lo"),
    buyVsLeft: tags(raw, "mua_vs_bo")[0] ?? "",
    actions: tags(raw, "de_xuat"),
    topicNotes,
  };
}

/** Mã ẩn danh ổn định cho khách: "Khách #K3F". */
export function anonLabel(threadId: string): string {
  let h = 2166136261;
  for (const ch of threadId) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `Khách #${h.toString(36).toUpperCase().slice(-4).padStart(4, "0")}`;
}
