import { describe, expect, it } from "vitest";
import { buildSystemPrompt, extractText, readScannedPdf } from "./documents.js";

describe("đọc file hướng dẫn", () => {
  it("txt/md: bỏ BOM, chuẩn hoá NFC và dòng trống", async () => {
    const nfd = "Ba\u0300i 1\r\n\r\n\r\n\r\nGia\u0301 1.999.000đ";
    const text = await extractText("bang-gia.md", Buffer.from("\uFEFF" + nfd, "utf8"));
    expect(text).toBe("Bài 1\n\nGiá 1.999.000đ");
  });

  it("từ chối loại file lạ, file rỗng, .doc cũ", async () => {
    await expect(extractText("anh.png", Buffer.from("x"))).rejects.toThrow(/Chưa hỗ trợ/);
    await expect(extractText("trong.txt", Buffer.from("   "))).rejects.toThrow(/không có nội dung/);
    await expect(extractText("cu.docx", Buffer.from("không phải zip"))).rejects.toThrow(/Word/);
    await expect(extractText("hong.pdf", Buffer.from("không phải pdf"))).rejects.toThrow(/PDF/);
  });

  it("PDF ảnh chụp: máy Claude đọc chữ (gửi kèm PDF), máy khác báo rõ", async () => {
    const pdf = Buffer.from("%PDF-1.4 anh");
    let seen: string[] | undefined;
    const claude = {
      kind: "claude-code" as const,
      generate: async (req: { messages: { pdfs?: string[] }[] }) => ((seen = req.messages[0].pdfs), "Bảng giá\r\n\r\n\r\nKhoá A"),
    };
    expect(await readScannedPdf(claude, pdf)).toBe("Bảng giá\n\nKhoá A");
    expect(seen).toEqual([pdf.toString("base64")]);
    const codex = { kind: "codex" as const, generate: async () => "x" };
    await expect(readScannedPdf(codex, pdf)).rejects.toThrow(/chưa đọc được PDF ảnh/);
    await expect(readScannedPdf(null, pdf)).rejects.toThrow(/chưa đọc được PDF ảnh/);
    const fails = { kind: "anthropic-api" as const, generate: async () => Promise.reject(new Error("hết lượt")) };
    await expect(readScannedPdf(fails, pdf)).rejects.toThrow(/hết lượt/);
  });

  it("ghép hướng dẫn và tài liệu", () => {
    expect(buildSystemPrompt("Bạn là trợ lý.", [])).toBe("Bạn là trợ lý.");
    const p = buildSystemPrompt("Bạn là trợ lý.", [{ name: 'Giá "mới"', text: "Khoá A: 1tr" }]);
    expect(p).toContain('<tai_lieu ten="Giá \'mới\'">\nKhoá A: 1tr\n</tai_lieu>');
    expect(p.startsWith("Bạn là trợ lý.")).toBe(true);
  });
});
