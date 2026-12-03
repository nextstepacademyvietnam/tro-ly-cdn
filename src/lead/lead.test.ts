import { describe, expect, it } from "vitest";
import { Inbox } from "../channels/zalo/inbox.js";
import type { InboundEvent } from "../channels/zalo/protocol.js";
import { needFor } from "../org/access.js";
import { openDb } from "../server/db.js";
import { DEFAULT_LEAD_CONFIG, computeLead, detectSignals, normalizeLeadConfig } from "./score.js";
import { LeadService } from "./service.js";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 3, 3, 0); // 03/12/2026 10:00 giờ VN

function setup() {
  const db = openDb(":memory:");
  const inbox = new Inbox(db, 1);
  const settings = new Map<string, unknown>();
  const hot: string[] = [];
  const leads = new LeadService({
    db,
    accountIds: () => [1],
    getSetting: <T>(k: string) => settings.get(k) as T | undefined,
    setSetting: (k, v) => settings.set(k, v),
    onHot: (_id, _t, text) => hot.push(text),
  });
  let n = 0;
  const say = (thread: string, text: string, at: number, fromCustomer = true, type: "user" | "group" = "user") => {
    const e: InboundEvent = {
      threadId: thread,
      threadType: type,
      senderId: fromCustomer ? thread : "me",
      displayName: "Lan",
      messageId: `m${++n}`,
      text,
      isText: true,
      isSelf: !fromCustomer,
      mentions: [],
      msgType: "webchat",
      receivedAt: at,
    };
    inbox.recordInbound(e, { conversationName: `Khách ${thread}` });
  };
  const insight = (thread: string, kind: string, quote: string, at: number) => {
    const topic = Number(
      db.prepare("INSERT INTO insight_topics (account_id, kind, name, norm, created_at) VALUES (1, ?, ?, ?, ?)").run(kind, quote, `${kind}-${quote}`, at)
        .lastInsertRowid,
    );
    const msg = inbox.messages(thread, 1)[0]!.id;
    db.prepare("INSERT INTO insight_items (account_id, thread_id, message_id, kind, topic_id, quote, said_at, created_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?)").run(
      thread,
      msg,
      kind,
      topic,
      quote,
      at,
      at,
    );
  };
  return { db, inbox, leads, settings, hot, say, insight };
}

describe("nhận tín hiệu trong tin khách", () => {
  it("có dấu hay không dấu đều khớp; không bắt nhầm chữ thường gặp", () => {
    expect(detectSignals("Khoá này học phí bao nhiêu vậy chị?")).toEqual(["hoi_mua"]);
    expect(detectSignals("khoa nay hoc phi bao nhieu")).toEqual(["hoi_mua"]);
    expect(detectSignals("Em chuyển khoản vào số tài khoản nào ạ")).toEqual(["hoi_thanh_toan"]);
    expect(detectSignals("Em xem rồi, hay lắm")).toEqual(["xem_video"]);
    expect(detectSignals("Gia đình em dạo này bận")).toEqual([]);
    // Chữ đứng riêng khi khách kể chuyện công việc của họ: không tính.
    expect(detectSignals("Giờ còn mỗi cái botcall, thanh toán xong là set luồng thôi")).toEqual([]);
    expect(detectSignals("Chạy quảng cáo chi phí cao mà không ra khách")).toEqual([]);
    expect(detectSignals("Thảo có tham gia gọi ko")).toEqual([]);
    expect(detectSignals("Em mua cho anh cái 27 này nhé")).toEqual([]);
    expect(detectSignals("Em cứ để bot trao đổi xem, rồi tiếp cận khách")).toEqual([]);
    expect(detectSignals("Thanh toán như thế nào ạ")).toEqual(["hoi_thanh_toan"]);
    expect(detectSignals("khóa học giá bao nhiêu")).toEqual(["hoi_mua"]);
    expect(detectSignals("Cảm ơn chị")).toEqual([]);
    expect(detectSignals(null)).toEqual([]);
  });
});

