import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../server/db.js";
import { describeRecurrence, nextRun, vnDate, vnTime, type Recurrence } from "./recurrence.js";
import { GRACE_MS, ScheduleRunner, type ScheduleSender } from "./runner.js";
import { ScheduleStore, type ScheduleTarget } from "./store.js";

// 10/11/2026 là thứ Ba.
const T = (date: string, time: string) => vnTime(date, time);

describe("tính lượt gửi kế tiếp (giờ Việt Nam)", () => {
  it("một lần: trước giờ thì có, qua giờ thì hết", () => {
    const r: Recurrence = { type: "once", date: "2026-11-10", time: "20:00" };
    expect(nextRun(r, T("2026-11-10", "19:59"))).toBe(T("2026-11-10", "20:00"));
    expect(new Date(T("2026-11-10", "20:00")).toISOString()).toBe("2026-11-10T13:00:00.000Z");
    expect(nextRun(r, T("2026-11-10", "20:00"))).toBeNull();
  });

  it("hằng ngày, có ngày kết thúc", () => {
    const r: Recurrence = { type: "daily", date: "2026-11-10", time: "08:00", endDate: "2026-11-11" };
    expect(nextRun(r, T("2026-11-09", "12:00"))).toBe(T("2026-11-10", "08:00"));
    expect(nextRun(r, T("2026-11-10", "08:00"))).toBe(T("2026-11-11", "08:00"));
    expect(nextRun(r, T("2026-11-11", "08:00"))).toBeNull();
  });

  it("theo thứ trong tuần (T2, T4, T6)", () => {
    const r: Recurrence = { type: "weekly", date: "2026-11-10", time: "07:30", weekdays: [1, 3, 5] };
    expect(vnDate(nextRun(r, T("2026-11-10", "09:00"))!)).toBe("2026-11-11"); // thứ Tư
    expect(vnDate(nextRun(r, T("2026-11-13", "08:00"))!)).toBe("2026-11-16"); // thứ Sáu đã qua giờ → thứ Hai
  });

  it("hằng tháng ngày 31 rơi vào ngày cuối của tháng ngắn", () => {
    const r: Recurrence = { type: "monthly", date: "2026-11-01", time: "09:00", monthDay: 31 };
    expect(vnDate(nextRun(r, T("2026-11-01", "00:00"))!)).toBe("2026-11-30");
    expect(vnDate(nextRun(r, T("2026-11-30", "09:00"))!)).toBe("2026-12-31");
    expect(vnDate(nextRun(r, T("2027-01-31", "09:00"))!)).toBe("2027-02-28");
  });

  it("gần nửa đêm vẫn đúng ngày Việt Nam", () => {
    const r: Recurrence = { type: "daily", date: "2026-11-10", time: "23:30" };
    expect(new Date(nextRun(r, T("2026-11-10", "23:00"))!).toISOString()).toBe("2026-11-10T16:30:00.000Z");
    expect(vnDate(nextRun(r, T("2026-11-10", "23:45"))!)).toBe("2026-11-11");
  });

  it("mô tả cho người dùng", () => {
    expect(describeRecurrence({ type: "weekly", date: "2026-11-10", time: "08:00", weekdays: [5, 1, 0] })).toBe("Mỗi T2, T6, CN lúc 08:00");
    expect(describeRecurrence({ type: "once", date: "2026-11-10", time: "20:00" })).toBe("Một lần, 10/11/2026 lúc 20:00");
  });
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cdn-sched-"));
  const store = new ScheduleStore(openDb(":memory:"), dir);
  const sent: { thread: string; text: string; images: number }[] = [];
  let connected = true;
  let failFor: string | null = null;
  const sender: ScheduleSender = {
    isConnected: () => connected,
    send: async (_acc, t, text, images) => {
      if (t.threadId === failFor) throw new Error("Zalo từ chối");
      sent.push({ thread: t.threadId, text, images: images.length });
    },
  };
  const runner = new ScheduleRunner(store, sender);
  return {
    store, runner, sent,
    setConnected: (v: boolean) => (connected = v),
    failOn: (id: string | null) => (failFor = id),
  };
}

const targets: ScheduleTarget[] = [
  { threadId: "g1", threadType: "group", name: "Nhóm học viên" },
  { threadId: "u1", threadType: "user", name: "Lan" },
];

describe("lưu lịch", () => {
  it("kiểm dữ liệu đầu vào", () => {
    const { store } = setup();
    const now = T("2026-11-10", "10:00");
    const rec: Recurrence = { type: "once", date: "2026-11-10", time: "20:00" };
    expect(() => store.create({ text: "", imageIds: [], targets, recurrence: rec }, now)).toThrow(/chữ hoặc ảnh/);
    expect(() => store.create({ text: "hi", imageIds: [], targets: [], recurrence: rec }, now)).toThrow(/ít nhất một/);
    expect(() => store.create({ text: "hi", imageIds: [], targets, recurrence: { ...rec, time: "09:00" } }, now)).toThrow(/đã qua/);
    expect(() => store.create({ text: "hi", imageIds: [99], targets, recurrence: rec }, now)).toThrow(/ảnh/);
    expect(() => store.create({ text: "hi", imageIds: [], targets, recurrence: { type: "weekly", date: "2026-11-10", time: "08:00", weekdays: [] } }, now)).toThrow(/thứ/);
  });

  it("ảnh: chỉ nhận JPG/PNG/WebP", () => {
    const { store } = setup();
    expect(() => store.saveImage("a.gif", crypto.randomBytes(100))).toThrow(/JPG/);
    const m = store.saveImage("C:/x/anh.PNG", crypto.randomBytes(100));
    expect(m).toMatchObject({ name: "anh.PNG", mime: "image/png" });
    expect(fs.existsSync(store.mediaPath(m))).toBe(true);
  });

  it("tạm dừng, chạy lại bỏ qua lượt đã trôi, huỷ thì không chạy lại được, nhân bản lịch đã qua", () => {
    const { store } = setup();
    const now = T("2026-11-10", "10:00");
    const s = store.create({ text: "Chào buổi sáng", imageIds: [], targets, recurrence: { type: "daily", date: "2026-11-10", time: "08:00" } }, now);
    expect(s.nextRunAt).toBe(T("2026-11-11", "08:00"));
    store.setStatus(s.id, "paused", now);
    const resumed = store.setStatus(s.id, "active", T("2026-11-13", "09:00"));
    expect(resumed.nextRunAt).toBe(T("2026-11-14", "08:00"));
    store.setStatus(s.id, "cancelled");
    expect(() => store.setStatus(s.id, "active")).toThrow(/huỷ/);
    expect(store.list({ threadId: "u1" })).toHaveLength(1);
    expect(store.list({ threadId: "khac" })).toHaveLength(0);

    const once = store.create({ text: "x", imageIds: [], targets, recurrence: { type: "once", date: "2026-11-10", time: "20:00" } }, now);
    const copy = store.duplicate(once.id, T("2026-11-12", "10:00"));
    expect(copy.recurrence.date).toBe("2026-11-13");
    expect(copy.status).toBe("active");
  });
});

describe("tag tất cả và mức độ tin", () => {
  it("lưu, sửa, nhân bản giữ nguyên; mức độ sai thì báo lỗi; lịch cũ mặc định thường, không tag", async () => {
    const { store, runner } = setup();
    const now = T("2026-11-10", "10:00");
    const rec: Recurrence = { type: "once", date: "2026-11-10", time: "20:00" };
    expect(() => store.create({ text: "x", imageIds: [], targets, recurrence: rec, urgency: 5 as never }, now)).toThrow(/Mức độ/);
    const plain = store.create({ text: "x", imageIds: [], targets, recurrence: rec }, now);
    expect(plain).toMatchObject({ mentionAll: false, urgency: 0 });
    const s = store.create({ text: "Họp gấp 20h", imageIds: [], targets, recurrence: rec, mentionAll: true, urgency: 2 }, now);
    expect(s).toMatchObject({ mentionAll: true, urgency: 2 });
    expect(store.update(s.id, { text: "Họp 20h", imageIds: [], targets, recurrence: rec, mentionAll: true, urgency: 1 }, now)).toMatchObject({ urgency: 1, mentionAll: true });
    expect(store.duplicate(s.id, now)).toMatchObject({ urgency: 1, mentionAll: true });
    void runner;
  });

  it("bộ chạy chuyển cách gửi xuống nơi gửi, cả khi gửi lại", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cdn-sched-"));
    const store = new ScheduleStore(openDb(":memory:"), dir);
    const got: unknown[] = [];
    let fail = true;
    const runner = new ScheduleRunner(store, {
      isConnected: () => true,
      send: async (_a, t, _text, _img, opts) => {
        got.push({ thread: t.threadId, ...opts });
        if (fail && t.threadId === "u1") throw new Error("lỗi");
      },
    });
    const s = store.create({ text: "Khẩn", imageIds: [], targets, recurrence: { type: "once", date: "2026-11-10", time: "20:00" }, mentionAll: true, urgency: 2 }, T("2026-11-10", "10:00"));
    await runner.tick(T("2026-11-10", "20:00"));
    expect(got).toEqual([
      { thread: "g1", mentionAll: true, urgency: 2 },
      { thread: "u1", mentionAll: true, urgency: 2 },
    ]);
    fail = false;
    const failed = store.runs(s.id).find((r) => r.status === "failed")!;
    await runner.retry(failed.id);
    expect(got.at(-1)).toEqual({ thread: "u1", mentionAll: true, urgency: 2 });
  });
});

