import os from "node:os";
import { describe, expect, it } from "vitest";
import { Inbox } from "../channels/zalo/inbox.js";
import type { InboundEvent } from "../channels/zalo/protocol.js";
import { AssistantStore } from "../core/assistantStore.js";
import { ProfileStore } from "../core/profiles.js";
import { Replier, type ReplierAccount } from "../core/replier.js";
import type { Engine } from "../engines/index.js";
import { MEMBER_DAILY_CAP, ScheduleRunner } from "../scheduler/runner.js";
import { ScheduleStore } from "../scheduler/store.js";
import { openDb } from "../server/db.js";
import { RECENT_REASON, TaskService } from "./service.js";
import { TaskStore } from "./store.js";

// 02/12/2026 10:00 giờ VN (ngoài giờ yên lặng)
const NOW = Date.UTC(2026, 11, 2, 3, 0, 0);

function setup(opts: { engineReply?: string; leadsAt?: (id: number, levels: string[]) => { threadId: string; name: string }[] } = {}) {
  const db = openDb(":memory:");
  const inbox = new Inbox(db, 1);
  const profiles = new ProfileStore(db);
  const assistant = new AssistantStore(db);
  // Tính cách mặc định: có nhãn, tự gửi.
  profiles.update(1, { name: "CSKH", tag: "Bot CSKH", identity: { who: "Bạn là Mai" }, sendMode: "auto", applies: "both", priority: 1 });
  let now = NOW;
  const sent: { thread: string; text: string }[] = [];
  const notices: string[] = [];
  const acc: ReplierAccount = {
    accountId: 1,
    inbox,
    ownId: () => "me",
    ownerName: () => "chị Thảo",
    isConnected: () => true,
    labels: async () => [{ text: "Đã mua 179k", conversations: ["k1", "k2", "k3", "k4", "cloud"] }],
    groupName: async () => "",
    sendText: async (thread, _t, text) => (sent.push({ thread, text }), [`s${sent.length}`]),
    setLabel: async () => undefined,
    salutation: () => "anh",
  };
  const conv = (id: string, name: string) =>
    inbox.recordInbound({ threadId: id, threadType: "user", senderId: id, displayName: name, messageId: `seed-${id}`, text: "chào", isText: true, isSelf: false, mentions: [], msgType: "webchat", receivedAt: now - 5 * 86_400_000 }, { conversationName: name });
  for (const [id, name] of [["k1", "Lan"], ["k2", "Nam"], ["k3", "Hoa"], ["k4", "Minh"], ["cloud", ""]]) conv(id!, name!);
  inbox.setNoProactive("k3", true); // xin không nhận tin
  inbox.assign(["k4"], "off"); // tắt bot với khách này
  const engine: Engine = { kind: "codex", generate: async () => opts.engineReply ?? "Dạ em cảm ơn anh đã chia sẻ ạ." };
  const tasks = new TaskService({
    db,
    store: new TaskStore(db),
    profiles,
    account: (id) => (id === 1 ? acc : undefined),
    accountName: () => "Thu Thảo",
    groupMembers: async () => [],
    trackedGroups: () => [],
    excluded: () => ["cloud"],
    findCustomers: (_id: number, q: string) => (q === "Lan" ? [{ threadId: "k1", name: "Lan" }] : []),
    findByPhone: async (_id: number, phones: string[]) => new Map(phones.filter((p) => p === "0336776697").map((p) => [p, { uid: "u-hieu", name: "Hiếu" }])),
    notify: (_id, text) => void notices.push(text),
    alert: () => undefined,
    agentNote: () => undefined,
    engine: () => engine,
    leadsAt: opts.leadsAt,
    now: () => now,
  });
  // Bộ chạy lịch thật với nơi gửi giả: tin nhiệm vụ đi chung hàng chờ nhắn riêng.
  const scheduleStore = new ScheduleStore(db, os.tmpdir());
  const runner = new ScheduleRunner(scheduleStore, {
    isConnected: () => true,
    send: async (_a, t, text) => void sent.push({ thread: t.threadId, text: text.replace("{tên}", t.name) }),
  });
  runner.tasks = tasks;
  runner.random = () => 0;
  const replier = new Replier(profiles, assistant, () => acc, () => engine, { batchMs: 0, now: () => now });
  replier.tasks = tasks as never;
  const say = async (from: string, text: string) => {
    const e: InboundEvent = { threadId: from, threadType: "user", senderId: from, displayName: from, messageId: `m${now}${from}`, text, isText: true, isSelf: false, mentions: [], msgType: "webchat", receivedAt: now };
    inbox.recordInbound(e);
    await replier.process(1, e);
  };
  return { db, inbox, tasks, runner, sent, notices, say, setNow: (t: number) => (now = t), getNow: () => now };
}

const draftInput = { accountId: 1, who: "may", title: "Hỏi cảm nhận workshop", goal: "feedback" as const, brief: "Hỏi cảm nhận, hỏi thêm 1 câu điều muốn cải thiện, rồi cảm ơn.", target: { kind: "label" as const, label: "Đã mua 179k" }, samples: ["Dạ chào {tên}, anh thấy workshop thế nào ạ?", "Chào {tên}, em hỏi chút về workshop ạ"], maxTurns: 2 };

