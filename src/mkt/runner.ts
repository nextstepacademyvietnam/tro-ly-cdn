import { addDays, vnDay } from "./dates.js";
import { GraphError, fbPull } from "./connectors/facebook.js";
import { GoogleError, ytPull } from "./connectors/youtube.js";
import { TikTokError, type TtSecret, ttPull } from "./connectors/tiktok.js";
import { DEFAULT_RULES, type LeadRules, PancakeError, pancakePull } from "./connectors/pancake.js";
import type { MktKind, MktStore } from "./store.js";

/**
 * Lần nối đầu lấy lùi bao nhiêu ngày; các lần sau lấy lại 30 ngày gần nhất để số của bài cũ (lượt xem, bình luận) còn cập nhật.
 * Máy tắt lâu hơn thế thì lấy từ trước lần lấy cuối, để không bỏ trống ngày nào.
 */
const BACKFILL_DAYS = 120;
const RECENT_DAYS: Partial<Record<MktKind, number>> = { facebook: 30, youtube: 30, tiktok: 30, pancake: 30 };
/** Lấy chồng lên lần lấy cuối mấy ngày: Meta còn sửa số, YouTube trễ ~3 ngày. */
const OVERLAP_DAYS = 7;
const DAILY_HOUR = 6;
/** Lấy hỏng hoặc thiếu vì nền tảng trục trặc thì thử lại sau chừng này. */
const RETRY_MS = 60 * 60_000;
const RECONNECT = "Khoá đăng nhập hết hạn hoặc mất quyền — bấm Nối lại";
const CHECK_EVERY_MS = 10 * 60_000;

interface Opts {
  fetch?: typeof fetch;
  /** Báo vào chuông (lỗi kết nối). */
  notify?: (text: string) => void;
  log?: (msg: string, extra?: object) => void;
  now?: () => number;
}

/** Lấy số các nền tảng đã nối: tự chạy mỗi sáng 06:00 (giờ máy), và khi người dùng bấm Làm mới. */
export class MktRunner {
  private readonly running = new Map<MktKind, Promise<void>>();
  private timer: NodeJS.Timeout | null = null;
  private lastAutoDay = "";

  constructor(
    private readonly store: MktStore,
    private readonly o: Opts = {},
  ) {}

  private now() {
    return this.o.now?.() ?? Date.now();
  }

  isRunning(kind: MktKind) {
    return this.running.has(kind);
  }

  /** Lấy số một nền tảng; đang chạy thì trả về lượt đang chạy. */
  pull(kind: MktKind): Promise<void> {
    const cur = this.running.get(kind);
    if (cur) return cur;
    const p = this.doPull(kind).finally(() => this.running.delete(kind));
    this.running.set(kind, p);
    return p;
  }

  async pullAll() {
    for (const c of this.store.connections()) if (c.hasSecret && c.status !== "off") await this.pull(c.kind).catch(() => undefined);
  }

  /** Thử lại các nền tảng lượt trước lấy hỏng hoặc lấy thiếu (trừ khi phải đăng nhập lại), mỗi giờ một lần. */
  async retryFailed() {
    for (const c of this.store.connections()) {
      if (!c.hasSecret || c.status === "off" || !c.error || c.error === RECONNECT) continue;
      if (this.now() - (this.store.runs(c.kind, 1)[0]?.at ?? 0) < RETRY_MS) continue;
      await this.pull(c.kind).catch(() => undefined);
    }
  }