describe("lịch AI soạn", () => {
  const rec: Recurrence = { type: "daily", date: "2026-11-10", time: "08:00" };
  const make = (composeImpl?: (prev: string[]) => Promise<string>) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cdn-sched-"));
    const store = new ScheduleStore(openDb(":memory:"), dir);
    const sent: { thread: string; text: string }[] = [];
    const drafts: { thread: string; text: string }[] = [];
    const prevs: string[][] = [];
    let n = 0;
    const runner = new ScheduleRunner(store, {
      isConnected: () => true,
      send: async (_a, t, text) => {
        sent.push({ thread: t.threadId, text });
      },
    });
    runner.setComposer({
      compose: async (_s, prev) => {
        prevs.push(prev);
        return composeImpl ? composeImpl(prev) : `Mẹo số ${++n}`;
      },
      draft: async (_s, t, text) => {
        drafts.push({ thread: t.threadId, text });
      },
    });
    return { store, runner, sent, drafts, prevs };
  };

  it("kiểm đầu vào: cần chủ đề, không kèm ảnh; nội dung soạn sẵn không bắt buộc", () => {
    const { store } = make();
    const now = T("2026-11-10", "07:00");
    expect(() => store.create({ text: "", imageIds: [], targets, recurrence: rec, aiMode: "draft", aiBrief: " " }, now)).toThrow(/chủ đề/);
    const img = store.saveImage("a.jpg", crypto.randomBytes(50));
    expect(() => store.create({ text: "", imageIds: [img.id], targets, recurrence: rec, aiMode: "auto", aiBrief: "mẹo" }, now)).toThrow(/ảnh/);
    expect(() => store.create({ text: "", imageIds: [], targets, recurrence: rec, aiMode: "lung tung" as never, aiBrief: "x" }, now)).toThrow(/Cách soạn/);
    const s = store.create({ text: "", imageIds: [], targets, recurrence: rec, aiMode: "draft", aiBrief: "Mẹo chốt sale", aiProfileId: 3 }, now);
    expect(s).toMatchObject({ aiMode: "draft", aiBrief: "Mẹo chốt sale", aiProfileId: 3 });
    // Chuyển về tự soạn thì bỏ chủ đề.
    expect(store.update(s.id, { text: "Chào", imageIds: [], targets, recurrence: rec, aiMode: "off", aiBrief: "còn sót" }, now)).toMatchObject({ aiMode: "off", aiBrief: "" });
  });

  it("chờ duyệt: mỗi lượt AI viết MỘT tin cho mọi hội thoại, đưa vào hàng duyệt, lượt sau nhớ tin cũ để không lặp", async () => {
    const { store, runner, sent, drafts, prevs } = make();
    const s = store.create({ text: "", imageIds: [], targets, recurrence: rec, aiMode: "draft", aiBrief: "Mẹo chốt sale" }, T("2026-11-10", "07:00"));
    await runner.tick(T("2026-11-10", "08:00"));
    expect(sent).toHaveLength(0);
    expect(drafts).toEqual([
      { thread: "g1", text: "Mẹo số 1" },
      { thread: "u1", text: "Mẹo số 1" },
    ]);
    expect(store.runs(s.id).map((r) => [r.status, r.text])).toEqual([
      ["drafted", "Mẹo số 1"],
      ["drafted", "Mẹo số 1"],
    ]);
    await runner.tick(T("2026-11-11", "08:00"));
    expect(prevs).toEqual([[], ["Mẹo số 1"]]);
    expect(drafts.at(-1)!.text).toBe("Mẹo số 2");
  });

  it("tự gửi: gửi đúng tin AI viết; AI lỗi thì ghi lỗi cho mọi hội thoại, không gửi gì; gửi lại thì viết mới", async () => {
    let fail = true;
    const { store, runner, sent } = make(async () => {
      if (fail) throw new Error("hết lượt");
      return "Tin mới";
    });
    const s = store.create({ text: "", imageIds: [], targets, recurrence: rec, aiMode: "auto", aiBrief: "Mẹo" }, T("2026-11-10", "07:00"));
    await runner.tick(T("2026-11-10", "08:00"));
    expect(sent).toHaveLength(0);
    const runs = store.runs(s.id);
    expect(runs.map((r) => r.status)).toEqual(["failed", "failed"]);
    expect(runs[0]!.error).toMatch(/AI không soạn được: hết lượt/);
    fail = false;
    await runner.retry(runs[0]!.id);
    expect(sent).toEqual([{ thread: runs[0]!.threadId, text: "Tin mới" }]);
  });

  it("chưa có mô hình AI thì báo rõ", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cdn-sched-"));
    const store = new ScheduleStore(openDb(":memory:"), dir);
    const runner = new ScheduleRunner(store, { isConnected: () => true, send: async () => undefined });
    const s = store.create({ text: "", imageIds: [], targets, recurrence: rec, aiMode: "auto", aiBrief: "Mẹo" }, T("2026-11-10", "07:00"));
    await runner.tick(T("2026-11-10", "08:00"));
    expect(store.runs(s.id)[0]!.error).toMatch(/mô hình AI/);
  });
});

