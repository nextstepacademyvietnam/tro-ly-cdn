import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type EngineKind = "claude-code" | "codex" | "openai-compatible" | "anthropic-api";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  /** Ảnh khách gửi kèm lượt này (file trên máy). Chữ trong `content` đã có nhãn "[Ảnh 1]"… ứng với thứ tự ảnh. */
  images?: ChatImage[];
  /** File PDF (base64) gửi kèm, chỉ máy Claude đọc được (dùng để đọc chữ trong PDF ảnh chụp). */
  pdfs?: string[];
}

/** Các khối PDF của hội thoại, dạng khối "document" của Claude. */
export function pdfBlocks(messages: ChatMessage[]) {
  return messages
    .flatMap((m) => m.pdfs ?? [])
    .map((data) => ({ type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data } }));
}

export interface ChatImage {
  path: string;
  mime: string;
}

/** Mọi ảnh trong hội thoại, theo thứ tự xuất hiện. */
export function allImages(messages: ChatMessage[]): ChatImage[] {
  return messages.flatMap((m) => m.images ?? []);
}

/** Đọc ảnh thành base64; file đã bị xoá thì bỏ qua (AI vẫn thấy nhãn "[Ảnh n]" trong chữ). */
export function readImage(img: ChatImage): { mime: string; data: string } | null {
  try {
    return { mime: img.mime, data: fs.readFileSync(img.path).toString("base64") };
  } catch {
    return null;
  }
}

/** Bỏ ảnh, giữ chữ (nhà cung cấp không xem được ảnh). */
export function withoutImages(messages: ChatMessage[]): ChatMessage[] {
  return messages.map(({ role, content }) => ({ role, content }));
}

export interface GenerateRequest {
  /** Vai trò, giọng văn, luật của trợ lý. */
  system?: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
}

export interface EngineConfig {
  kind: EngineKind;
  /** Để trống = mặc định của nhà cung cấp/CLI. */
  model?: string;
  /** openai-compatible / anthropic-api. */
  apiKey?: string;
  /** openai-compatible: ví dụ https://api.openai.com/v1 */
  baseUrl?: string;
  /** claude-code / codex: đường dẫn tới CLI nếu không có trên PATH. */
  cliPath?: string;
  /** Giới hạn thời gian mỗi lượt (ms). */
  timeoutMs?: number;
}

export interface Engine {
  readonly kind: EngineKind;
  generate(req: GenerateRequest): Promise<string>;
}

export class EngineError extends Error {
  constructor(message: string, readonly hint?: string) {
    super(message);
    this.name = "EngineError";
  }
}

/**
 * Thư mục rỗng riêng cho CLI chạy: để claude/codex không đọc AGENTS.md, CLAUDE.md
 * hay file của thư mục đang đứng — trợ lý chỉ biết những gì app đưa vào.
 */
export function engineSandboxDir(): string {
  const dir = path.join(os.tmpdir(), "tro-ly-cdn-engine");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * CLI (claude, codex) chạy mỗi lượt là một tiến trình mới, không nhớ hội thoại →
 * gộp lịch sử thành một prompt. Lượt cuối là tin cần trả lời.
 */
export function flattenConversation(messages: ChatMessage[]): string {
  if (messages.length === 0) throw new EngineError("Không có tin nhắn để trả lời");
  if (messages.length === 1) return messages[0].content;
  const history = messages
    .slice(0, -1)
    .map((m) => `${m.role === "user" ? "Người dùng" : "Trợ lý"}: ${m.content}`)
    .join("\n\n");
  const last = messages[messages.length - 1];
  return `<lich_su_hoi_thoai>\n${history}\n</lich_su_hoi_thoai>\n\nTin nhắn mới cần trả lời:\n${last.content}`;
}
