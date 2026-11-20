import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cleanupMedia, fetchAttachment, parseStoredAttachment, sniffImage } from "./media.js";
import { MessageBatcher, type InboundEvent, normalizeMessage, parseAttachment } from "./protocol.js";
import { toAnthropicMessages } from "../../engines/anthropicApi.js";
import { toOpenAIMessages } from "../../engines/openaiCompatible.js";
import { codexArgs } from "../../engines/codex.js";
import { claudePrompt } from "../../engines/claudeCode.js";

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cdn-media-"));
const fakeFetch = (body: Buffer, status = 200, headers: Record<string, string> = {}) =>
  (async () => new Response(new Uint8Array(body), { status, headers })) as unknown as typeof fetch;

describe("ảnh / file khách gửi: đọc tin Zalo", () => {
  it("ảnh lấy bản nét (params.hd), file lấy tên + cỡ; link, sticker thì không", () => {
    expect(parseAttachment("chat.photo", { href: "https://p.zdn.vn/a.jpg", params: JSON.stringify({ hd: "https://p.zdn.vn/a-hd.jpg" }) })).toEqual({
      kind: "image",
      url: "https://p.zdn.vn/a-hd.jpg",
      name: "",
      size: 0,
    });
    expect(parseAttachment("share.file", { href: "https://f.zdn.vn/x", title: "Bao gia.pdf", params: '{"fileSize":"2048","fileExt":"pdf"}' })).toEqual({
      kind: "file",
      url: "https://f.zdn.vn/x",
      name: "Bao gia.pdf",
      size: 2048,
    });
    expect(parseAttachment("chat.link", { href: "https://x.vn" })).toBeUndefined();
    expect(parseAttachment("chat.sticker", { id: 1 })).toBeUndefined();
    expect(parseAttachment("chat.photo", { href: "javascript:alert(1)" })).toBeUndefined();
  });

  it("normalizeMessage gắn ảnh vào tin không phải chữ", () => {
    const e = normalizeMessage({ threadId: "u1", type: 0, data: { uidFrom: "u1", msgId: "9", msgType: "chat.photo", content: { href: "https://p.zdn.vn/a.jpg" } } } as never);
    expect(e).toMatchObject({ isText: false, attachment: { kind: "image", url: "https://p.zdn.vn/a.jpg" } });
  });

  it("gom tin: ảnh + chữ vẫn giữ chữ (biết có gọi trợ lý), đánh dấu đọc được; có sticker thì không", async () => {
    const out: InboundEvent[] = [];
    const b = new MessageBatcher(10, (m) => void out.push(m));
    const base = { threadId: "g", threadType: "group" as const, senderId: "s", displayName: "", isSelf: false, mentions: [], receivedAt: 1 };
    b.push({ ...base, messageId: "1", text: null, isText: false, msgType: "chat.photo", attachment: { kind: "image", url: "https://a", name: "", size: 0 } });
    b.push({ ...base, messageId: "2", text: "admin ơi cái này giá bao nhiêu", isText: true, msgType: "webchat" });
    await b.flush("g\u0000s");
    expect(out[0]).toMatchObject({ isText: false, text: "admin ơi cái này giá bao nhiêu", nonText: "readable" });
  });

  it("sticker + ảnh + chữ (như khách thật hay gửi): vẫn là đọc được; có tin thoại thì không", async () => {
    const out: InboundEvent[] = [];
    const b = new MessageBatcher(10, (m) => void out.push(m));
    const base = { threadId: "u", threadType: "user" as const, senderId: "u", displayName: "", isSelf: false, mentions: [], receivedAt: 1 };
    b.push({ ...base, messageId: "1", text: null, isText: false, msgType: "chat.sticker" });
    b.push({ ...base, messageId: "2", text: null, isText: false, msgType: "chat.photo", attachment: { kind: "image", url: "https://a", name: "", size: 0 } });
    b.push({ ...base, messageId: "3", text: "Bạn có dạy cái này k", isText: true, msgType: "webchat" });
    await b.flush("u\u0000u");
    expect(out[0]).toMatchObject({ text: "Bạn có dạy cái này k", nonText: "readable" });
    b.push({ ...base, messageId: "4", text: null, isText: false, msgType: "chat.sticker" });
    await b.flush("u\u0000u");
    expect(out[1]).toMatchObject({ text: null, nonText: "sticker" });
    b.push({ ...base, messageId: "5", text: null, isText: false, msgType: "chat.voice" });
    b.push({ ...base, messageId: "6", text: null, isText: false, msgType: "chat.photo", attachment: { kind: "image", url: "https://a", name: "", size: 0 } });
    await b.flush("u\u0000u");
    expect(out[2]).toMatchObject({ nonText: "other" });
  });
});