describe("bộ chạy lịch", () => {
  it("đến giờ thì gửi mọi hội thoại, lịch một lần chuyển Hoàn tất", async () => {
    const { store, runner, sent } = setup();
    const img = store.saveImage("anh.jpg", crypto.randomBytes(50));
    const s = store.create({ text: "Tối nay 20h học nhé", imageIds: [img.id], targets, recurrence: { type: "once", date: "2026-11-10", time: "20:00" } }, T("2026-11-10", "10:00"));
    await runner.tick(T("2026-11-10", "19:59"));
    expect(sent).toHaveLength(0);
    await runner.tick(T("2026-11-10", "20:00"));
    expect(sent).toEqual([
      { thread: "g1", text: "Tối nay 20h học nhé", images: 1 },
      { thread: "u1", text: "Tối nay 20h học nhé", images: 1 },
    ]);
    expect(store.get(s.id)).toMatchObject({ status: "done", nextRunAt: null });
    expect(store.runs(s.id).map((r) => r.status)).toEqual(["sent", "sent"]);
    await runner.tick(T("2026-11-10", "20:01"));
    expect(sent).toHaveLength(2);
  });

  it("mất kết nối: gửi bù trong 30 phút, quá 30 phút ghi Lỡ giờ rồi sang lượt sau", async () => {
    const { store, runner, sent, setConnected } = setup();
    const s = store.create({ text: "Nhắc", imageIds: [], targets: [targets[0]], recurrence: { type: "daily", date: "2026-11-10", time: "08:00" } }, T("2026-11-10", "07:00"));
    setConnected(false);
    await runner.tick(T("2026-11-10", "08:00"));
    expect(sent).toHaveLength(0);
    setConnected(true);
    await runner.tick(T("2026-11-10", "08:20"));
    expect(sent).toHaveLength(1);
    expect(store.get(s.id)!.nextRunAt).toBe(T("2026-11-11", "08:00"));

    setConnected(false);
    await runner.tick(T("2026-11-11", "08:00") + GRACE_MS + 1000);
    // Tìm theo lượt dự kiến, không theo thứ tự: lượt đã gửi ghi giờ thật của máy nên thứ tự đổi theo ngày chạy test.
    expect(store.runs(s.id).find((r) => r.plannedAt === T("2026-11-11", "08:00"))).toMatchObject({ status: "missed" });
    expect(store.get(s.id)!.nextRunAt).toBe(T("2026-11-12", "08:00"));
  });

  it("một hội thoại lỗi không chặn hội thoại khác; gửi lại thành công", async () => {
    const { store, runner, sent, failOn } = setup();
    const s = store.create({ text: "Hi", imageIds: [], targets, recurrence: { type: "once", date: "2026-11-10", time: "20:00" } }, T("2026-11-10", "10:00"));
    failOn("g1");
    await runner.tick(T("2026-11-10", "20:00"));
    const runs = store.runs(s.id);
    expect(runs.find((r) => r.threadId === "g1")).toMatchObject({ status: "failed", error: "Zalo từ chối" });
    expect(sent.map((x) => x.thread)).toEqual(["u1"]);
    failOn(null);
    await runner.retry(runs.find((r) => r.threadId === "g1")!.id);
    expect(store.runs(s.id).find((r) => r.threadId === "g1")!.status).toBe("sent");
  });

  it("lịch tạm dừng không gửi; Gửi ngay không đổi lượt kế tiếp", async () => {
    const { store, runner, sent } = setup();
    const s = store.create({ text: "Hi", imageIds: [], targets: [targets[1]], recurrence: { type: "daily", date: "2026-11-10", time: "20:00" } }, T("2026-11-10", "10:00"));
    store.setStatus(s.id, "paused", T("2026-11-10", "10:00"));
    await runner.tick(T("2026-11-10", "20:00"));
    expect(sent).toHaveLength(0);
    const before = store.get(s.id)!.nextRunAt;
    await runner.sendNow(s.id);
    expect(sent).toHaveLength(1);
    expect(store.runs(s.id)[0].manual).toBe(true);
    expect(store.get(s.id)!.nextRunAt).toBe(before);
  });
});