describe("tính điểm", () => {
  const cfg = DEFAULT_LEAD_CONFIG;
  const at = T0 - DAY;
  it("cộng điểm từng tín hiệu một lần, ra mức theo ngưỡng", () => {
    const r = computeLead(
      { auto: { noi_dau: { at, source: "auto" }, mong_muon: { at, source: "auto" } }, manual: {}, boughtAuto: false, lastInboundAt: at },
      cfg,
      T0,
    );
    expect(r).toMatchObject({ score: 30, level: "tiem_nang", state: null });
    const r2 = computeLead(
      { auto: { noi_dau: { at, source: "auto" }, mong_muon: { at, source: "auto" }, hoi_mua: { at, source: "auto" } }, manual: {}, boughtAuto: false, lastInboundAt: at },
      cfg,
      T0,
    );
    expect(r2.level).toBe("rat");
  });

  it("hỏi thanh toán là Sẵn sàng mua; tick tay thêm / bỏ; đã mua và không phù hợp thắng điểm", () => {
    const base = { auto: { hoi_thanh_toan: { at, source: "auto" as const } }, manual: {}, boughtAuto: false, lastInboundAt: at };
    expect(computeLead(base, cfg, T0).level).toBe("san_sang");
    expect(computeLead({ ...base, manual: { hoi_thanh_toan: { on: false, at } } }, cfg, T0).level).toBe("chua");
    expect(computeLead({ ...base, manual: { workshop: { on: true, at } } }, cfg, T0).reasons.map((r) => r.signal)).toContain("workshop");
    expect(computeLead({ ...base, boughtAuto: true }, cfg, T0)).toMatchObject({ level: "da_mua", stateSource: "auto" });
    expect(computeLead({ ...base, boughtAuto: true, manual: { da_mua: { on: false, at } } }, cfg, T0).level).toBe("san_sang");
    expect(computeLead({ ...base, boughtAuto: true, manual: { khong_phu_hop: { on: true, at } } }, cfg, T0).level).toBe("khong_phu_hop");
  });

  it("khách im quá 30 / 60 ngày thì điểm giảm còn một nửa / một phần tư", () => {
    const auto = { noi_dau: { at, source: "auto" as const }, mong_muon: { at, source: "auto" as const }, hoi_mua: { at, source: "auto" as const } };
    expect(computeLead({ auto, manual: {}, boughtAuto: false, lastInboundAt: T0 - 40 * DAY }, cfg, T0)).toMatchObject({ score: 25, decay: 0.5, level: "tiem_nang" });
    expect(computeLead({ auto, manual: {}, boughtAuto: false, lastInboundAt: T0 - 70 * DAY }, cfg, T0)).toMatchObject({ score: 13, level: "chua" });
  });

  it("thang điểm: giữ trong 0–100, ngưỡng luôn tăng dần, thiếu thì lấy mặc định", () => {
    const c = normalizeLeadConfig({ points: { noi_dau: 500, hoi_mua: -3 }, thresholds: { tiem_nang: 50, rat: 40, san_sang: 10 } });
    expect(c.points.noi_dau).toBe(100);
    expect(c.points.hoi_mua).toBe(0);
    expect(c.points.mong_muon).toBe(15);
    expect(c.thresholds).toEqual({ tiem_nang: 50, rat: 51, san_sang: 52 });
    expect(normalizeLeadConfig(null)).toEqual(DEFAULT_LEAD_CONFIG);
  });
});