describe("ảnh / file khách gửi: tải về", () => {
  it("ảnh: nhận theo byte đầu, lưu file, ghi loại", async () => {
    const dir = tmp();
    const a = await fetchAttachment({ kind: "image", url: "https://p/a", name: "", size: 0 }, { dir, key: "msg/1", fetchImpl: fakeFetch(JPG) });
    expect(a).toMatchObject({ kind: "image", file: "msg1.jpg", mime: "image/jpeg", size: JPG.length });
    expect(fs.existsSync(path.join(dir, "msg1.jpg"))).toBe(true);
    expect(sniffImage(Buffer.from("not an image"))).toBeNull();
  });

  it("file txt / csv: rút chữ, cắt bớt khi quá dài", async () => {
    const dir = tmp();
    const a = await fetchAttachment({ kind: "file", url: "https://f/x", name: "don-hang.csv", size: 0 }, { dir, key: "2", fetchImpl: fakeFetch(Buffer.from("sp,sl\náo,3\n")) });
    expect(a).toMatchObject({ kind: "file", name: "don-hang.csv", text: "sp,sl\náo,3" });
    const long = await fetchAttachment({ kind: "file", url: "https://f/y", name: "dai.txt", size: 0 }, { dir, key: "3", fetchImpl: fakeFetch(Buffer.from("a".repeat(20_000))) });
    expect(long.text).toMatch(/đã cắt bớt/);
    expect(long.text!.length).toBeLessThan(13_000);
  });

  it("quá lớn, lỗi tải, loại file chưa đọc được: không ném lỗi, ghi lý do", async () => {
    const dir = tmp();
    expect((await fetchAttachment({ kind: "file", url: "https://f", name: "a.pdf", size: 60e6 }, { dir, key: "4b", fetchImpl: fakeFetch(JPG) })).error).toMatch(/quá lớn \(trên 50 MB\)/);
    expect((await fetchAttachment({ kind: "image", url: "https://p", name: "", size: 9e6 }, { dir, key: "4", fetchImpl: fakeFetch(JPG) })).error).toMatch(/quá lớn/);
    expect((await fetchAttachment({ kind: "image", url: "https://p", name: "", size: 0 }, { dir, key: "5", fetchImpl: fakeFetch(JPG, 404) })).error).toMatch(/404/);
    const x = await fetchAttachment({ kind: "file", url: "https://f", name: "bang.xlsx", size: 0 }, { dir, key: "6", fetchImpl: fakeFetch(Buffer.from("PK")) });
    expect(x).toMatchObject({ file: "6.xlsx", error: expect.stringMatching(/Chưa đọc được loại file \.xlsx/) });
    expect(parseStoredAttachment(JSON.stringify(x))?.kind).toBe("file");
    expect(parseStoredAttachment("")).toBeNull();
  });

  it("dọn file tải về quá 30 ngày", () => {
    const dir = tmp();
    const p = path.join(dir, "old.jpg");
    fs.writeFileSync(p, JPG);
    const old = Date.now() - 31 * 86_400_000;
    fs.utimesSync(p, old / 1000, old / 1000);
    fs.writeFileSync(path.join(dir, "new.jpg"), JPG);
    expect(cleanupMedia(dir)).toBe(1);
    expect(fs.readdirSync(dir)).toEqual(["new.jpg"]);
  });
});

describe("ảnh đưa vào từng loại AI", () => {
  const dir = tmp();
  const img = path.join(dir, "a.jpg");
  fs.writeFileSync(img, JPG);
  const messages = [{ role: "user" as const, content: "[Ảnh 1 khách gửi]\ncái này giá bao nhiêu", images: [{ path: img, mime: "image/jpeg" }] }];

  it("Anthropic API: khối ảnh base64 trước chữ", () => {
    const [m] = toAnthropicMessages(messages);
    expect(m.content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: JPG.toString("base64") } },
      { type: "text", text: messages[0].content },
    ]);
    expect(toAnthropicMessages([{ role: "user", content: "hi" }])).toEqual([{ role: "user", content: "hi" }]);
  });

  it("OpenAI-compatible: image_url dạng data URL", () => {
    const [m] = toOpenAIMessages(messages);
    expect(m.content).toEqual([
      { type: "text", text: messages[0].content },
      { type: "image_url", image_url: { url: `data:image/jpeg;base64,${JPG.toString("base64")}` } },
    ]);
  });

  it("Codex: mỗi ảnh một cờ --image, đặt trước --sandbox", () => {
    const args = codexArgs({ messages }, "/tmp/sb");
    expect(args.slice(args.indexOf("--image"), args.indexOf("--image") + 3)).toEqual(["--image", img, "--sandbox"]);
  });

  it("Claude Code: có ảnh thì gửi tin dạng khối; file ảnh mất thì quay về chữ", async () => {
    const p = claudePrompt({ messages });
    expect(typeof p).not.toBe("string");
    const got: unknown[] = [];
    for await (const m of p as AsyncIterable<unknown>) got.push(m);
    expect(got[0]).toMatchObject({ type: "user", message: { role: "user", content: [{ type: "image" }, { type: "text" }] } });
    expect(typeof claudePrompt({ messages: [{ ...messages[0], images: [{ path: path.join(dir, "mat.jpg"), mime: "image/jpeg" }] }] })).toBe("string");
  });
});
