import path from "node:path";
import type { Engine } from "../engines/types.js";

/** Mỗi file tải lên (ebook nhiều ảnh thường 10–40 MB). Khớp MAX_UPLOAD_MB ở web/src/api.ts. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** PDF ảnh chụp gửi cho máy AI đọc: Claude nhận PDF tối đa ~32 MB mỗi lượt. */
const MAX_OCR_BYTES = 30 * 1024 * 1024;
export const MAX_DOC_CHARS = 150_000;
export const SUPPORTED_EXTENSIONS = [".txt", ".md", ".docx", ".pdf"] as const;

export class DocumentError extends Error {}
/** PDF chỉ có ảnh (bản scan, ảnh chụp): không rút được chữ, cần máy AI nhìn ảnh để đọc (xem `readScannedPdf`). */
export class ScannedPdfError extends DocumentError {}

/** Máy AI nào đọc được PDF ảnh chụp (khối "document" của Claude). */
export const canReadScannedPdf = (e: Engine | null | undefined): e is Engine => e?.kind === "claude-code" || e?.kind === "anthropic-api";

/**
 * Đọc chữ trong PDF ảnh chụp bằng máy AI (Claude nhìn từng trang). Chép nguyên văn, không tóm tắt.
 * Máy AI khác (ChatGPT, OpenAI-compatible) chưa nhận PDF → báo lỗi kèm cách khác.
 */
export async function readScannedPdf(engine: Engine | null | undefined, data: Buffer, opts: { truncate?: number } = {}): Promise<string> {
  if (!canReadScannedPdf(engine))
    throw new DocumentError(
      "PDF này là ảnh chụp, không có chữ để đọc. Máy AI đang dùng chưa đọc được PDF ảnh (chỉ gói Claude / Claude API đọc được). Hãy dùng bản Word hoặc PDF có chữ.",
    );
  if (data.length > MAX_OCR_BYTES)
    throw new DocumentError(
      `PDF này là ảnh chụp và nặng ${(data.length / 1024 / 1024).toFixed(0)} MB; máy AI chỉ đọc được PDF ảnh tối đa 30 MB. Hãy tách thành nhiều file nhỏ hơn.`,
    );
  let text: string;
  try {
    text = await engine.generate({
      system:
        "Bạn là công cụ chép chữ từ tài liệu scan. Chép lại NGUYÊN VĂN toàn bộ chữ trong PDF theo đúng thứ tự trang, giữ tiếng Việt có dấu, giữ xuống dòng, bảng thì viết mỗi hàng một dòng, các ô cách nhau bằng \" | \". Không tóm tắt, không thêm lời bình, không mở đầu, không kết luận. Trang không có chữ thì bỏ qua.",
      messages: [{ role: "user", content: "Chép lại toàn bộ chữ trong file PDF này.", pdfs: [data.toString("base64")] }],
    });
  } catch (err) {
    throw new DocumentError(`PDF này là ảnh chụp; nhờ máy AI đọc chữ nhưng không được: ${(err as Error).message}`);
  }
  text = text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new DocumentError("PDF này là ảnh chụp và máy AI không đọc ra chữ nào");
  if (opts.truncate && text.length > opts.truncate) return `${text.slice(0, opts.truncate)}\n…(đã cắt bớt)`;
  return text.slice(0, MAX_DOC_CHARS);
}

/** Rút chữ, PDF ảnh chụp thì nhờ máy AI đọc. */
export async function extractTextOrOcr(fileName: string, data: Buffer, engine: Engine | null | undefined, opts: { truncate?: number; maxBytes?: number } = {}) {
  try {
    return await extractText(fileName, data, opts);
  } catch (err) {
    if (err instanceof ScannedPdfError) return readScannedPdf(engine, data, opts);
    throw err;
  }
}

/** Rút chữ từ file hướng dẫn chủ tải lên. Chữ tiếng Việt được chuẩn hoá về NFC. */
export async function extractText(fileName: string, data: Buffer, opts: { truncate?: number; maxBytes?: number } = {}): Promise<string> {
  const maxBytes = opts.maxBytes ?? MAX_FILE_BYTES;
  if (data.length > maxBytes) throw new DocumentError(`File quá lớn (tối đa ${Math.round(maxBytes / 1024 / 1024)} MB)`);
  const ext = path.extname(fileName).toLowerCase();
  let text: string;
  switch (ext) {
    case ".txt":
    case ".md":
    case ".csv":
      text = data.toString("utf8").replace(/^﻿/, "");
      break;
    case ".docx": {
      const mammoth = await import("mammoth");
      try {
        text = (await mammoth.default.extractRawText({ buffer: data })).value;
      } catch {
        throw new DocumentError("Không đọc được file Word này (chỉ hỗ trợ .docx, không hỗ trợ .doc cũ)");
      }
      break;
    }
    case ".pdf": {
      const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
      try {
        const pdf = await getDocumentProxy(new Uint8Array(data));
        text = (await pdfText(pdf, { mergePages: true })).text;
      } catch {
        throw new DocumentError("Không đọc được file PDF này");
      }
      if (!text.trim()) throw new ScannedPdfError("PDF này là ảnh chụp, không có chữ để đọc. Hãy dùng bản Word hoặc PDF có chữ.");
      break;
    }
    default:
      throw new DocumentError(`Chưa hỗ trợ loại file ${ext || "này"}. Dùng ${SUPPORTED_EXTENSIONS.join(", ")}.`);
  }
  text = text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new DocumentError("File không có nội dung chữ");
  if (opts.truncate && text.length > opts.truncate) return `${text.slice(0, opts.truncate)}\n…(còn ${(text.length - opts.truncate).toLocaleString("vi-VN")} ký tự, đã cắt bớt)`;
  if (text.length > MAX_DOC_CHARS) throw new DocumentError(`File quá dài (${text.length.toLocaleString("vi-VN")} ký tự, tối đa ${MAX_DOC_CHARS.toLocaleString("vi-VN")})`);
  return text;
}

export interface PersonaDoc {
  name: string;
  text: string;
}

/** Ghép hướng dẫn và tài liệu thành system prompt gửi cho AI. */
export function buildSystemPrompt(persona: string, docs: PersonaDoc[]): string {
  const parts = [persona.trim()];
  if (docs.length) {
    parts.push(
      "Dưới đây là tài liệu của chủ. Chỉ dùng thông tin trong đó để trả lời; không có thì nói chưa có thông tin.",
      ...docs.map((d) => `<tai_lieu ten="${d.name.replace(/"/g, "'")}">\n${d.text}\n</tai_lieu>`),
    );
  }
  return parts.filter(Boolean).join("\n\n");
}
