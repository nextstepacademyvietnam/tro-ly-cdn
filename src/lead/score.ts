/**
 * Chấm điểm tiềm năng khách — phần thuần (không đụng DB) để test được.
 *
 * Mỗi tín hiệu tính một lần, cộng điểm theo thang chủ đặt. Tổng điểm (giảm dần khi khách im lâu) ra mức:
 * Chưa tiềm năng → Tiềm năng → Rất tiềm năng → Sẵn sàng mua. "Đã mua" và "Không phù hợp" là trạng thái, không tính điểm.
 */

export const LEAD_SIGNALS = [
  "noi_dau",
  "mong_muon",
  "hoi_mua",
  "hoi_thanh_toan",
  "tra_loi",
  "tuong_tac",
  "xem_video",
  "khao_sat",
  "workshop",
  "ly_do_chua_mua",
] as const;
export type LeadSignal = (typeof LEAD_SIGNALS)[number];
/** Trạng thái chủ đánh dấu tay (thắng mọi điểm). */
export const LEAD_STATES = ["da_mua", "khong_phu_hop"] as const;
export type LeadState = (typeof LEAD_STATES)[number];
export type LeadMark = LeadSignal | LeadState;
export const isLeadMark = (x: unknown): x is LeadMark => (LEAD_SIGNALS as readonly unknown[]).includes(x) || (LEAD_STATES as readonly unknown[]).includes(x);

export interface SignalMeta {
  label: string;
  points: number;
  /** App tự nhận ra được (từ Insight, từ khoá trong tin, lượt trả lời…). */
  auto: boolean;
  how: string;
}

export const SIGNAL_META: Record<LeadSignal, SignalMeta> = {
  noi_dau: { label: "Chia sẻ nỗi đau", points: 15, auto: true, how: "Tự nhận từ Insight" },
  mong_muon: { label: "Nói mong muốn, mục tiêu", points: 15, auto: true, how: "Tự nhận từ Insight" },
  hoi_mua: { label: "Hỏi giá, lịch học, cách đăng ký", points: 20, auto: true, how: "Tự nhận từ tin khách nhắn" },
  hoi_thanh_toan: { label: "Hỏi cách thanh toán, chuyển khoản", points: 30, auto: true, how: "Tự nhận; có tín hiệu này là Sẵn sàng mua" },
  tra_loi: { label: "Trả lời tin chăm sóc, nhiệm vụ", points: 10, auto: true, how: "Tự nhận" },
  tuong_tac: { label: "Nhắn lại nhiều ngày (3 ngày trong 2 tuần)", points: 10, auto: true, how: "Tự nhận" },
  xem_video: { label: "Đã xem video", points: 10, auto: true, how: 'Tự nhận khi khách nói "xem rồi"; hoặc tick tay' },
  khao_sat: { label: "Đã làm bài khảo sát", points: 15, auto: false, how: "Tick tay" },
  workshop: { label: "Đến workshop, Zoom", points: 20, auto: false, how: "Tick tay" },
  ly_do_chua_mua: { label: "Nêu lý do chưa mua", points: 5, auto: true, how: "Tự nhận từ Insight (khách đang cân nhắc)" },
};
export const STATE_LABEL: Record<LeadState, string> = { da_mua: "Đã mua", khong_phu_hop: "Không phù hợp" };

export const LEAD_LEVELS = ["chua", "tiem_nang", "rat", "san_sang", "da_mua", "khong_phu_hop"] as const;
export type LeadLevel = (typeof LEAD_LEVELS)[number];
export const LEVEL_LABEL: Record<LeadLevel, string> = {
  chua: "Chưa tiềm năng",
  tiem_nang: "Tiềm năng",
  rat: "Rất tiềm năng",
  san_sang: "Sẵn sàng mua",
  da_mua: "Đã mua",
  khong_phu_hop: "Không phù hợp",
};
/** Thứ bậc nóng dần (dùng để biết khách "vừa lên mức"). Đã mua / Không phù hợp không xét lên mức. */
export const LEVEL_RANK: Record<LeadLevel, number> = { chua: 0, tiem_nang: 1, rat: 2, san_sang: 3, da_mua: -1, khong_phu_hop: -1 };