describe("LeadService", () => {
  it("quét tin khách (chỉ chat riêng), gộp Insight, lượt trả lời nhiệm vụ, nhắn nhiều ngày", () => {
    const t = setup();
    t.say("a", "Chào chị", T0 - 5 * DAY);
    t.say("a", "Học phí khoá này bao nhiêu ạ", T0 - 3 * DAY);
    t.say("a", "Em bận quá chưa sắp xếp được", T0 - DAY);
    t.insight("a", "noi_dau", "doanh số tụt mãi", T0 - 3 * DAY);
    t.say("g", "học phí bao nhiêu", T0 - DAY, true, "group");
    t.leads.scanNew(1, T0);
    const a = t.leads.get(1, "a", T0);
    expect(a.reasons.map((r) => r.signal).sort()).toEqual(["hoi_mua", "noi_dau", "tuong_tac"]);
    expect(a.reasons.find((r) => r.signal === "hoi_mua")?.quote).toBe("Học phí khoá này bao nhiêu ạ");
    expect(a).toMatchObject({ score: 45, level: "rat" });
    expect(t.leads.all(1, T0).has("g")).toBe(false);
    // Quét lại không đọc trùng; tin mới thì đọc tiếp.
    expect(t.leads.scanNew(1, T0)).toBe(0);
    t.say("a", "Em chuyển khoản luôn nhé", T0);
    expect(t.leads.scanNew(1, T0 + 1)).toBe(1);
    expect(t.leads.get(1, "a", T0 + 1).level).toBe("san_sang");
  });

  it("báo khi khách lên Sẵn sàng mua (không báo lần đầu chạy, không báo khi chủ tự đánh dấu); có trong danh sách vừa lên mức", () => {
    const t = setup();
    t.say("a", "Học phí bao nhiêu", T0 - DAY);
    t.say("b", "chào", T0 - DAY);
    t.leads.scanNew(1, T0);
    t.leads.trackLevels(1, T0);
    expect(t.hot).toEqual([]);
    t.say("b", "Cho em xin số tài khoản", T0);
    t.leads.scanNew(1, T0 + 1);
    t.leads.trackLevels(1, T0 + 2 * 60_000);
    expect(t.hot).toHaveLength(1);
    expect(t.hot[0]).toContain("Khách b vừa lên mức Sẵn sàng mua");
    expect(t.leads.rising(1, T0 + 3 * 60_000).map((r) => r.threadId)).toEqual(["b"]);
    // Chủ tick "Đến workshop" + "Đã xem video" cho a: lên Rất tiềm năng, không báo Zalo.
    t.leads.setMark(1, "a", "workshop", true, "Hiếu", T0 + 4 * 60_000);
    t.leads.setMark(1, "a", "xem_video", true, "Hiếu", T0 + 4 * 60_000);
    expect(t.hot).toHaveLength(1);
    expect(t.leads.get(1, "a", T0 + 5 * 60_000)).toMatchObject({ level: "rat", score: 50 });
    // Đánh dấu đã mua: rời danh sách vừa lên mức.
    t.leads.setMark(1, "b", "da_mua", true, "Hiếu", T0 + 6 * 60_000);
    expect(t.leads.rising(1, T0 + 7 * 60_000).map((r) => r.threadId)).toEqual(["a"]);
    // Trả về như app tự chấm.
    t.leads.setMark(1, "b", "da_mua", null, "Hiếu", T0 + 8 * 60_000);
    expect(t.leads.get(1, "b", T0 + 9 * 60_000).level).toBe("san_sang");
  });

  it("phân quyền: xem điểm ai cũng được, tick tay cần Chăm khách, sửa thang điểm cần quản trị", () => {
    expect(needFor("GET", "/api/zalo/conversations/a/lead")).toBe("xem");
    expect(needFor("PUT", "/api/zalo/conversations/a/lead")).toBe("cham");
    expect(needFor("GET", "/api/leads/rising")).toBe("xem");
    expect(needFor("PUT", "/api/leads/config")).toBe("quan_tri");
  });
});

