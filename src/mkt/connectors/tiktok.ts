import { addDays, dayRange, vnDay } from "../dates.js";
import type { PostRow } from "../store.js";

/**
 * Tài khoản TikTok qua TikTok Social MCP Server của TikTok for Business — không cần đăng ký app nhà phát triển.
 *
 * Đăng nhập: OAuth, app tự đăng ký client (dynamic registration) + PKCE. Chỉ xin quyền đọc, và chỉ gọi các công cụ trong READ_TOOLS.
 * Khoá truy cập ngắn hạn, khoá dài hạn khoảng 1 năm và có thể đổi sau mỗi lần làm mới nên phải lưu ngay.
 *
 * Số theo ngày (ngày của TikTok là UTC, giữ nguyên): views, comments, likes, shares, follows. TikTok chỉ cho lùi 60 ngày và
 * trễ 1–2 ngày: ngày chưa có số thì để trống, không ghi 0.
 * posts: video đăng trong ngày (giờ VN). followers: số người theo dõi lúc lấy số.
 */

export const TT_SCOPES = ["user.info.basic", "user.info.username", "user.info.stats", "user.account.type", "user.insights", "video.list", "video.insights"];
const MCP_URL = "https://business-api.tiktok.com/open_mcp/tt-ads-mcp-organic-social";
const OAUTH = `${MCP_URL}/oauth/tiktok`;
const READ_TOOLS = new Set(["account_user_get", "account_user_post_list_get"]);
const MAX_DAYS = 60;
const PAGE_SIZE = 20;
const MAX_PAGES = 100;

type Fetch = typeof fetch;

export class TikTokError extends Error {
  constructor(
    message: string,
    readonly needsReconnect = false,
  ) {
    super(message);
  }
}

export interface TtSecret {
  clientId: string;
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
}

/** Đăng ký app này với máy chủ cấp quyền; client gắn với đúng một địa chỉ quay về. */
export async function ttRegister(f: Fetch, redirectUri: string): Promise<string> {
  const j = await oauthPost(f, "register", {
    body: JSON.stringify({
      client_name: "Marketing Reporting",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
    type: "application/json",
  });
  if (!j.client_id) throw new TikTokError("TikTok không cấp mã đăng ký cho app");
  return String(j.client_id);
}

export function ttAuthUrl(clientId: string, redirectUri: string, state: string, challenge: string): string {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: TT_SCOPES.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: MCP_URL,
  });
  return `${OAUTH}/authorize?${q}`;
}

async function oauthPost(f: Fetch, path: string, o: { body: string; type: string }) {
  const res = await f(`${OAUTH}/${path}`, { method: "POST", headers: { "content-type": o.type, accept: "application/json" }, body: o.body, signal: AbortSignal.timeout(60_000) });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || j.error) throw new TikTokError(String(j.error_description ?? j.error ?? `TikTok trả lỗi ${res.status}`), j.error === "invalid_grant" || j.error === "invalid_client");
  return j;
}

const tokenCall = (f: Fetch, form: Record<string, string>) => oauthPost(f, "token", { body: new URLSearchParams(form).toString(), type: "application/x-www-form-urlencoded" });

function toSecret(j: Record<string, unknown>, clientId: string, old?: TtSecret, now = Date.now()): TtSecret {
  const refreshToken = String(j.refresh_token ?? old?.refreshToken ?? "");
  if (!j.access_token || !refreshToken) throw new TikTokError("TikTok không trả khoá đăng nhập");
  return {
    clientId,
    accessToken: String(j.access_token),
    accessExpiresAt: now + Number(j.expires_in ?? 0) * 1000,
    refreshToken,
  };
}

export async function ttExchange(f: Fetch, clientId: string, redirectUri: string, code: string, verifier: string): Promise<TtSecret> {
  return toSecret(await tokenCall(f, { grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, resource: MCP_URL }), clientId);
}

/** Khoá còn hạn trên 10 phút thì dùng tiếp; không thì làm mới và lưu ngay (khoá dài hạn có thể đã đổi). */
async function freshToken(f: Fetch, s: TtSecret, save: (s: TtSecret) => void): Promise<TtSecret> {
  if (s.accessExpiresAt - Date.now() > 10 * 60_000) return s;
  const next = toSecret(await tokenCall(f, { grant_type: "refresh_token", refresh_token: s.refreshToken, client_id: s.clientId }), s.clientId, s);
  save(next);
  return next;
}

/** Phía TikTok nói giao thức MCP qua HTTP: JSON-RPC, trả JSON hoặc sự kiện SSE. */
export class TtClient {
  private session = "";
  private id = 0;
  private started = false;

  constructor(
    private readonly f: Fetch,
    private readonly token: string,
  ) {}