export interface LeadConfig {
  points: Record<LeadSignal, number>;
  /** Điểm tối thiểu của Tiềm năng / Rất tiềm năng / Sẵn sàng mua. */
  thresholds: { tiem_nang: number; rat: number; san_sang: number };
}

export const DEFAULT_LEAD_CONFIG: LeadConfig = {
  points: Object.fromEntries(LEAD_SIGNALS.map((s) => [s, SIGNAL_META[s].points])) as Record<LeadSignal, number>,
  thresholds: { tiem_nang: 20, rat: 45, san_sang: 70 },
};

const clampInt = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

/** Đọc thang điểm đã lưu (thiếu / sai thì lấy mặc định); ngưỡng luôn tăng dần. */
export function normalizeLeadConfig(raw: unknown): LeadConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<LeadConfig>;
  const points = { ...DEFAULT_LEAD_CONFIG.points };
  for (const s of LEAD_SIGNALS) points[s] = clampInt(r.points?.[s], 0, 100, points[s]);
  const d = DEFAULT_LEAD_CONFIG.thresholds;
  const t1 = clampInt(r.thresholds?.tiem_nang, 1, 98, d.tiem_nang);
  const t2 = clampInt(r.thresholds?.rat, t1 + 1, 99, Math.max(d.rat, t1 + 1));
  const t3 = clampInt(r.thresholds?.san_sang, t2 + 1, 100, Math.max(d.san_sang, t2 + 1));
  return { points, thresholds: { tiem_nang: t1, rat: t2, san_sang: t3 } };
}

// ---------- Nhận tín hiệu trong tin khách nhắn ----------