describe("đọc theo mức và nhãn Zalo", () => {
  function withZalo(tags: string[] = []) {
    const t = setup();
    const calls: { thread: string; target: string | null }[] = [];
    let fail = false;
    (t.leads as unknown as { d: { zalo: unknown } }).d.zalo = {
      connected: () => true,
      setLabel: async (_id: number, thread: string, target: string | null) => {
        if (fail) throw new Error("Zalo lỗi");
        calls.push({ thread, target });
      },
      profileTags: () => tags,
    };
    return { ...t, calls, setFail: (v: boolean) => (fail = v) };
  }

  it("đếm khách mỗi mức, lấy danh sách theo mức điểm cao trước, vừa lên mức trong N ngày", () => {
    const t = setup();
    t.say("a", "Học phí bao nhiêu", T0 - DAY);
    t.say("b", "Cho em xin số tài khoản", T0 - DAY);
    t.say("c", "chào", T0 - DAY);
    t.leads.scanNew(1, T0);
    const c = t.leads.counts(1, T0);
    expect(c).toMatchObject({ san_sang: 1, tiem_nang: 1, chua: 1, rat: 0 });
    expect(t.leads.byLevels(1, ["san_sang", "tiem_nang"], T0).map((r) => [r.threadId, r.name])).toEqual([
      ["b", "Khách b"],
      ["a", "Khách a"],
    ]);
    t.leads.trackLevels(1, T0);
    t.say("a", "Em chuyển khoản luôn nhé", T0);
    t.leads.scanNew(1, T0 + 1);
    t.leads.trackLevels(1, T0 + 2);
    expect(t.leads.rising(1, T0 + 5 * DAY).map((r) => r.threadId)).toEqual([]);
    expect(t.leads.rising(1, T0 + 5 * DAY, 7 * DAY).map((r) => r.threadId)).toEqual(["a"]);
  });

  it("đồng bộ nhãn Zalo: tắt sẵn; bật thì gắn dần (5 khách mỗi lượt), mức đổi thì đổi nhãn, về Chưa tiềm năng thì gỡ", async () => {
    const t = withZalo();
    for (let i = 0; i < 7; i++) t.say(`k${i}`, "Học phí bao nhiêu", T0 - DAY);
    t.leads.scanNew(1, T0);
    t.leads.trackLevels(1, T0);
    expect(await t.leads.syncZalo(1)).toBe(0);
    t.leads.setZaloSync(true);
    expect(t.leads.zaloPending(1)).toBe(7);
    expect(await t.leads.syncZalo(1)).toBe(5);
    expect(await t.leads.syncZalo(1)).toBe(2);
    expect(await t.leads.syncZalo(1)).toBe(0);
    expect(new Set(t.calls.map((c) => c.target))).toEqual(new Set(["🌱 Tiềm năng"]));
    // Khách k0 lên Sẵn sàng mua; k1 bị đánh dấu Không phù hợp → gỡ nhãn mức.
    t.say("k0", "Cho em xin số tài khoản", T0);
    t.leads.scanNew(1, T0 + 1);
    t.leads.setMark(1, "k1", "khong_phu_hop", true, "Hiếu", T0 + 2);
    t.calls.length = 0;
    expect(await t.leads.syncZalo(1)).toBe(2);
    expect(t.calls).toEqual(expect.arrayContaining([{ thread: "k0", target: "🔥 Sẵn sàng mua" }, { thread: "k1", target: null }]));
    // Zalo lỗi: không ghi là đã gắn, lượt sau thử lại.
    t.leads.setMark(1, "k2", "da_mua", true, "Hiếu", T0 + 3);
    t.setFail(true);
    expect(await t.leads.syncZalo(1)).toBe(0);
    expect(t.leads.zaloPending(1)).toBe(1);
    t.setFail(false);
    expect(await t.leads.syncZalo(1)).toBe(1);
    expect(t.calls.at(-1)).toEqual({ thread: "k2", target: "✅ Đã mua" });
  });

  it("không đồng bộ khi nhãn mức trùng nhãn tính cách", async () => {
    const t = withZalo(["⭐ Rất tiềm năng"]);
    t.say("a", "Học phí bao nhiêu", T0 - DAY);
    t.leads.scanNew(1, T0);
    t.leads.trackLevels(1, T0);
    t.leads.setZaloSync(true);
    expect(t.leads.zaloConflict(1)).toBe("⭐ Rất tiềm năng");
    expect(await t.leads.syncZalo(1)).toBe(0);
    expect(t.calls).toEqual([]);
  });
});
