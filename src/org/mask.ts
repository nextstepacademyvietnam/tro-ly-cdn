/**
 * Che số điện thoại khách cho người không có ô quyền "Xem số điện thoại" (giống Pancake POS ẩn SĐT khách).
 * Che ngay trên máy chủ (mọi phản hồi JSON / CSV của nick đó), không chỉ ẩn trên giao diện: mở công cụ trình duyệt
 * cũng không thấy số.
 *
 * Số Việt Nam: 0 / 84 / +84 rồi 9 chữ số (đầu 3, 5, 7, 8, 9), cho phép dấu cách, chấm, gạch giữa các nhóm.
 * Không chạm chuỗi số dài hơn (id Zalo, mốc thời gian) nhờ chặn chữ số đứng liền trước / sau.
 */
const PHONE = /(?<![\d•])(?:\+?84|0)[\s.-]?[35789](?:[\s.-]?\d){8}(?![\d•])/g;

/** Dấu che: người không có quyền gửi lại chuỗi có dấu này (VD lưu CRM) thì bị từ chối, tránh ghi đè số thật. */
export const MASK_CHAR = "•";

export function maskPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return `${digits.slice(0, 3)}${MASK_CHAR.repeat(Math.max(digits.length - 6, 3))}${digits.slice(-3)}`;
}

export function maskPhones(text: string): string {
  return text.replace(PHONE, maskPhone);
}

/** Chuỗi gửi lên có số đã che không (VD 091•••••678). */
export function hasMaskedPhone(text: string): boolean {
  return /\d•{3,}\d/.test(text);
}
