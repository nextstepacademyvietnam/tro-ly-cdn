import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { buildApp } from "../server/app.js";
import { openDb } from "../server/db.js";
import { SecretBox } from "../server/secrets.js";
import { Settings } from "../server/settings.js";
import { Tunnel, assetName, checksumFromNotes } from "./tunnel.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cdn-tunnel-"));

function fakeFetch(file: Buffer, sha: string) {
  return (async (url: string) => {
    if (String(url).includes("api.github.com"))
      return new Response(
        JSON.stringify({
          body: `SHA256 Checksums:\n\`\`\`\n${assetName()}: ${sha}\nkhac.exe: ${"0".repeat(64)}\n\`\`\``,
          assets: [{ name: assetName(), browser_download_url: "https://github.com/x/cloudflared" }],
        }),
      );
    return new Response(file);
  }) as unknown as typeof fetch;
}

/** Tiến trình cloudflared giả: in địa chỉ quick tunnel sau khi chạy. */
function fakeSpawn(lines: string[]) {
  const calls: string[][] = [];
  const fn = ((_bin: string, args: string[]) => {
    calls.push(args);
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), exitCode: null as number | null, kill: () => true });
    setTimeout(() => lines.forEach((l) => child.stderr.emit("data", Buffer.from(l))), 5);
    return child;
  }) as never;
  return { fn, calls };
}

describe("cloudflared", () => {
  it("tên bản theo máy, đọc mã SHA256 trong ghi chú phát hành", () => {
    expect(assetName("win32", "x64")).toBe("cloudflared-windows-amd64.exe");
    expect(assetName("darwin", "arm64")).toBe("cloudflared-darwin-arm64.tgz");
    const body = "cloudflared-windows-386.msi: aa\ncloudflared-windows-amd64.exe: 555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113\n";
    expect(checksumFromNotes(body, "cloudflared-windows-amd64.exe")).toBe("555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113");
    expect(checksumFromNotes(body, "cloudflared-linux-amd64")).toBeNull();
  });

  it("tải xong kiểm SHA256: khớp thì cài, lệch thì bỏ", async () => {
    const db = openDb(":memory:");
    const settings = new Settings(db, new SecretBox(crypto.randomBytes(32)));
    const file = Buffer.from("cloudflared that");
    const good = crypto.createHash("sha256").update(file).digest("hex");
    const dir = tmp();
    const t = new Tunnel({ settings, dataDir: dir, port: 3000, fetch: fakeFetch(file, good) });
    await t.install();
    expect(fs.readFileSync(t.binPath).toString()).toBe("cloudflared that");
    const t2 = new Tunnel({ settings, dataDir: tmp(), port: 3000, fetch: fakeFetch(file, "f".repeat(64)) });
    await expect(t2.install()).rejects.toThrow(/không khớp/);
    expect(fs.existsSync(t2.binPath)).toBe(false);
  });

  it("quick tunnel: bật thì chạy cloudflared trỏ vào cổng app, đọc địa chỉ, báo ra; tắt thì hết địa chỉ", async () => {
    const db = openDb(":memory:");
    const settings = new Settings(db, new SecretBox(crypto.randomBytes(32)));
    const dir = tmp();
    fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
    const urls: string[] = [];
    const sp = fakeSpawn(["INF Requesting new quick Tunnel...\n", "INF |  https://abc-def-123.trycloudflare.com  |\n"]);
    const t = new Tunnel({ settings, dataDir: dir, port: 3456, spawn: sp.fn, onUrl: (u) => urls.push(u) });
    fs.writeFileSync(t.binPath, "x");
    await t.configure({ enabled: true, mode: "quick" });
    await new Promise((r) => setTimeout(r, 30));
    expect(sp.calls[0]).toEqual(["tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:3456"]);
    expect(t.status()).toMatchObject({ state: "running", url: "https://abc-def-123.trycloudflare.com" });
    expect(urls).toEqual(["https://abc-def-123.trycloudflare.com"]);
    await t.configure({ enabled: false });
    expect(t.status()).toMatchObject({ state: "off", url: "" });
    expect(urls.at(-1)).toBe("");
  });

  it("tunnel cố định cần token và địa chỉ https; token giữ bí mật (không trả ra)", async () => {
    const db = openDb(":memory:");
    const settings = new Settings(db, new SecretBox(crypto.randomBytes(32)));
    const dir = tmp();
    fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
    const sp = fakeSpawn(["INF Registered tunnel connection connIndex=0\n"]);
    const t = new Tunnel({ settings, dataDir: dir, port: 3000, spawn: sp.fn });
    fs.writeFileSync(t.binPath, "x");
    await expect(t.configure({ enabled: true, mode: "named", token: "", hostname: "https://cskh.nsg.vn" })).rejects.toThrow(/token/);
    await expect(t.configure({ enabled: true, mode: "named", token: "eyJ", hostname: "cskh.nsg.vn" })).rejects.toThrow(/https/);
    const s = await t.configure({ enabled: true, mode: "named", token: "eyJbimat", hostname: "https://cskh.nsg.vn/" });
    await new Promise((r) => setTimeout(r, 30));
    expect(sp.calls[0]).toEqual(["tunnel", "--no-autoupdate", "run", "--token", "eyJbimat"]);
    expect(t.publicUrl()).toBe("https://cskh.nsg.vn");
    expect(JSON.stringify(s)).not.toContain("eyJbimat");
    await t.stop();
  });
});

describe("gia cố khi mở từ xa", () => {
  it("không tạo được tài khoản quản trị qua tunnel; dò mật khẩu bị chặn theo IP thật, IP khác vẫn vào được", async () => {
    const app = await buildApp({ db: openDb(":memory:"), box: new SecretBox(crypto.randomBytes(32)) });
    await app.ready();
    const remote = (ip: string) => ({ "cf-connecting-ip": ip, "x-forwarded-proto": "https" });
    const setupRemote = await app.inject({ method: "POST", url: "/api/setup", headers: remote("1.1.1.1"), payload: { username: "ke-xau", password: "matkhau123" } });
    expect(setupRemote.statusCode).toBe(403);
    await app.inject({ method: "POST", url: "/api/setup", payload: { username: "chu", password: "matkhau123" } });
    for (let i = 0; i < 10; i++) await app.inject({ method: "POST", url: "/api/login", headers: remote("2.2.2.2"), payload: { username: "chu", password: "sai" } });
    expect((await app.inject({ method: "POST", url: "/api/login", headers: remote("2.2.2.2"), payload: { username: "chu", password: "matkhau123" } })).statusCode).toBe(429);
    const ok = await app.inject({ method: "POST", url: "/api/login", headers: remote("3.3.3.3"), payload: { username: "chu", password: "matkhau123" } });
    expect(ok.statusCode).toBe(200);
    expect(String(ok.headers["set-cookie"])).toMatch(/Secure/);
  });
});
