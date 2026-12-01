import { type ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Settings } from "../server/settings.js";

const KEY = "org.tunnel";
const RELEASE_API = "https://api.github.com/repos/cloudflare/cloudflared/releases/latest";
/** Địa chỉ quick tunnel cloudflared in ra (đổi mỗi lần chạy lại). */
const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
/** Chờ trước khi chạy lại cloudflared sau lần dừng thứ n (phút). */
const RETRY_MIN = [1, 2, 5, 10, 30];

export interface TunnelConfig {
  enabled: boolean;
  /** quick: địa chỉ ngẫu nhiên *.trycloudflare.com, không cần tài khoản. named: tunnel của công ty, địa chỉ cố định. */
  mode: "quick" | "named";
  /** Token tunnel (Cloudflare Zero Trust → Tunnels), chỉ cho named. */
  token: string;
  /** Địa chỉ cố định đã trỏ tới tunnel (VD https://cskh.congty.vn), chỉ cho named. */
  hostname: string;
}

export interface TunnelStatus {
  enabled: boolean;
  mode: TunnelConfig["mode"];
  hostname: string;
  hasToken: boolean;
  state: "off" | "downloading" | "starting" | "running" | "error";
  url: string;
  error: string;
  installed: boolean;
  logins: { at: number; who: string; ip: string; ok: boolean }[];
}

/** Tên file cloudflared bản chính thức cho máy này (asset trên GitHub Releases của Cloudflare). */
export function assetName(platform = process.platform, arch = process.arch): string {
  const a = arch === "arm64" ? "arm64" : "amd64";
  if (platform === "win32") return `cloudflared-windows-${a}.exe`;
  if (platform === "darwin") return `cloudflared-darwin-${a}.tgz`;
  return `cloudflared-linux-${a}`;
}

/** Lấy SHA256 của một asset từ phần ghi chú phát hành (Cloudflare ghi "tên: mã" trong mục SHA256 Checksums). */
export function checksumFromNotes(body: string, asset: string): string | null {
  const re = new RegExp(`${asset.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:\\s*([a-f0-9]{64})`, "i");
  return re.exec(body)?.[1]?.toLowerCase() ?? null;
}

export interface TunnelDeps {
  settings: Settings;
  dataDir: string;
  port: number;
  fetch?: typeof fetch;
  /** Chạy tiến trình (test thay bằng giả). */
  spawn?: typeof spawn;
  /** Địa chỉ đổi (bật, tắt, quick tunnel chạy lại): báo trang quản lý ngay. */
  onUrl?: (url: string) => void;
  now?: () => number;
  log?: (msg: string, extra?: object) => void;
}

/**
 * Mở app trên máy này ra Internet qua Cloudflare Tunnel, để người được giao nick (máy chung văn phòng) hoặc quản lý
 * (nick nhân viên) vào từ nơi khác. App vẫn chỉ nghe trong máy (127.0.0.1); cloudflared tự nối ra Cloudflare, không mở
 * cổng modem. Ai vào cũng phải đăng nhập (email công ty hoặc mật khẩu máy).
 */
export class Tunnel {
  private readonly now: () => number;
  private child: ChildProcess | null = null;
  private state: TunnelStatus["state"] = "off";
  private url = "";
  private error = "";
  private stopping = false;
  /** Số lần chạy lại liên tiếp (chạy ổn thì về 0): giãn 1, 2, 5, 10, 30 phút để không bị Cloudflare chặn vì xin quá nhiều. */
  private failures = 0;
  private lastLine = "";
  private retryTimer: NodeJS.Timeout | null = null;
  private readonly logins: TunnelStatus["logins"] = [];

  constructor(private readonly d: TunnelDeps) {
    this.now = d.now ?? Date.now;
  }

  config(): TunnelConfig {
    const c = this.d.settings.getSecret<Partial<TunnelConfig>>(KEY) ?? {};
    return { enabled: Boolean(c.enabled), mode: c.mode === "named" ? "named" : "quick", token: c.token ?? "", hostname: c.hostname ?? "" };
  }

  get binPath(): string {
    return path.join(this.d.dataDir, "bin", process.platform === "win32" ? "cloudflared.exe" : "cloudflared");
  }

  status(): TunnelStatus {
    const c = this.config();
    return {
      enabled: c.enabled,
      mode: c.mode,
      hostname: c.hostname,
      hasToken: Boolean(c.token),
      state: this.state,
      url: this.publicUrl(),
      error: this.error,
      installed: fs.existsSync(this.binPath),
      logins: [...this.logins].reverse(),
    };
  }

  /** Địa chỉ người ngoài mở (rỗng nếu tunnel không chạy). */
  publicUrl(): string {
    if (this.state !== "running") return "";
    const c = this.config();
    return c.mode === "named" ? c.hostname.replace(/\/$/, "") : this.url;
  }

  /** Ghi một lần đăng nhập đi qua tunnel (hiện ở Cài đặt → Doanh nghiệp). */
  recordLogin(who: string, ip: string, ok: boolean) {
    this.logins.push({ at: this.now(), who: who.slice(0, 120), ip: ip.slice(0, 64), ok });
    if (this.logins.length > 50) this.logins.shift();
  }

