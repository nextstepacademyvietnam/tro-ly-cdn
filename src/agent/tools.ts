/**
 * Công cụ của Trợ lý nhân sự, gọi bằng thẻ trong câu trả lời của AI (chạy được với mọi loại máy AI, kể cả gói Claude /
 * ChatGPT không có gọi hàm). Thẻ đọc chạy ngay và đưa kết quả lại cho AI; thẻ ghi làm việc nhỏ có hoàn tác.
 * Không thẻ nào gửi tin cho khách.
 */

export const READ_TAGS = ["so_lieu", "tim_khach", "tom_tat_khach", "tim_tin", "insight", "nhom", "nhan", "viec_can_lam", "tinh_cach", "goi_y_kien_thuc", "nhiem_vu", "tiem_nang"] as const;
export const WRITE_TAGS = ["tam_dung", "chay_lai", "cham_soc", "thong_tin", "hoi_dap", "gan_nhan", "nho", "quen", "luu_crm", "sua_tinh_cach", "nhan_goi_y", "lap_nhiem_vu", "duyet_nhiem_vu", "tam_dung_nhiem_vu", "chay_tiep_nhiem_vu", "ket_thuc_nhiem_vu", "huy_nhiem_vu"] as const;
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

/** Các mục được đề xuất lưu (chủ tick rồi bấm Lưu mới làm). */
export const SAVE_TAGS = ["tai_lieu", "hoi_dap", "thong_tin", "sua_tinh_cach", "go_hoi_dap"] as const;
const SAVE_PAIRED = new RegExp(`<(${SAVE_TAGS.join("|")})\\b([^>]*)>([\\s\\S]*?)</\\1\\s*>`, "gi");
const SAVE_SELF = new RegExp(`<(${SAVE_TAGS.join("|")})\\b([^>]*?)/\\s*>`, "gi");

/** Đọc các mục trong <de_xuat_luu>…</de_xuat_luu> (đúng thứ tự). */
export function parseSaveItems(inner: string): ToolCall[] {
  const out: (ToolCall & { at: number })[] = [];
  const rest = inner.replace(SAVE_PAIRED, (all, tag: string, at: string, body: string, offset: number) => {
    out.push({ tag: tag.toLowerCase(), attrs: attrs(at), body: body.trim(), at: offset });
    return " ".repeat(all.length);
  });
  rest.replace(SAVE_SELF, (all, tag: string, at: string, offset: number) => {
    out.push({ tag: tag.toLowerCase(), attrs: attrs(at), body: "", at: offset });
    return "";
  });
  return out.sort((a, b) => a.at - b.at).map(({ at: _at, ...c }) => c);
}

