import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { Inbox } from "../channels/zalo/inbox.js";
import type { InboundEvent } from "../channels/zalo/protocol.js";
import type { ReplierAccount } from "../core/replier.js";
import type { Engine, GenerateRequest } from "../engines/index.js";
import { openDb } from "../server/db.js";
import { parseRange } from "../server/routes/insight.js";
import { anonLabel, findQuote, normTopic, parseAssessment, parseExtraction } from "./prompt.js";
import { buildReport, reportHtml, reportXlsx } from "./report.js";
import { InsightService } from "./service.js";
import { InsightStore } from "./store.js";

const H = 3_600_000;
const T0 = Date.UTC(2026, 10, 20, 3, 0); // 20/11/2026 10:00 giờ VN

function setup(reply: string) {
  const db = openDb(":memory:");
  const inbox = new Inbox(db, 1);
  const store = new InsightStore(db);
  let now = T0;
  let lookback = 30;
  const calls: GenerateRequest[] = [];
  let out = reply;
  const acc = {
    accountId: 1,
    inbox,
    ownerName: () => "Coach Duy",
  } as unknown as ReplierAccount;
  const engine: Engine = {
    kind: "codex",
    generate: async (req) => {
      calls.push(req);
      return out;
    },
  };
  const service = new InsightService({
    store,
    account: () => acc,
    accountIds: () => [1],
    engine: () => engine,
    enabled: () => true,
    lookbackDays: () => lookback,
    excluded: (_id, t) => t === "admin",
    now: () => now,
  });
  const say = (thread: string, text: string, at: number, fromCustomer = true) => {
    const e: InboundEvent = {
      threadId: thread,
      threadType: "user",
      senderId: fromCustomer ? thread : "me",
      displayName: "Lan",
      messageId: `m${Math.random()}`,
      text,
      isText: true,
      isSelf: !fromCustomer,
      mentions: [],
      msgType: "webchat",
      receivedAt: at,
    };
    inbox.recordInbound(e, { conversationName: "Chị Lan" });
  };
  const ids = (thread: string) => inbox.messages(thread, 100).map((m) => m.id);
  return { db, inbox, store, service, calls, say, ids, setNow: (t: number) => (now = t), setLookback: (d: number) => (lookback = d), setReply: (r: string) => (out = r) };
}