  async configure(input: Partial<TunnelConfig>): Promise<TunnelStatus> {
    const cur = this.config();
    const next: TunnelConfig = {
      enabled: input.enabled ?? cur.enabled,
      mode: (input.mode ?? cur.mode) === "named" ? "named" : "quick",
      token: input.token !== undefined ? input.token.trim() : cur.token,
      hostname: input.hostname !== undefined ? input.hostname.trim() : cur.hostname,
    };
    if (next.mode === "named" && next.enabled) {
      if (!next.token) throw new Error("Dán token tunnel của công ty (Cloudflare Zero Trust → Networks → Tunnels)");
      if (!/^https:\/\/[a-z0-9.-]+\/?$/i.test(next.hostname)) throw new Error("Địa chỉ cố định phải dạng https://ten.congty.vn");
    }
    this.d.settings.setSecret(KEY, next);
    await this.stop();
    if (next.enabled) await this.start();
    else this.d.onUrl?.("");
    return this.status();
  }

  /** Tải cloudflared bản chính thức từ GitHub của Cloudflare, kiểm SHA256 theo ghi chú phát hành. */
  async install(): Promise<void> {
    const f = this.d.fetch ?? fetch;
    const asset = assetName();
    const rel = (await (await f(RELEASE_API, { headers: { accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(30_000) })).json()) as {
      body?: string;
      assets?: { name: string; browser_download_url: string }[];
    };
    const a = rel.assets?.find((x) => x.name === asset);
    const want = checksumFromNotes(rel.body ?? "", asset);
    if (!a) throw new Error(`Không thấy bản cloudflared cho máy này (${asset})`);
    if (!want) throw new Error("Không đọc được mã kiểm tra SHA256 của cloudflared, chưa cài để an toàn");
    const res = await f(a.browser_download_url, { signal: AbortSignal.timeout(300_000) });
    if (!res.ok) throw new Error(`Tải cloudflared lỗi ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = crypto.createHash("sha256").update(buf).digest("hex");
    if (got !== want) throw new Error("File cloudflared tải về không khớp mã kiểm tra, đã bỏ");
    fs.mkdirSync(path.dirname(this.binPath), { recursive: true });
    if (asset.endsWith(".tgz")) {
      const tmp = `${this.binPath}.tgz`;
      fs.writeFileSync(tmp, buf);
      const { spawnSync } = await import("node:child_process");
      const r = spawnSync("tar", ["-xzf", path.basename(tmp)], { cwd: path.dirname(tmp) });
      fs.rmSync(tmp, { force: true });
      if (r.status !== 0) throw new Error("Giải nén cloudflared lỗi");
    } else {
      fs.writeFileSync(this.binPath, buf);
    }
    if (process.platform !== "win32") fs.chmodSync(this.binPath, 0o755);
  }

  async start(): Promise<void> {
    const c = this.config();
    if (!c.enabled || this.child) return;
    this.stopping = false;
    this.error = "";
    this.lastLine = "";
    try {
      if (!fs.existsSync(this.binPath)) {
        this.state = "downloading";
        await this.install();
      }
    } catch (err) {
      this.state = "error";
      this.error = (err as Error).message;
      return;
    }
    this.state = "starting";
    this.url = "";
    const args =
      c.mode === "named"
        ? ["tunnel", "--no-autoupdate", "run", "--token", c.token]
        : ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${this.d.port}`];
    const child = (this.d.spawn ?? spawn)(this.binPath, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    this.child = child;
    const onData = (chunk: Buffer) => {
      const t = chunk.toString();
      if (c.mode === "quick") {
        const m = QUICK_URL.exec(t);
        if (m && m[0] !== this.url) {
          this.url = m[0];
          this.state = "running";
          this.error = "";
          this.failures = 0;
          this.d.onUrl?.(this.url);
        }
      } else if (/Registered tunnel connection|Connection [a-f0-9-]+ registered/i.test(t) && this.state !== "running") {
        this.state = "running";
        this.error = "";
        this.failures = 0;
        this.d.onUrl?.(this.publicUrl());
      }
      if (/error="?Unauthorized|Invalid tunnel secret|token is invalid/i.test(t)) this.error = "Token tunnel không đúng";
      else if (/status 429|Too Many Requests/i.test(t))
        this.error = "Cloudflare đang giới hạn việc xin địa chỉ tạm (quá nhiều lần trong thời gian ngắn). App tự thử lại sau ít phút; dùng lâu dài nên chuyển sang địa chỉ cố định.";
      else {
        const e = /(?:ERR|error)\s+(.+)/i.exec(t) ?? /failed[^\n]*/i.exec(t);
        if (e && this.state !== "running") this.lastLine = e[0].trim().slice(0, 200);
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("exit", (code) => {
      this.child = null;
      if (this.stopping) return;
      this.state = "error";
      this.error ||= this.lastLine ? `cloudflared dừng: ${this.lastLine}` : `cloudflared dừng (mã ${code ?? "?"})`;
      this.url = "";
      this.d.onUrl?.("");
      const waitMin = RETRY_MIN[Math.min(this.failures, RETRY_MIN.length - 1)]!;
      this.failures++;
      this.retryTimer = setTimeout(() => void this.start(), waitMin * 60_000);
      this.retryTimer.unref();
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.failures = 0;
    const c = this.child;
    this.child = null;
    this.state = "off";
    this.url = "";
    if (c && c.exitCode === null) {
      c.kill();
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}