describe("Nhiệm vụ gửi tin", () => {
  it("chọn người nhận theo nhãn, bỏ Cloud, khách xin không nhận tin, khách tắt bot; chưa duyệt thì không gửi gì", async () => {
    const t = setup();
    const task = await t.tasks.draft(draftInput);
    expect(task.status).toBe("cho_duyet");
    expect(t.tasks.store.recipients(task.id).map((r) => r.threadId)).toEqual(["k1", "k2"]);
    expect(task.skipped).toEqual([
      { reason: "đã xin không nhận tin", count: 1 },
      { reason: "đang tắt bot với khách này", count: 1 },
    ]);
    await t.runner.memberTick(t.getNow());
    expect(t.sent).toEqual([]);
  });

  it("duyệt rồi: gửi từng người qua hàng chờ (giãn cách), xoay vòng tin mẫu; khách vừa nhận thì nhiệm vụ sau bỏ qua", async () => {
    const t = setup();
    const task = await t.tasks.draft(draftInput);
    t.tasks.approve(task.id);
    await t.runner.memberTick(t.getNow());
    await t.runner.memberTick(t.getNow() + 1000); // chưa hết giãn cách 45 giây
    expect(t.sent.map((x) => x.thread)).toEqual(["k1"]);
    t.setNow(t.getNow() + 46_000);
    await t.runner.memberTick(t.getNow());
    expect(t.sent).toEqual([
      { thread: "k1", text: "Dạ chào Lan, anh thấy workshop thế nào ạ?" },
      { thread: "k2", text: "Chào Nam, em hỏi chút về workshop ạ" },
    ]);
    expect(t.tasks.store.progress(task.id)).toMatchObject({ total: 2, sent: 2, pending: 0 });
    // Ai cũng vừa nhận tin: vẫn có kế hoạch (0 người) để chủ bấm gửi cả những người này; chưa bấm thì không duyệt được.
    const again = await t.tasks.draft({ ...draftInput, title: "Lần 2" });
    expect(t.tasks.store.recipients(again.id)).toEqual([]);
    expect(again.skipped).toContainEqual({ reason: RECENT_REASON, count: 2 });
    expect(() => t.tasks.approve(again.id)).toThrow(/chưa có ai để gửi/);
    const more = await t.tasks.includeRecent(again.id);
    expect(more.status).toBe("cho_duyet");
    // Khách xin không nhận tin (k3) và khách tắt bot (k4) vẫn bị bỏ.
    expect(t.tasks.store.recipients(again.id).map((r) => r.threadId)).toEqual(["k1", "k2"]);
    expect(more.skipped.map((s) => s.reason)).toEqual(["đã xin không nhận tin", "đang tắt bot với khách này"]);
    expect(t.tasks.recentNotes(more).map((r) => r.name)).toEqual(["Lan", "Nam"]);
    t.tasks.approve(again.id);
    await expect(t.tasks.includeRecent(again.id)).rejects.toThrow(/chờ duyệt/);
  });

  it("khách gọi đích danh: vừa nhận tin vẫn lập được, có ghi chú; xin không nhận tin thì vẫn chặn", async () => {
    const t = setup();
    const first = await t.tasks.draft({ ...draftInput, target: { kind: "people", queries: ["Lan"] } });
    expect(t.tasks.recentNotes(first)).toEqual([]);
    t.tasks.approve(first.id);
    await t.runner.memberTick(t.getNow());
    t.setNow(t.getNow() + 3_600_000);
    const second = await t.tasks.draft({ ...draftInput, target: { kind: "people", queries: ["Lan"] }, samples: ["**Chào** {tên}"] });
    expect(t.tasks.store.recipients(second.id).map((r) => r.threadId)).toEqual(["k1"]);
    expect(second.samples).toEqual(["Chào {tên}"]);
    expect(t.tasks.recentNotes(second)).toEqual([{ name: "Lan", at: expect.any(Number) }]);
    t.inbox.setNoProactive("k1", true);
    await expect(t.tasks.draft({ ...draftInput, target: { kind: "people", queries: ["Lan"] } })).rejects.toThrow(/xin không nhận tin/);
  });

  it("trần 100 tin/ngày tính gộp với nhắn riêng thành viên", async () => {
    const t = setup();
    const task = await t.tasks.draft(draftInput);
    t.tasks.approve(task.id);
    // Giả như hôm nay đã gửi đủ trần bằng nhắn riêng thành viên.
    t.db.exec("INSERT INTO schedules (id, account_id, title, text, image_ids, recurrence, status, created_at, updated_at) VALUES (99, 1, 'x', 'x', '[]', '{}', 'done', 0, 0)");
    const ins = t.db.prepare("INSERT INTO member_sends (account_id, schedule_id, group_id, user_id, planned_at, status, created_at, done_at) VALUES (1, 99, 'g', ?, 0, 'sent', 0, ?)");
    for (let i = 0; i < MEMBER_DAILY_CAP; i++) ins.run(`u${i}`, t.getNow() - 1000);
    await t.runner.memberTick(t.getNow());
    expect(t.sent).toEqual([]);
  });

  it("khách trả lời: trợ lý trò chuyện theo mục tiêu dù khách chưa gắn tính cách; hết lượt thì chuyển chủ, đánh dấu cần bạn", async () => {
    const t = setup();
    const task = await t.tasks.draft(draftInput);
    t.tasks.approve(task.id);
    await t.runner.memberTick(t.getNow());
    t.sent.length = 0;
    t.setNow(t.getNow() + 60_000);
    await t.say("k1", "Workshop hay lắm em");
    expect(t.sent.map((x) => x.thread)).toEqual(["k1"]);
    expect(t.tasks.store.recipients(task.id)[0]).toMatchObject({ status: "da_tra_loi" });
    t.setNow(t.getNow() + 60_000);
    await t.say("k1", "Chắc thêm phần thực hành");
    t.setNow(t.getNow() + 60_000);
    await t.say("k1", "Còn gì nữa không em");
    expect(t.sent).toHaveLength(2); // lượt thứ 3 vượt maxTurns=2 → chuyển chủ, không trả lời
    expect(t.tasks.store.recipients(task.id)[0]).toMatchObject({ status: "can_ban" });
    expect(t.notices.some((n) => n.includes("cần bạn"))).toBe(true);
  });

  it("tóm tắt phản hồi khi hội thoại im, báo ngay khách muốn mua; hết hạn chờ thì tự kết thúc và viết báo cáo", async () => {
    const t = setup({ engineReply: '<ket_qua co="muon_mua">Khách muốn đăng ký khoá PRO, cần gọi tư vấn.</ket_qua>' });
    const task = await t.tasks.draft(draftInput);
    t.tasks.approve(task.id);
    await t.runner.memberTick(t.getNow());
    t.setNow(t.getNow() + 60_000);
    t.inbox.recordInbound({ threadId: "k1", threadType: "user", senderId: "k1", displayName: "Lan", messageId: "r1", text: "cho chị đăng ký khoá PRO", isText: true, isSelf: false, mentions: [], msgType: "webchat", receivedAt: t.getNow() });
    t.tasks.replied(1, "k1");
    t.setNow(t.getNow() + 31 * 60_000);
    await t.tasks.tick(t.getNow());
    expect(t.tasks.store.recipients(task.id)[0]).toMatchObject({ flag: "muon_mua", outcome: "Khách muốn đăng ký khoá PRO, cần gọi tư vấn." });
    expect(t.notices.some((n) => n.startsWith("⚡") && n.includes("muốn mua"))).toBe(true);
    t.setNow(t.getNow() + 4 * 86_400_000);
    await t.runner.memberTick(t.getNow()); // gửi nốt người còn lại
    t.setNow(t.getNow() + 4 * 86_400_000);
    await t.tasks.tick(t.getNow());
    const done = t.tasks.store.get(task.id)!;
    expect(done.status).toBe("xong");
    expect(done.report).toMatch(/^Đã gửi 2\/2 người\. Trả lời: 1 \(50%\)/);
  });

  it("khách cụ thể: theo tên trong Hộp thư, theo số chưa có thì tìm Zalo theo số; số không có Zalo thì báo rõ", async () => {
    const t = setup();
    const task = await t.tasks.draft({ ...draftInput, target: { kind: "people", queries: ["Lan", "+84 336 776 697"] }, samples: ["Chào {tên}"] });
    expect(t.tasks.store.recipients(task.id).map((r) => [r.threadId, r.name])).toEqual([["k1", "Lan"], ["u-hieu", "Hiếu"]]);
    await expect(t.tasks.draft({ ...draftInput, target: { kind: "people", queries: ["0900000000"] } })).rejects.toThrow(/không tìm thấy trên Zalo/);
  });
});

describe("nhiệm vụ gửi khách theo mức tiềm năng", () => {
  it("lấy khách theo mức từ chấm điểm, vẫn bỏ khách xin không nhận tin; chưa bật chấm điểm thì báo", async () => {
    const asked: string[][] = [];
    const t = setup({ leadsAt: (_id, levels) => (asked.push(levels), [{ threadId: "k1", name: "Lan" }, { threadId: "k3", name: "Hoa" }]) });
    const r = await t.tasks.resolve(1, { kind: "lead", levels: ["rat", "san_sang", "khong_phu_hop"], desc: "khách mức Rất tiềm năng + Sẵn sàng mua" });
    expect(asked).toEqual([["rat", "san_sang"]]);
    expect(r.recipients.map((x) => x.threadId)).toEqual(["k1"]);
    expect(r.skipped).toEqual([{ reason: "đã xin không nhận tin", count: 1 }]);
    expect(TaskService.targetText({ kind: "lead", levels: ["rat"], desc: "khách mức Rất tiềm năng" })).toBe("khách mức Rất tiềm năng");
    await expect(setup().tasks.resolve(1, { kind: "lead", levels: ["rat"], desc: "" })).rejects.toThrow(/Chấm điểm khách chưa bật/);
  });
});