  private async post(body: object): Promise<Record<string, unknown>> {
    let last = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 2000 * attempt));
      const res = await this.f(MCP_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(this.session ? { "mcp-session-id": this.session } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
      this.session = res.headers.get("mcp-session-id") ?? this.session;
      const raw = (await res.text()).trim();
      if (res.ok) {
        if (!raw) return {};
        const text = raw.startsWith("{") ? raw : (raw.split("\n").filter((l) => l.startsWith("data:")).at(-1) ?? "").slice(5).trim();
        try {
          return JSON.parse(text) as Record<string, unknown>;
        } catch {
          throw new TikTokError("Không đọc được phản hồi của TikTok");
        }
      }
      last = `TikTok trả lỗi ${res.status}`;
      if (res.status === 401 || res.status === 403) throw new TikTokError(last, true);
      if (res.status !== 429 && res.status < 500) break;
    }
    throw new TikTokError(last);
  }

  private async rpc(method: string, params: object) {
    const r = await this.post({ jsonrpc: "2.0", id: ++this.id, method, params });
    if (r.error) throw new TikTokError(String((r.error as { message?: string }).message ?? "TikTok báo lỗi"));
    return (r.result ?? {}) as Record<string, unknown>;
  }

  private async start() {
    if (this.started) return;
    await this.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "marketing-reporting", version: "1.0" } });
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
    this.started = true;
  }

  async tools() {
    await this.start();
    return (await this.rpc("tools/list", {})).tools as { name: string; description?: string; inputSchema?: object }[];
  }

  async call<T>(name: string, args: object): Promise<T> {
    if (!READ_TOOLS.has(name)) throw new TikTokError(`Công cụ ${name} không nằm trong danh sách chỉ đọc`);
    await this.start();
    const r = await this.rpc("tools/call", { name, arguments: args });
    const text = ((r.content ?? []) as { type?: string; text?: string }[]).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
    if (r.isError) throw new TikTokError(text.slice(0, 300) || "TikTok báo lỗi");
    let body = r.structuredContent as Record<string, unknown> | undefined;
    if (!body) {
      try {
        body = JSON.parse(text) as Record<string, unknown>;
      } catch {
        throw new TikTokError("TikTok không trả dữ liệu đọc được");
      }
    }
    if ("code" in body && body.code !== 0) throw new TikTokError(String(body.message ?? `TikTok trả mã ${String(body.code)}`));
    return ("data" in body ? body.data : body) as T;
  }
}

export interface TtPull {
  daily: Record<string, [string, number | null][]>;
  posts: PostRow[];
  name: string;
  dataUntil: string;
}

const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export async function ttPull(f: Fetch, secret: TtSecret, save: (s: TtSecret) => void, since: string, now: number): Promise<TtPull> {
  const s = await freshToken(f, secret, save);
  const c = new TtClient(f, s.accessToken);

  // 1. Số theo ngày của cả tài khoản: tối đa 60 ngày, tới hết hôm qua theo UTC (hỏi ngày hôm nay của UTC là TikTok từ chối).
  const today = vnDay(now);
  const end = addDays(new Date(now).toISOString().slice(0, 10), -1);
  const oldest = addDays(end, 1 - MAX_DAYS);
  const start = addDays(since, -1); // lấy thêm một ngày để tính chênh lệch người theo dõi
  const acc = await c.call<{ username?: string; display_name?: string; followers_count?: number; metrics?: Record<string, unknown>[] }>("account_user_get", {
    fields: ["username", "display_name", "followers_count", "video_views", "comments", "likes", "shares"],
    start_date: start > oldest ? start : oldest,
    end_date: end,
  });
  // Ngày chưa có số thì TikTok trả toàn số 0, kể cả tổng người theo dõi: bỏ ngày đó, không ghi 0.
  const rows = (acc.metrics ?? [])
    .map((m) => ({ m, day: String(m.date ?? "").slice(0, 10), followers: num(m.followers_count) ?? 0 }))
    .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.day) && r.followers > 0);
  const total = new Map(rows.map((r) => [r.day, r.followers]));
  type Row = (typeof rows)[number];
  const col = (get: (r: Row) => number | null) =>
    rows.filter((r) => r.day >= since).map((r): [string, number | null] => [r.day, get(r)]).filter((r) => r[1] !== null).sort((a, b) => a[0].localeCompare(b[0]));
  const daily: Record<string, [string, number | null][]> = {
    views: col((r) => num(r.m.video_views)),
    comments: col((r) => num(r.m.comments)),
    likes: col((r) => num(r.m.likes)),
    shares: col((r) => num(r.m.shares)),
    // daily_new_followers của TikTok là số gộp theo tuần, nên tính theo chênh lệch tổng người theo dõi giữa hai ngày.
    follows: col((r) => {
      const before = total.get(addDays(r.day, -1));
      return before === undefined ? null : r.followers - before;
    }),
    followers: col((r) => r.followers),
  };
  const dataUntil = daily.views!.at(-1)?.[0] ?? "";
  const followers = num(acc.followers_count);
  if (followers) daily.followers!.push([today, followers]);

  // 2. Video đăng trong khoảng (giờ VN), mới nhất trước; số của mỗi video là tổng từ lúc đăng.
  const posts: PostRow[] = [];
  let cursor: number | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await c.call<{ videos?: Record<string, unknown>[]; has_more?: boolean; cursor?: number }>("account_user_post_list_get", {
      fields: ["item_id", "create_time", "caption", "share_url", "video_views", "likes", "comments", "shares"],
      max_count: PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    const batch = (r.videos ?? []).map((v) => ({ v, day: vnDay(Number(v.create_time) * 1000) }));
    for (const { v, day } of batch)
      if (day >= since)
        posts.push({
          kind: "tiktok",
          postId: String(v.item_id),
          day,
          title: String(v.caption ?? "").trim() || "(Video không có chữ)",
          url: String(v.share_url ?? "").split("?")[0]!,
          views: num(v.video_views),
          comments: num(v.comments),
          reactions: num(v.likes),
        });
    // Video ghim có thể cũ mà đứng đầu, nên chỉ dừng khi cả trang đều cũ.
    if (!r.has_more || !batch.length || batch.every((b) => b.day < since) || r.cursor === undefined || r.cursor === cursor) break;
    cursor = r.cursor;
  }
  const count = new Map<string, number>();
  for (const p of posts) count.set(p.day, (count.get(p.day) ?? 0) + 1);
  daily.posts = dayRange(since, today).map((d) => [d, count.get(d) ?? 0]);

  return { daily, posts, name: acc.display_name || acc.username || "", dataUntil };
}