  private async doPull(kind: MktKind) {
    const conn = this.store.connection(kind);
    const today = vnDay(this.now());
    const oldest = addDays(today, -BACKFILL_DAYS);
    const recent = addDays(today, -(RECENT_DAYS[kind] ?? 30));
    const beforeLast = addDays(vnDay(conn.pulledAt), -OVERLAP_DAYS);
    const wanted = beforeLast < recent ? beforeLast : recent;
    const since = conn.pulledAt && wanted > oldest ? wanted : oldest;
    const f = this.o.fetch ?? fetch;
    try {
      if (kind === "facebook") {
        const s = this.store.secret<{ pageId?: string; pageToken?: string }>("facebook");
        if (!s?.pageId || !s.pageToken) throw new Error("Chưa chọn trang Facebook");
        const r = await fbPull(f, { id: s.pageId, token: s.pageToken }, since, today);
        for (const [metric, rows] of Object.entries(r.daily)) this.store.putDaily("facebook", metric, rows, this.now(), { keepOverZero: ["views", "engagement", "page_views"].includes(metric) });
        this.store.upsertPosts(r.posts, this.now());
        const warn = r.missing.length ? `Facebook đang lỗi phần ${r.missing.join(", ")} (lỗi phía Meta, không phải do kết nối). Các số khác vẫn cập nhật, phần lỗi giữ số cũ. App tự thử lại mỗi giờ.` : "";
        this.store.save("facebook", {
          status: "ok",
          error: warn, // nối vẫn tốt, chỉ thiếu một phần số
          meta: { ...conn.meta, missing: r.missing },
          label: r.pageName || conn.label,
          pulledAt: this.now(),
          dataUntil: r.dataUntil > conn.dataUntil ? r.dataUntil : conn.dataUntil || r.dataUntil,
        });
        this.store.addRun("facebook", true, `Lấy ${r.posts.length} bài, số từ ${since}${r.missing.length ? `. Thiếu ${r.missing.join(", ")} vì Meta đang lỗi` : ""}`, this.now());
        return;
      }
      if (kind === "youtube") {
        const s = this.store.secret<{ clientId?: string; clientSecret?: string; refreshToken?: string }>("youtube");
        if (!s?.clientId || !s.clientSecret || !s.refreshToken) throw new Error("Chưa đăng nhập Google của chủ kênh");
        const r = await ytPull(f, { clientId: s.clientId, clientSecret: s.clientSecret }, s.refreshToken, since, today);
        for (const [metric, rows] of Object.entries(r.daily)) this.store.putDaily("youtube", metric, rows, this.now());
        this.store.upsertPosts(r.posts, this.now());
        this.store.save("youtube", {
          status: "ok",
          error: "",
          label: r.channelTitle || conn.label,
          meta: { ...conn.meta, channelId: r.channelId, channelTitle: r.channelTitle },
          pulledAt: this.now(),
          dataUntil: r.dataUntil > conn.dataUntil ? r.dataUntil : conn.dataUntil || r.dataUntil,
        });
        this.store.addRun("youtube", true, `Lấy ${r.posts.length} video, số từ ${since}${r.dataUntil ? `, YouTube có số tới ${r.dataUntil}` : ""}`, this.now());
        return;
      }
      if (kind === "tiktok") {
        const s = this.store.secret<TtSecret>("tiktok");
        if (!s?.refreshToken) throw new Error("Chưa đăng nhập TikTok");
        const r = await ttPull(f, s, (secret) => this.store.save("tiktok", { secret: { ...secret } }), since, this.now());
        for (const [metric, rows] of Object.entries(r.daily)) this.store.putDaily("tiktok", metric, rows, this.now());
        this.store.upsertPosts(r.posts, this.now());
        this.store.save("tiktok", {
          status: "ok",
          error: "",
          label: r.name || conn.label,
          pulledAt: this.now(),
          dataUntil: r.dataUntil > conn.dataUntil ? r.dataUntil : conn.dataUntil,
        });
        this.store.addRun("tiktok", true, `Lấy ${r.posts.length} video, số từ ${since}${r.dataUntil ? `, TikTok có số tới ${r.dataUntil}` : ""}`, this.now());
        return;
      }
      if (kind === "pancake") {
        const s = this.store.secret<{ apiKey?: string; shopId?: string }>("pancake");
        if (!s?.apiKey || !s.shopId) throw new Error("Chưa nhập API key và Shop ID của Pancake");
        const rules = (conn.meta.rules as LeadRules | undefined) ?? DEFAULT_RULES;
        const r = await pancakePull(f, { apiKey: s.apiKey, shopId: s.shopId }, rules, since, today);
        for (const [metric, rows] of Object.entries(r.daily)) this.store.putDaily("pancake", metric, rows, this.now());
        this.store.save("pancake", { status: "ok", error: "", pulledAt: this.now(), dataUntil: r.dataUntil });
        this.store.addRun("pancake", true, `Đọc ${r.rows} bản ghi, số từ ${since}`, this.now());
        return;
      }
      throw new Error("Nền tảng này chưa hỗ trợ trong bản này");
    } catch (err) {
      const needsLogin = (err instanceof GraphError || err instanceof GoogleError || err instanceof TikTokError || err instanceof PancakeError) && err.needsReconnect;
      const message = needsLogin ? RECONNECT : `Không lấy được số: ${(err as Error).message}`;
      const wasOk = this.store.connection(kind).status !== "error";
      this.store.save(kind, { status: "error", error: message });
      this.store.addRun(kind, false, message, this.now());
      if (wasOk) this.o.notify?.(`MKT · ${NAMES[kind]}: ${message}`);
      this.o.log?.("Lỗi lấy số MKT", { kind, err: (err as Error).message });
      throw err;
    }
  }

  start() {
    if (this.timer) return;
    const tick = () => {
      const now = new Date(this.now());
      const day = vnDay(now.getTime());
      // Lần bật đầu tiên: số cũ hơn 24 giờ thì lấy luôn; sau đó mỗi ngày một lần từ 06:00 giờ máy.
      const stale = this.store.connections().some((c) => c.hasSecret && c.status !== "off" && this.now() - c.pulledAt > 24 * 3_600_000);
      if ((now.getHours() >= DAILY_HOUR && this.lastAutoDay !== day) || (stale && !this.lastAutoDay)) {
        this.lastAutoDay = now.getHours() >= DAILY_HOUR ? day : "khoi-dong";
        void this.pullAll();
      } else void this.retryFailed();
    };
    setTimeout(tick, 30_000).unref();
    this.timer = setInterval(tick, CHECK_EVERY_MS);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

export const NAMES: Record<MktKind, string> = {
  facebook: "Facebook",
  youtube: "YouTube",
  tiktok: "TikTok",
  meta_ads: "Quảng cáo Meta",
  pancake: "Pancake CRM",
  gsheet: "Google Sheet",
};