/** Bỏ dấu, chữ thường, gộp khoảng trắng: khách gõ có dấu hay không dấu đều khớp. */
export function plain(text: string): string {
  return ` ${text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

// Chỉ bắt câu HỎI MUA / ĐÃ TRẢ TIỀN, không bắt chữ đứng riêng ("thanh toán", "chi phí", "báo giá" hay gặp khi khách kể chuyện công việc của họ).
const ASK = "(the nao|nhu the nao|nhu nao|ntn|o dau|qua dau|vao dau|bang cach nao|sao|kieu gi|so nao|cho em|cho minh|cho chi|cho anh|giup|duoc khong|duoc ko|dc ko|dc khong)";
const PATTERNS: [LeadSignal, RegExp][] = [
  [
    "hoi_thanh_toan",
    new RegExp(
      ` (so tai khoan|xin stk|stk (cua|ben|la)|cho (em|minh|chi|anh) xin stk|link thanh toan|thanh toan ${ASK}|chuyen khoan ${ASK}|chuyen khoan (luon|ngay|lien|nhe|nha|roi)|da chuyen khoan|vua chuyen khoan|da ck|ck roi|dat mua|mua (o dau|the nao|nhu the nao|nhu nao|ntn|bang cach nao|kieu gi)|lay 1 suat|lay mot suat|giu cho cho)( |$)`,
    ),
  ],
  [
    "hoi_mua",
    new RegExp(
      ` (gia bao nhieu|gia sao|gia the nao|gia nhu nao|gia ntn|xin bao gia|bao gia (cho|giup|khoa|goi)|bao nhieu tien|het bao nhieu|hoc phi|chi phi ${ASK}|chi phi bao nhieu|phi bao nhieu|muon dang ky|xin dang ky|cach dang ky|link dang ky|dang ky ${ASK}|dang ky (khoa|hoc|tham gia|luon)|lich hoc|khi nao hoc|bao gio hoc|khi nao khai giang|khai giang (khi nao|bao gio|ngay nao)|con uu dai|uu dai (khong|ko|gi)|con slot|con cho khong)( |$)`,
    ),
  ],
  ["xem_video", / ((em|minh|chi|anh|toi|da) xem roi|xem roi (a|nhe|nha|hay)|xem xong|da xem|da coi|coi xong|xem het roi|nghe xong|xem video roi)( |$)/],
];

/** Tín hiệu từ khoá trong một tin của khách. */
export function detectSignals(text: string | null | undefined): LeadSignal[] {
  if (!text) return [];
  const p = plain(text);
  return PATTERNS.filter(([, re]) => re.test(p)).map(([s]) => s);
}

// ---------- Tính điểm ----------

export interface SignalHit {
  at: number;
  /** Câu khách nói (nếu có), để chủ thấy vì sao. */
  quote?: string;
  source: "auto" | "tay";
}

export interface LeadInput {
  /** Tín hiệu app tự nhận (chưa tính chỉnh tay). */
  auto: Partial<Record<LeadSignal, SignalHit>>;
  /** Chỉnh tay: on = thêm, off = bỏ (kể cả tín hiệu tự nhận). */
  manual: Partial<Record<LeadMark, { on: boolean; at: number; by?: string }>>;
  /** Insight thấy khách đã mua. */
  boughtAuto: boolean;
  /** Tin cuối khách nhắn (0 = chưa nhắn). */
  lastInboundAt: number;
}

export interface LeadReason {
  signal: LeadSignal;
  label: string;
  points: number;
  at: number;
  quote?: string;
  source: "auto" | "tay";
}

export interface LeadResult {
  level: LeadLevel;
  score: number;
  /** Điểm trước khi giảm vì khách im lâu. */
  rawScore: number;
  /** 1 = không giảm; 0.5 / 0.25 khi khách im quá 30 / 60 ngày. */
  decay: number;
  reasons: LeadReason[];
  /** Trạng thái đang bật (tay hoặc tự nhận đã mua). */
  state: LeadState | null;
  stateSource: "auto" | "tay" | null;
}

const DAY = 86_400_000;

export function computeLead(input: LeadInput, cfg: LeadConfig, now = Date.now()): LeadResult {
  const reasons: LeadReason[] = [];
  for (const s of LEAD_SIGNALS) {
    const m = input.manual[s];
    if (m && !m.on) continue;
    const hit: SignalHit | undefined = m?.on ? { at: m.at, source: "tay", quote: input.auto[s]?.quote } : input.auto[s];
    if (!hit) continue;
    reasons.push({ signal: s, label: SIGNAL_META[s].label, points: cfg.points[s], at: hit.at, quote: hit.quote, source: hit.source });
  }
  reasons.sort((a, b) => b.at - a.at);
  const rawScore = reasons.reduce((n, r) => n + r.points, 0);
  const silent = input.lastInboundAt ? now - input.lastInboundAt : 0;
  const decay = silent > 60 * DAY ? 0.25 : silent > 30 * DAY ? 0.5 : 1;
  const score = Math.min(100, Math.round(rawScore * decay));

  let state: LeadState | null = null;
  let stateSource: LeadResult["stateSource"] = null;
  if (input.manual.khong_phu_hop?.on) (state = "khong_phu_hop"), (stateSource = "tay");
  else if (input.manual.da_mua?.on) (state = "da_mua"), (stateSource = "tay");
  else if (input.boughtAuto && input.manual.da_mua?.on !== false) (state = "da_mua"), (stateSource = "auto");

  const t = cfg.thresholds;
  const pay = reasons.some((r) => r.signal === "hoi_thanh_toan") && decay === 1;
  const level: LeadLevel =
    state ?? (pay || score >= t.san_sang ? "san_sang" : score >= t.rat ? "rat" : score >= t.tiem_nang ? "tiem_nang" : "chua");
  return { level, score, rawScore, decay, reasons, state, stateSource };
}