/** Tách câu trả lời của AI thành: thẻ đọc, thẻ ghi (đúng thứ tự), đề xuất lưu, và phần chữ gửi chủ (đã bỏ thẻ). */
export function parseAgentReply(raw0: string): { reads: ToolCall<ReadTag>[]; writes: ToolCall<WriteTag>[]; text: string; proposals: ToolCall[] } {
  // Đề xuất lưu tách riêng trước: các mục bên trong KHÔNG được làm ngay.
  const proposals: ToolCall[] = [];
  const raw = raw0.replace(/<de_xuat_luu\b[^>]*>([\s\S]*?)<\/de_xuat_luu\s*>/gi, (all, inner: string) => {
    proposals.push(...parseSaveItems(inner));
    return "";
  });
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
  return { reads, writes, text, proposals };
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
    `<tinh_cach${nick} ma="MÃ TÍNH CÁCH"/> đọc đủ một tính cách: tầng 1 (vai trò, mục tiêu, giọng, được / không được làm, khi nào chuyển chủ), tầng 2 (hỏi đáp, tài liệu), tầng 3 (thông tin có hạn)`,
    `<goi_y_kien_thuc${nick} ngay="30"/> chỗ bot còn thiếu: câu khách hay hỏi (Insight) đối chiếu với hỏi đáp đã có, gợi ý hỏi đáp app tự học từ cách chủ trả lời (chờ duyệt)`,
    `<nhiem_vu ma="MÃ NHIỆM VỤ"/> chi tiết một nhiệm vụ: tiến độ, ai đã trả lời, khách nói gì, ai cần chủ`,
    `<tiem_nang${nick} muc="rat,san_sang" ngay="7"/> chấm điểm tiềm năng khách: số khách mỗi mức, khách vừa lên Rất tiềm năng / Sẵn sàng mua trong N ngày, danh sách khách ở các mức đã chọn (điểm, vì sao). muc: chua | tiem_nang | rat | san_sang | da_mua | khong_phu_hop, nhiều mức cách nhau dấu phẩy; bỏ muc = rat,san_sang`,
    multiNick ? "Bỏ nick ở công cụ đọc thì app đọc mọi nick." : null,
    "",
    "## Công cụ ghi (làm ngay, chủ hoàn tác được; chỉ dùng khi chủ yêu cầu rõ)",
    `<gan_nhan${nick} khach="tên hoặc số điện thoại" ma="MÃ TÍNH CÁCH"/> gắn nhãn tính cách; ma="tat" tắt bot với khách; ma="go" gỡ nhãn trợ lý`,
    `<thong_tin${nick} ma="MÃ TÍNH CÁCH" het_han="YYYY-MM-DD">nội dung</thong_tin> thông tin có hạn (khuyến mãi, lịch khai giảng, lịch nghỉ); không rõ hạn thì het_han=""`,
    `<hoi_dap${nick} ma="MÃ TÍNH CÁCH"><hoi>câu khách hay hỏi</hoi><dap>câu trả lời</dap></hoi_dap> kiến thức lâu dài (giá, chính sách, cách đăng ký)`,
    `<cham_soc${nick} ma="MÃ TÍNH CÁCH" bat="1"/> bật (bat="0" tắt) chăm sóc chủ động`,
    `<tam_dung${nick}/> tạm dừng trợ lý trả lời khách | <chay_lai${nick}/> cho chạy lại`,
    `<luu_crm${nick} khach="tên hoặc số điện thoại" bang="tên bảng CRM" ten="họ tên" sdt="số điện thoại">ghi chú</luu_crm> lưu khách vào CRM`,
    `<sua_tinh_cach${nick} ma="MÃ TÍNH CÁCH" muc="who|goal|voice|can|cannot|handoff|notes" cach="them">nội dung</sua_tinh_cach> sửa tầng 1: who = trợ lý là ai, goal = mục tiêu, voice = giọng và xưng hô, can = được làm, cannot = không được làm, handoff = khi nào chuyển chủ, notes = ghi chú; cach="them" thêm dòng (mặc định), cach="thay" viết lại cả mục`,
    `<nhan_goi_y${nick} ma="MÃ TÍNH CÁCH" goi_y="MÃ GỢI Ý"/> nhận một gợi ý hỏi đáp app tự học (đưa vào tầng 2)`,
    "",
    "## Nhiệm vụ gửi tin (chủ giao việc nhắn hỏi thăm / hỏi cảm nhận / giới thiệu sản phẩm cho một nhóm khách)",
    `<lap_nhiem_vu${nick} ten="tên ngắn" muc_tieu="hoi_tham|feedback|gioi_thieu|khac" gui_toi="thanh_vien|nhom|nhan|loc|khach|tiem_nang" muc="rat,san_sang" nhom="tên nhóm Zalo" khach="tên hoặc SĐT; tên hoặc SĐT" nhan="tên nhãn" loc="tu_khoa|im_lang|cho_tra_loi" tu_khoa="từ khoá" ngay="30" bat_dau="YYYY-MM-DD HH:MM" luot="3" cho="3" ma="MÃ TÍNH CÁCH"><mo_ta>mục tiêu chi tiết và cách trò chuyện tiếp khi khách trả lời</mo_ta><mau>tin mẫu 1</mau><mau>tin mẫu 2</mau></lap_nhiem_vu>`,
    "  gui_toi: thanh_vien = nhắn riêng từng thành viên một nhóm (cần nhom); nhom = đăng một tin vào nhóm (cần nhom); nhan = khách có một nhãn Zalo (cần nhan); loc = khách lọc theo điều kiện (loc=tu_khoa: khách từng nhắc từ khoá trong N ngày; loc=im_lang: khách im lặng quá N ngày; loc=cho_tra_loi: khách đang chờ trả lời); khach = một hay vài khách cụ thể (cần khach, nhiều người cách nhau bằng dấu ;; số điện thoại chưa có trong Hộp thư thì app tìm Zalo theo số); tiem_nang = khách theo mức chấm điểm (cần muc, VD muc=\"rat,san_sang\" là khách Rất tiềm năng + Sẵn sàng mua; mức Đã mua chỉ khi chủ nói rõ nhắn khách đã mua).",
    "  Tin mẫu: 2–3 mẫu khác nhau (người nhận lần lượt nhận từng mẫu), tự nhiên, ngắn, đúng giọng tính cách, dùng {tên} và {xưng hô} (VD \"Dạ chào {xưng hô} {tên}…\"); tin đăng nhóm thì một mẫu, không dùng {tên}.",
    "  bat_dau để trống = chạy ngay khi chủ duyệt. luot = số lượt trợ lý trả lời tiếp mỗi khách (mặc định 3), cho = số ngày chờ phản hồi trước khi tổng kết (mặc định 3).",
    "  Khách đã nhận tin nhiệm vụ khác trong 3 ngày: gui_toi=khach thì vẫn gửi (kế hoạch có ghi chú), các kiểu còn lại app tự bỏ qua; chỉ khi chủ nói rõ muốn gửi cả những người vừa nhận tin thì lập lại kế hoạch với ca_vua_nhan=\"co\" (và huỷ kế hoạch cũ).",
    "  Lập xong app tự chọn người nhận và hiện kế hoạch cho chủ duyệt. KHÔNG có gì được gửi trước khi chủ duyệt.",
    "<duyet_nhiem_vu ma=\"MÃ\"/> chỉ khi chủ vừa nói rõ duyệt / chạy đi cho một kế hoạch đang chờ duyệt | <huy_nhiem_vu ma=\"MÃ\"/> bỏ kế hoạch chưa chạy",
    "<tam_dung_nhiem_vu ma=\"MÃ\"/> | <chay_tiep_nhiem_vu ma=\"MÃ\"/> | <ket_thuc_nhiem_vu ma=\"MÃ\"/> dừng gửi, tổng kết ngay",
    "Chủ muốn sửa kế hoạch (đổi tin mẫu, giờ chạy, đối tượng): huỷ kế hoạch cũ và lập kế hoạch mới.",
    "",
    "## Đề xuất lưu kiến thức (chủ tick chọn rồi bấm Lưu; app KHÔNG lưu khi chưa được chọn)",
    `<de_xuat_luu><tai_lieu${nick} ma="MÃ TÍNH CÁCH" tep="MÃ TỆP"/><hoi_dap${nick} ma="MÃ TÍNH CÁCH"><hoi>…</hoi><dap>…</dap></hoi_dap><thong_tin${nick} ma="MÃ TÍNH CÁCH" het_han="YYYY-MM-DD">…</thong_tin><sua_tinh_cach${nick} ma="…" muc="…" cach="them">…</sua_tinh_cach><go_hoi_dap${nick} ma="MÃ TÍNH CÁCH" so="MÃ HỎI ĐÁP"/></de_xuat_luu>`,
    "  tai_lieu = lưu cả file chủ gửi (mã tệp) làm tài liệu của tính cách; go_hoi_dap = gỡ hỏi đáp cũ bị mâu thuẫn (mã hỏi đáp lấy từ <tinh_cach>).",
    "",
    "<nho>điều cần nhớ lâu dài</nho> khi chủ dặn nhớ (cách xưng hô, sở thích báo cáo, sự thật về sản phẩm, quy định) | <quen ma=\"MÃ NHỚ\"/> xoá một điều đã nhớ",
  ]
    .filter((l) => l !== null)
    .join("\n");
}