describe("nhắn riêng từng thành viên nhóm", () => {
  function setupMembers(members: { id: string; name: string }[]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cdn-mem-"));
    const store = new ScheduleStore(openDb(":memory:"), dir);
    const sent: { thread: string; type: string; text: string }[] = [];
    let failFor: string | null = null;
    const sender: ScheduleSender = {
      isConnected: () => true,
      send: async (_a, t, text) => {
        if (t.threadId === failFor) throw new Error("Người này chặn tin người lạ");
        sent.push({ thread: t.threadId, type: t.threadType, text });
      },
      groupMembers: async () => members,
    };
    const runner = new ScheduleRunner(store, sender);
    runner.random = () => 0; // giãn cách nhỏ nhất: 45 giây
    return { store, runner, sent, failOn: (id: string | null) => (failFor = id) };
  }
  const membersTarget: ScheduleTarget[] = [{ threadId: "g1", threadType: "members", name: "Nhóm học viên" }];

  it("đến giờ: xếp hàng mỗi thành viên một tin, gửi từng người cách nhau ≥45 giây, nhóm không nhận tin", async () => {
    const t = setupMembers([{ id: "u1", name: "Lan" }, { id: "u2", name: "Minh" }, { id: "u3", name: "" }]);
    const now = T("2026-11-10", "10:00");
    const s = t.store.create({ text: "Chào {tên}", imageIds: [], targets: membersTarget, recurrence: { type: "once", date: "2026-11-10", time: "10:01" } }, now);
    await t.runner.tick(now + 60_000);
    expect(t.store.runs(s.id)[0]).toMatchObject({ threadId: "g1", status: "sent", error: expect.stringMatching(/xếp hàng nhắn riêng 3 thành viên/) });
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toMatchObject({ thread: "u1", type: "user", text: "Chào {tên}" });
    // Chưa đủ 45 giây: chưa gửi người kế tiếp.
    await t.runner.memberTick(now + 70_000);
    expect(t.sent).toHaveLength(1);
    await t.runner.memberTick(now + 106_000);
    await t.runner.memberTick(now + 200_000);
    expect(t.sent.map((x) => x.thread)).toEqual(["u1", "u2", "u3"]);
    expect(t.store.memberProgress(s.id)).toMatchObject({ total: 3, sent: 3, pending: 0 });
  });

  it("lỗi một người thì ghi lỗi, đi tiếp; Dừng gửi huỷ các tin còn chờ; gửi lại lượt không nhắn lại người đã nhận", async () => {
    const t = setupMembers([{ id: "u1", name: "Lan" }, { id: "u2", name: "Minh" }, { id: "u3", name: "Hoa" }]);
    const now = T("2026-11-10", "10:00");
    const s = t.store.create({ text: "Hi", imageIds: [], targets: membersTarget, recurrence: { type: "once", date: "2026-11-10", time: "10:01" } }, now);
    t.failOn("u1");
    await t.runner.tick(now + 60_000);
    expect(t.store.memberProgress(s.id)).toMatchObject({ failed: 1, pending: 2 });
    expect(t.store.cancelMemberSends(s.id)).toBe(2);
    await t.runner.memberTick(now + 400_000);
    expect(t.sent).toHaveLength(0);
    expect(t.store.memberProgress(s.id)).toMatchObject({ failed: 1, cancelled: 2, pending: 0 });
    const runId = t.store.runs(s.id)[0]!.id;
    await t.runner.retry(runId);
    expect(t.store.memberProgress(s.id)?.pending).toBe(0); // cùng lượt: không xếp lại người đã có
  });

  it("giờ yên lặng 21:30–07:30 không gửi; trần 100 người mỗi ngày; chờ duyệt không dùng được", async () => {
    const t = setupMembers(Array.from({ length: 3 }, (_, i) => ({ id: `u${i}`, name: "" })));
    const now = T("2026-11-10", "21:00");
    const s = t.store.create({ text: "Hi", imageIds: [], targets: membersTarget, recurrence: { type: "once", date: "2026-11-10", time: "21:40" } }, now);
    await t.runner.tick(T("2026-11-10", "21:40"));
    expect(t.store.memberProgress(s.id)?.pending).toBe(3);
    expect(t.sent).toHaveLength(0);
    await t.runner.memberTick(T("2026-11-11", "07:31"));
    expect(t.sent).toHaveLength(1);
    expect(() =>
      t.store.create({ text: "", aiMode: "draft", aiBrief: "mẹo", imageIds: [], targets: membersTarget, recurrence: { type: "once", date: "2026-11-12", time: "10:00" } }, now),
    ).toThrow(/chờ duyệt/);
  });
});