describe("phần thuần", () => {
  it("tìm câu trích trong tin gốc: bỏ qua khoảng trắng, hoa thường; không có thì null", () => {
    expect(findQuote("Em  bận lắm,\n không có thời gian học", "không có thời gian học")).toBe("không có thời gian học");
    expect(findQuote("Giá Cao Quá", "“giá cao quá”")).toBe("Giá Cao Quá");
    expect(findQuote("Giá cao quá", "giá hơi cao")).toBeNull();
    expect(normTopic("Không có thời gian, học!")).toBe("không có thời gian học");
  });

  it("đọc kết quả AI: chỉ giữ câu có thật trong tin của khách, sửa mã tin AI ghi nhầm", () => {
    const msgs = [
      { id: 10, direction: "in" as const, source: "zalo", text: "Học phí 10 triệu thì cao quá với em", kind: "text", created_at: 1 },
      { id: 11, direction: "out" as const, source: "owner", text: "Dạ bên em có trả góp", kind: "text", created_at: 2 },
      { id: 12, direction: "in" as const, source: "zalo", text: "Em sợ không có thời gian theo", kind: "text", created_at: 3 },
    ];
    const raw = `<y loai="ly_do_chua_mua" chu_de="Giá cao" tin="10" y="Thấy học phí cao">cao quá với em</y>
<y loai="noi_dau" chu_de="Không có thời gian học" tin="10" y="Bận">không có thời gian theo</y>
<y loai="noi_dau" chu_de="Bịa" tin="12" y="x">em rất thích khoá này</y>
<y loai="khen" chu_de="Trả góp" tin="11">trả góp</y>
<y loai="sai_loai" chu_de="x" tin="10">cao quá</y>
<mua>chua_mua</mua>`;
    const r = parseExtraction(raw, msgs);
    expect(r.items.map((i) => [i.kind, i.messageId, i.quote])).toEqual([
      ["ly_do_chua_mua", 10, "cao quá với em"],
      ["noi_dau", 12, "không có thời gian theo"],
    ]);
    expect(r.dropped).toBe(3);
    expect(r.buy).toBe("chua_mua");
  });

  it("đọc đánh giá tổng hợp", () => {
    const a = parseAssessment(
      `<buc_tranh>Khách là chủ doanh nghiệp nhỏ.</buc_tranh><insight>Giá là rào cản (12 khách)</insight><insight>Thiếu thời gian</insight>
<diem_lo>Khen nội dung nhưng chê giá</diem_lo><mua_vs_bo>Khách chưa mua chủ yếu vướng giá.</mua_vs_bo><de_xuat>Thêm gói trả góp</de_xuat>
<nhan_xet chu_de="7">Chủ đề lớn nhất.</nhan_xet>`,
    );
    expect(a.insights).toHaveLength(2);
    expect(a.topicNotes[7]).toBe("Chủ đề lớn nhất.");
    expect(a.actions).toEqual(["Thêm gói trả góp"]);
  });

  it("mã ẩn danh ổn định, khoảng thời gian mặc định 30 ngày", () => {
    expect(anonLabel("u1")).toBe(anonLabel("u1"));
    expect(anonLabel("u1")).toMatch(/^Khách #[0-9A-Z]{4}$/);
    const r = parseRange({ days: "7", kinds: "noi_dau,abc" }, T0);
    expect(r.kinds).toEqual(["noi_dau"]);
    expect(r.to - r.from).toBeGreaterThan(6 * 24 * H);
    expect(r.to - r.from).toBeLessThan(8 * 24 * H);
  });
});

describe("quét hội thoại", () => {
  it("chọn hội thoại đã yên 30 phút, bỏ admin; lưu câu trích, gom chủ đề trùng tên; không quét lại khi chưa có tin mới", async () => {
    const t = setup("");
    t.say("u1", "Học phí cao quá em ơi", T0 - 3 * H);
    t.say("u1", "Dạ bên em có trả góp ạ", T0 - 2.9 * H, false);
    t.say("u1", "Em không có thời gian học buổi tối", T0 - 2.8 * H);
    t.say("u2", "Chào em", T0 - 10 * 60_000); // mới nhắn: chưa quét
    t.say("admin", "báo cáo", T0 - 5 * H);
    const [m1, , m3] = t.ids("u1");
    t.setReply(`<y loai="ly_do_chua_mua" chu_de="Giá cao" tin="${m1}" y="Chê giá">Học phí cao quá</y>
<y loai="noi_dau" chu_de="Không có thời gian học" tin="${m3}" y="Bận buổi tối">không có thời gian học buổi tối</y><mua>chua_mua</mua>`);
    expect(t.service.findOne(1)).toBe("u1");
    await t.service.tick();
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]!.messages[0]!.content).toContain(`[#${m1}]`);
    expect(t.service.findOne(1)).toBeNull();

    // Khách thứ hai, AI ghi chủ đề cùng tên khác hoa thường / dấu câu → cùng chủ đề.
    t.say("u3", "Giá hơi cao so với thu nhập", T0 - 2 * H);
    const [n1] = t.ids("u3");
    t.setReply(`<y loai="ly_do_chua_mua" chu_de="giá cao." tin="${n1}" y="Giá">Giá hơi cao</y><mua>da_mua</mua>`);
    await t.service.tick();
    const f = { from: T0 - 24 * H, to: T0 + 1 };
    const stats = t.store.topicStats(1, f);
    expect(stats[0]).toMatchObject({ name: "Giá cao", customers: 2, quotes: 2, bought: 1, known: 2 });
    expect(t.store.totals(1, f)).toMatchObject({ customers: 2, quotes: 3, bought: 1, notBought: 1 });
    expect(t.store.quotes(1, { ...f, topicId: stats[0]!.id }).map((q) => q.quote)).toEqual(["Giá hơi cao", "Học phí cao quá"]);
    expect(t.service.progress(1)).toMatchObject({ scanned: 2, pending: 1 });
    expect(t.store.kindStats(1, f)).toEqual([
      { kind: "ly_do_chua_mua", customers: 2, quotes: 2 },
      { kind: "noi_dau", customers: 1, quotes: 1 },
    ]);
    expect(t.store.daily(1, f)).toEqual([{ day: "2026-11-20", customers: 2, quotes: 3 }]);

    // Hỏi lại không gọi AI vì chưa có tin mới; tin mới của bên mình thôi thì chỉ ghi mốc.
    t.say("u1", "Dạ em gửi chị lịch học", T0 - H, false);
    const before = t.calls.length;
    await t.service.tick();
    expect(t.calls.length).toBe(before);
    expect(t.service.findOne(1)).toBeNull();
  });

  it("báo cáo: ẩn tên, PDF HTML có câu nguyên văn, Excel là zip hợp lệ", async () => {
    const t = setup("");
    t.say("u1", "Học phí cao quá em ơi", T0 - 3 * H);
    const [m1] = t.ids("u1");
    t.setReply(`<y loai="ly_do_chua_mua" chu_de="Giá cao" tin="${m1}" y="Chê giá">Học phí cao quá</y><mua>chua_mua</mua>`);
    await t.service.tick();
    const look = { accountName: "Nick A", customerName: () => "Chị Lan", stage: () => "đang cân nhắc" };
    const range = { from: T0 - 24 * H, to: T0 + 1 };
    const hidden = buildReport(t.store, 1, { ...range, names: false, appUrl: "http://x" }, look);
    expect(hidden.topics[0]!.quotesList[0]!.customer).toMatch(/^Khách #/);
    const html = reportHtml(hidden);
    expect(html).toContain("Học phí cao quá");
    expect(html).not.toContain("Chị Lan");
    expect(html).toContain("Chưa có đánh giá");

    t.store.saveReport(1, range.from, range.to, parseAssessment(`<buc_tranh>Tổng quan.</buc_tranh><insight>Một</insight>`));
    const shown = buildReport(t.store, 1, { ...range, names: true, appUrl: "http://x" }, look);
    expect(reportHtml(shown)).toContain("Tổng quan.");
    const xlsx = reportXlsx(shown);
    expect(xlsx.subarray(0, 2).toString()).toBe("PK");
    // Giải nén trang 1, phải có câu nguyên văn và đường dẫn mở hội thoại.
    const at = xlsx.indexOf("xl/worksheets/sheet1.xml");
    const head = at - 30;
    const comp = xlsx.readUInt32LE(head + 18);
    const nameLen = xlsx.readUInt16LE(head + 26);
    const sheet = zlib.inflateRawSync(xlsx.subarray(head + 30 + nameLen, head + 30 + nameLen + comp)).toString();
    expect(sheet).toContain("Học phí cao quá");
    expect(sheet).toContain("http://x/?trang=hop&amp;hoi=u1");
  });

  it("chỉ đọc tin trong số ngày chủ chọn", async () => {
    const t = setup("<mua>khong_ro</mua>");
    t.say("u1", "Tin từ 3 ngày trước", T0 - 72 * H);
    t.say("u2", "Tin hôm qua", T0 - 20 * H);
    t.setLookback(1);
    expect(t.service.findOne(1)).toBe("u2");
    expect(t.service.progress(1)).toMatchObject({ pending: 1, lookbackDays: 1 });
    t.setLookback(5); // không nằm trong lựa chọn: về mặc định 30 ngày
    expect(t.service.progress(1)).toMatchObject({ pending: 2, lookbackDays: 30 });
  });

  it("hội thoại chỉ có tin bên mình gửi: ghi mốc ngay trong cùng lượt, không gọi AI, không tính vào trần", async () => {
    const t = setup("<mua>khong_ro</mua>");
    for (let i = 0; i < 30; i++) t.say(`o${i}`, "Tin nhắn riêng gửi cả nhóm", T0 - 2 * H, false);
    t.say("u1", "Cho em hỏi học phí", T0 - 3 * H);
    await t.service.tick();
    expect(t.calls).toHaveLength(1);
    expect(t.service.findOne(1)).toBeNull();
    expect(t.service.progress(1)).toMatchObject({ pending: 0, scanned: 31, today: 1 });
  });
});
