import fs from "node:fs";
import path from "node:path";
import { DocumentError, extractText } from "../../core/documents.js";
import type { InboundAttachment } from "./protocol.js";

/** Ảnh / file khách gửi đã tải về máy, lưu trong cột messages.attachment (JSON). */
export interface MessageAttachment {
  kind: "image" | "file";
  /** Tên file trong thư mục media của tài khoản ('' khi tải lỗi). */
  file: string;
  /** Tên file khách đặt (file) hoặc '' (ảnh). */
  name: string;
  mime: string;
  size: number;
  /** Chữ rút từ file (đã cắt bớt) để đưa cho AI. */
  text?: string;
  /** Vì sao không tải / không đọc được (hiện cho chủ, AI chỉ biết là có file). */
  error?: string;
}

/** Ảnh lớn hơn mức này không đưa cho AI (giới hạn chung của các nhà cung cấp là khoảng 5 MB mỗi ảnh). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** File khách gửi tối đa 50 MB (ebook, catalogue hay nặng vì có ảnh; chữ thì chỉ đọc phần đầu). */
export const MAX_ATTACH_FILE_BYTES = 50 * 1024 * 1024;
/** Chữ của một file đưa cho AI tối đa bấy nhiêu ký tự (đủ cho đơn hàng, báo giá, danh sách vài trang). */
export const FILE_TEXT_CHARS = 12_000;
/** Ảnh / file cũ hơn số ngày này bị xoá khỏi máy (tin nhắn vẫn còn, chỉ mất bản tải về). */
export const MEDIA_KEEP_DAYS = 30;
/** Loại file đọc được chữ. */
export const READABLE_EXT = [".pdf", ".docx", ".txt", ".csv", ".md"];

const IMAGE_MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };

/** Nhận ra loại ảnh theo vài byte đầu (Zalo không luôn trả content-type đúng). */
export function sniffImage(buf: Buffer): "jpg" | "png" | "webp" | "gif" | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (buf.length >= 6 && buf.toString("ascii", 0, 3) === "GIF") return "gif";
  return null;
}

const safeKey = (key: string) => key.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60) || String(Date.now());

/** Đọc toàn bộ thân phản hồi nhưng dừng khi vượt `max` byte (không tải file khổng lồ về máy). */
async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > max) return null;
  if (!res.body) return Buffer.from(await res.arrayBuffer());
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

/**
 * Tải ảnh / file khách gửi vào `dir`, rút chữ nếu là file đọc được. Không ném lỗi: lỗi ghi vào `error`
 * để tin vẫn được trả lời (AI biết khách có gửi ảnh / file nhưng không xem được).
 */
export async function fetchAttachment(
  att: InboundAttachment,
  opts: { dir: string; key: string; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<MessageAttachment> {
  const base: MessageAttachment = { kind: att.kind, file: "", name: att.name, mime: "", size: att.size };
  const max = att.kind === "image" ? MAX_IMAGE_BYTES : MAX_ATTACH_FILE_BYTES;
  if (att.size > max) return { ...base, error: `${att.kind === "image" ? "Ảnh" : "File"} quá lớn (trên ${mb(max)})` };
  const ext = att.kind === "file" ? path.extname(att.name).toLowerCase() : "";
  let buf: Buffer | null;
  try {
    // File lớn tải lâu hơn ảnh: cho 90 giây.
    const res = await (opts.fetchImpl ?? fetch)(att.url, { signal: AbortSignal.timeout(opts.timeoutMs ?? (att.kind === "image" ? 20_000 : 90_000)) });
    if (!res.ok) return { ...base, error: `Zalo trả lỗi ${res.status} khi tải` };
    buf = await readCapped(res, max);
  } catch (err) {
    return { ...base, error: `Không tải được: ${(err as Error).message}` };
  }
  if (!buf) return { ...base, error: `${att.kind === "image" ? "Ảnh" : "File"} quá lớn (trên ${mb(max)})` };

  fs.mkdirSync(opts.dir, { recursive: true });
  const key = safeKey(opts.key);
  if (att.kind === "image") {
    const type = sniffImage(buf);
    if (!type) return { ...base, size: buf.length, error: "Không nhận ra định dạng ảnh" };
    const file = `${key}.${type}`;
    fs.writeFileSync(path.join(opts.dir, file), buf);
    return { ...base, file, mime: IMAGE_MIME[type]!, size: buf.length };
  }
  const file = `${key}${/^\.[a-z0-9]{1,8}$/.test(ext) ? ext : ".bin"}`;
  fs.writeFileSync(path.join(opts.dir, file), buf);
  const out: MessageAttachment = { ...base, file, mime: "application/octet-stream", size: buf.length };
  if (!READABLE_EXT.includes(ext)) return { ...out, error: `Chưa đọc được loại file ${ext || "này"} (đọc được ${READABLE_EXT.join(", ")})` };
  try {
    if (ext === ".pdf") return { ...out, text: await pdfHead(buf, FILE_TEXT_CHARS) };
    return { ...out, text: await extractText(att.name, buf, { truncate: FILE_TEXT_CHARS, maxBytes: MAX_ATTACH_FILE_BYTES }) };
  } catch (err) {
    return { ...out, error: err instanceof DocumentError ? err.message : "Không đọc được nội dung file" };
  }
}

/**
 * Chữ phần đầu của PDF: đọc từng trang tới khi đủ `limit` ký tự rồi dừng (PDF 40–50 MB không phải đọc hết, trả lời vẫn nhanh).
 * PDF toàn ảnh chụp (không có chữ) thì báo lỗi rõ.
 */
export async function pdfHead(buf: Buffer, limit: number): Promise<string> {
  const { getDocumentProxy } = await import("unpdf");
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    pdf = await getDocumentProxy(new Uint8Array(buf));
  } catch {
    throw new DocumentError("Không đọc được file PDF này");
  }
  let text = "";
  let page = 0;
  while (page < pdf.numPages && text.length < limit) {
    page++;
    const content = await (await pdf.getPage(page)).getTextContent();
    // Ghép liền (pdf.js cắt chữ tiếng Việt thành nhiều mảnh, nối bằng dấu cách sẽ ra "chuy ể n"), xuống dòng theo hasEOL.
    const line = content.items
      .map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : ""))
      .join("")
      .replace(/[ \t]+/g, " ")
      .trim();
    if (line) text += `${line}\n\n`;
  }
  text = text.normalize("NFC").trim();
  if (!text) throw new DocumentError("PDF này là ảnh chụp, không có chữ để đọc");
  const more = page < pdf.numPages ? `\n…(đã đọc ${page}/${pdf.numPages} trang đầu)` : "";
  return (text.length > limit ? `${text.slice(0, limit)}…` : text) + more;
}

export function parseStoredAttachment(json: string | undefined | null): MessageAttachment | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as MessageAttachment;
    return v && (v.kind === "image" || v.kind === "file") ? v : null;
  } catch {
    return null;
  }
}

/** Xoá ảnh / file tải về đã quá `days` ngày. Trả về số file đã xoá. */
export function cleanupMedia(dir: string, days = MEDIA_KEEP_DAYS, now = Date.now()): number {
  let removed = 0;
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    const p = path.join(dir, name);
    try {
      const st = fs.statSync(p);
      if (st.isFile() && now - st.mtimeMs > days * 86_400_000) {
        fs.unlinkSync(p);
        removed++;
      }
    } catch {
      /* file đang dùng / đã bị xoá: bỏ qua */
    }
  }
  return removed;
}
