/**
 * Công cụ của Trợ lý nhân sự, gọi bằng thẻ trong câu trả lời của AI (chạy được với mọi loại máy AI, kể cả gói Claude /
 * ChatGPT không có gọi hàm). Thẻ đọc chạy ngay và đưa kết quả lại cho AI; thẻ ghi làm việc nhỏ có hoàn tác.
 * Không thẻ nào gửi tin cho khách.
 */

export const READ_TAGS = ["so_lieu", "tim_khach", "tom_tat_khach", "tim_tin", "insight", "nhom", "nhan", "viec_can_lam"] as const;
export const WRITE_TAGS = ["tam_dung", "chay_lai", "cham_soc", "thong_tin", "hoi_dap", "gan_nhan", "nho", "quen", "luu_crm"] as const;
export type ReadTag = (typeof READ_TAGS)[number];
export type WriteTag = (typeof WRITE_TAGS)[number];

export interface ToolCall<T extends string = string> {
  tag: T;
  attrs: Record<string, string>;
  body: string;
}

const ALL = [...READ_TAGS, ...WRITE_TAGS].join("|");
const PAIRED = new RegExp(`<(${ALL})\\b([^>]*)>([\\s\\S]*?)</\\1\\s*>`, "gi");
const SELF = new RegExp(`<(${ALL})\\b([^>]*?)/\\s*>`, "gi");

function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([a-z_]+)\s*=\s*"([^"]*)"/gi)) out[m[1]!.toLowerCase()] = m[2]!.trim();
  return out;
}

/** Tách câu trả lời của AI thành: thẻ đọc, thẻ ghi (đúng thứ tự), và phần chữ gửi chủ (đã bỏ thẻ). */
export function parseAgentReply(raw: string): { reads: ToolCall<ReadTag>[]; writes: ToolCall<WriteTag>[]; text: string } {
  const calls: (ToolCall & { at: number })[] = [];
  let text = raw.replace(PAIRED, (all, tag: string, at: string, body: string, offset: number) => {
    calls.push({ tag: tag.toLowerCase(), attrs: attrs(at), body: body.trim(), at: offset });
    return "";
  });
  text = text.replace(SELF, (all, tag: string, at: string, offset: number) => {
    calls.push({ tag: tag.toLowerCase(), attrs: attrs(at), body: "", at: offset + 1e9 });
    return "";
  });
  calls.sort((a, b) => a.at - b.at);
  const clean = calls.map(({ at: _at, ...c }) => c);
  const reads = clean.filter((c) => (READ_TAGS as readonly string[]).includes(c.tag)) as unknown as ToolCall<ReadTag>[];
  const writes = clean.filter((c) => (WRITE_TAGS as readonly string[]).includes(c.tag)) as unknown as ToolCall<WriteTag>[];
  // Bỏ thẻ suy nghĩ / thẻ lạ AI hay tự thêm, gom dòng trống.
  text = text
    .replace(/<\/?(tra_loi|ket_qua|suy_nghi)[^>]*>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { reads, writes, text };
}

/** Hướng dẫn công cụ trong lời nhắc hệ thống. */
export function toolGuide(multiNick: boolean): string {
  const nick = multiNick ? ' nick="MÃ NICK"' : "";
  return [
    "## Công cụ đọc (lấy dữ liệu thật của app; dùng trước khi trả lời về số liệu, khách, tin nhắn — không đoán)",
    `<so_lieu${nick} ky="ngay"/> số liệu 24 giờ qua (ky="tuan" 7 ngày): tin, khách mới, trợ lý đã gửi, thời gian phản hồi, nháp, khách chờ, chăm sóc, nhóm, CRM`,
    `<tim_khach${nick} q="tên hoặc số điện thoại"/> tìm khách trong Hộp thư`,
    `<tom_tat_khach${nick} khach="tên hoặc số điện thoại"/> hồ sơ một khách (đã trao đổi gì, nhu cầu, CRM, tin gần đây)`,
    `<tim_tin${nick} tu_khoa="từ khoá" ngay="7"/> tìm tin nhắn chứa từ khoá trong N ngày (VD khách hỏi giá, nhắc tên khoá học)`,
    `<insight${nick} ngay="30"/> khách chia sẻ gì (nỗi đau, mong muốn, lý do chưa mua, câu hỏi, khen, chê, đối thủ) kèm câu nguyên văn`,
    `<nhom${nick}/> các nhóm Zalo đang theo dõi, số thành viên, vào / rời 7 ngày qua`,
    `<nhan${nick}/> các nhãn Zalo và số khách mỗi nhãn`,
    `<viec_can_lam${nick}/> khách đang chờ người thật, nháp chờ duyệt, khách chờ trả lời lâu`,
    multiNick ? "Bỏ nick ở công cụ đọc thì app đọc mọi nick." : null,
    "",
    "## Công cụ ghi (làm ngay, chủ hoàn tác được; chỉ dùng khi chủ yêu cầu rõ)",
    `<gan_nhan${nick} khach="tên hoặc số điện thoại" ma="MÃ TÍNH CÁCH"/> gắn nhãn tính cách; ma="tat" tắt bot với khách; ma="go" gỡ nhãn trợ lý`,
    `<thong_tin${nick} ma="MÃ TÍNH CÁCH" het_han="YYYY-MM-DD">nội dung</thong_tin> thông tin có hạn (khuyến mãi, lịch khai giảng, lịch nghỉ); không rõ hạn thì het_han=""`,
    `<hoi_dap${nick} ma="MÃ TÍNH CÁCH"><hoi>câu khách hay hỏi</hoi><dap>câu trả lời</dap></hoi_dap> kiến thức lâu dài (giá, chính sách, cách đăng ký)`,
    `<cham_soc${nick} ma="MÃ TÍNH CÁCH" bat="1"/> bật (bat="0" tắt) chăm sóc chủ động`,
    `<tam_dung${nick}/> tạm dừng trợ lý trả lời khách | <chay_lai${nick}/> cho chạy lại`,
    `<luu_crm${nick} khach="tên hoặc số điện thoại" bang="tên bảng CRM" ten="họ tên" sdt="số điện thoại">ghi chú</luu_crm> lưu khách vào CRM`,
    "<nho>điều cần nhớ lâu dài</nho> khi chủ dặn nhớ (cách xưng hô, sở thích báo cáo, sự thật về sản phẩm, quy định) | <quen ma=\"MÃ NHỚ\"/> xoá một điều đã nhớ",
  ]
    .filter((l) => l !== null)
    .join("\n");
}
