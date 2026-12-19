import { describe, expect, it } from "vitest";
import { EMPTY_IDENTITY } from "./promptLayers.js";
import { openDb } from "../server/db.js";
import { Inbox } from "../channels/zalo/inbox.js";
import type { InboundEvent } from "../channels/zalo/protocol.js";
import type { Engine, GenerateRequest } from "../engines/index.js";
import { AssistantStore } from "./assistantStore.js";
import { ProfileStore } from "./profiles.js";
import { Replier, type ReplierAccount } from "./replier.js";
import { decide, fold, handoffTopic, parseReply, type PolicyInput } from "./replyPolicy.js";

const NOW = Date.UTC(2026, 10, 10, 5, 0, 0);
const OWN = "me";

const ev = (over: Partial<InboundEvent> = {}): InboundEvent => ({
  threadId: "u1", threadType: "user", senderId: "u1", displayName: "Lan", messageId: `m${Math.random()}`,
  text: "Khoá học bao nhiêu tiền?", isText: true, isSelf: false, mentions: [], msgType: "webchat", receivedAt: NOW - 1000, ...over,
});

describe("luật hệ thống trước khi gọi AI", () => {
  const profile = { id: 1, accountId: 1, name: "CSKH", tag: "Bot CSKH", identity: EMPTY_IDENTITY, sendMode: "draft" as const, applies: "both" as const, priority: 1, updatedAt: 0 };
  const labels = [{ text: "Bot CSKH", conversations: ["u1", "g9"] }];
  const base = (over: Partial<PolicyInput> = {}): PolicyInput => ({
    event: ev(),
    conv: { thread_id: "u1", thread_type: "user", assigned_profile_id: null, assigned_off: 0, handoff_until: 0 },
    profiles: [profile], labels, offTag: "Không bot", paused: false, ownId: OWN, lastOwnerAt: 0, now: NOW, ...over,
  });

  it("có nhãn → trả lời; không nhãn, tạm dừng, tin cũ → im", () => {
    expect(decide(base()).act).toBe("reply");
    expect(decide(base({ labels: [] }))).toMatchObject({ act: "skip", reason: expect.stringMatching(/chưa gắn/) });
    expect(decide(base({ labels: null }))).toMatchObject({ act: "skip" });
    expect(decide(base({ paused: true }))).toMatchObject({ act: "skip", reason: expect.stringMatching(/tạm dừng/) });
    expect(decide(base({ event: ev({ receivedAt: NOW - 11 * 60_000 }) }))).toMatchObject({ act: "skip", reason: expect.stringMatching(/cũ/) });
  });

  it("chủ vừa nhắn tay 30 phút → im; đang chờ người thật → im, trừ câu mở lại", () => {
    expect(decide(base({ lastOwnerAt: NOW - 10 * 60_000 })).act).toBe("skip");
    expect(decide(base({ lastOwnerAt: NOW - 31 * 60_000 })).act).toBe("reply");
    const waiting = { thread_id: "u1", thread_type: "user" as const, assigned_profile_id: null, assigned_off: 0, handoff_until: NOW + 1000 };
    expect(decide(base({ conv: waiting })).act).toBe("skip");
    expect(decide(base({ conv: waiting, event: ev({ text: "Trợ lý trả lời tiếp!" }) })).act).toBe("resume");
  });

  it("nhóm: chỉ khi được tag hoặc reply tin trợ lý; ảnh trong nhóm thì im", () => {
    const g = { thread_id: "9", thread_type: "group" as const, assigned_profile_id: null, assigned_off: 0, handoff_until: 0 };
    const gev = (o: Partial<InboundEvent>) => ev({ threadId: "9", threadType: "group", senderId: "u5", ...o });
    expect(decide(base({ conv: g, event: gev({}) }))).toMatchObject({ act: "skip", reason: expect.stringMatching(/không ai gọi/) });
    expect(decide(base({ conv: g, event: gev({ mentions: [OWN] }) })).act).toBe("reply");
    expect(decide(base({ conv: g, event: gev({ quoteOwnerId: OWN }) })).act).toBe("reply");
    expect(decide(base({ conv: g, event: gev({ mentions: [OWN], isText: false, text: null }) })).act).toBe("skip");
    expect(decide(base({ conv: g, event: gev({ text: "@Thảo\nTrợ lý dừng lại" }) })).act).toBe("group_stop");
  });

  it("nhóm: chủ nhắn tay chỉ nhường 5 phút (chat riêng vẫn 30 phút)", () => {
    const g = { thread_id: "9", thread_type: "group" as const, assigned_profile_id: null, assigned_off: 0, handoff_until: 0 };
    const gev = ev({ threadId: "9", threadType: "group", senderId: "u5", mentions: [OWN] });
    expect(decide(base({ conv: g, event: gev, lastOwnerAt: NOW - 4 * 60_000 })).act).toBe("skip");
    expect(decide(base({ conv: g, event: gev, lastOwnerAt: NOW - 9 * 60_000 })).act).toBe("reply");
    expect(decide(base({ lastOwnerAt: NOW - 9 * 60_000 })).act).toBe("skip");
  });

  it("nhóm: gọi bằng từ quen miệng (có / không dấu) hoặc hỏi tiếp trong 10 phút thì như được tag; đang gọi người khác thì không", () => {
    const g = { thread_id: "9", thread_type: "group" as const, assigned_profile_id: null, assigned_off: 0, handoff_until: 0 };
    const gev = (o: Partial<InboundEvent>) => ev({ threadId: "9", threadType: "group", senderId: "u5", ...o });
    const words = ["admin ơi", "BTC ơi"];
    expect(decide(base({ conv: g, event: gev({ text: "Admin ơi, link zoom tối nay đâu ạ" }), callWords: words })).act).toBe("reply");
    expect(decide(base({ conv: g, event: gev({ text: "admin oi cho em hoi" }), callWords: words })).act).toBe("reply");
    expect(decide(base({ conv: g, event: gev({ text: "btc ơi!" }), callWords: words })).act).toBe("reply");
    expect(decide(base({ conv: g, event: gev({ text: "Ad min hôm nay đẹp quá" }), callWords: words })).act).toBe("skip");
    expect(decide(base({ conv: g, event: gev({ text: "Admin ơi xem giúp chị này", mentions: ["u7"] }), callWords: words })).act).toBe("skip");
    // Hỏi tiếp sau khi trợ lý vừa trả lời chính người này.
    expect(decide(base({ conv: g, event: gev({ text: "Thế học online được không" }), lastAnsweredSenderAt: NOW - 5 * 60_000 })).act).toBe("reply");
    expect(decide(base({ conv: g, event: gev({ text: "Thế học online được không" }), lastAnsweredSenderAt: NOW - 11 * 60_000 })).act).toBe("skip");
    expect(decide(base({ conv: g, event: gev({ text: "Đúng rồi chị", quoteOwnerId: "u7" }), lastAnsweredSenderAt: NOW - 60_000 })).act).toBe("skip");
  });

  it("nhóm bật tự trả lời: câu hỏi chung thì trả lời (ambient); chuyện trò, gọi người khác, chuyện tiền thì im", () => {
    const g = { thread_id: "9", thread_type: "group" as const, assigned_profile_id: null, assigned_off: 0, handoff_until: 0, group_auto: 1 };
    const gev = (o: Partial<InboundEvent>) => ev({ threadId: "9", threadType: "group", senderId: "u5", ...o });
    expect(decide(base({ conv: g, event: gev({ text: "Cho em hỏi lịch học tuần sau thế nào ạ" }) }))).toMatchObject({ act: "reply", ambient: true });
    expect(decide(base({ conv: g, event: gev({ text: "Link đăng ký ở đâu vậy mọi người?" }) }))).toMatchObject({ act: "reply", ambient: true });
    expect(decide(base({ conv: g, event: gev({ text: "Giảm 1 nửa kkk" }) }))).toMatchObject({ act: "skip", reason: expect.stringMatching(/không phải câu hỏi/) });
    expect(decide(base({ conv: g, event: gev({ text: "Chị ơi chị bán ở đâu?", mentions: ["u7"] }) })).act).toBe("skip");
    expect(decide(base({ conv: g, event: gev({ text: "Thật à?", quoteOwnerId: "u7" }) })).act).toBe("skip");
    expect(decide(base({ conv: g, event: gev({ text: "Em đã chuyển khoản rồi sao chưa thấy xác nhận?" }) })).act).toBe("skip");
    // Được tag thì vẫn là trả lời bình thường (không ambient).
    expect(decide(base({ conv: g, event: gev({ text: "ok", mentions: [OWN] }) }))).toEqual({ act: "reply", profile: expect.anything() });
    // Tắt thì như cũ.
    expect(decide(base({ conv: { ...g, group_auto: 0 }, event: gev({ text: "Lịch học thế nào ạ?" }) })).act).toBe("skip");
  });

  it("ảnh / file đọc được: chat riêng trả lời, nhóm trả lời khi được gọi; sticker, tin thoại như cũ", () => {
    const photo = { kind: "image" as const, url: "https://p/a", name: "", size: 0 };
    expect(decide(base({ event: ev({ isText: false, text: null, msgType: "chat.photo", attachment: photo }) })).act).toBe("reply");
    expect(decide(base({ event: ev({ isText: false, text: null, msgType: "chat.voice" }) }))).toMatchObject({ act: "handoff" });
    // Chỉ sticker: im, không chuyển người thật; sticker kèm chữ: trả lời.
    expect(decide(base({ event: ev({ isText: false, text: null, msgType: "chat.sticker" }) }))).toMatchObject({ act: "skip", reason: expect.stringMatching(/sticker/) });
    expect(decide(base({ event: ev({ isText: false, text: "Bạn có dạy cái này k", nonText: "readable" }) })).act).toBe("reply");
    const g = { thread_id: "9", thread_type: "group" as const, assigned_profile_id: null, assigned_off: 0, handoff_until: 0 };
    const gev = (o: Partial<InboundEvent>) => ev({ threadId: "9", threadType: "group", senderId: "u5", ...o });
    expect(decide(base({ conv: g, event: gev({ isText: false, text: null, attachment: photo }) })).act).toBe("skip");
    expect(decide(base({ conv: g, event: gev({ isText: false, text: "cái này giá sao ạ", mentions: [OWN], nonText: "readable" }) })).act).toBe("reply");
    // Ảnh kèm chữ nói chuyện tiền: vẫn chuyển người thật.
    expect(decide(base({ event: ev({ isText: false, text: "em chuyển khoản rồi nhé", nonText: "readable" }) }))).toMatchObject({ act: "handoff" });
  });

  it("chuyển người thật theo chủ đề, có và không dấu; ảnh trong chat riêng cũng chuyển", () => {
    expect(decide(base({ event: ev({ text: "Chị chuyển khoản rồi nhé em" }) }))).toMatchObject({ act: "handoff", reason: "Liên quan tiền đã chuyển" });
    expect(decide(base({ event: ev({ text: "toi muon khieu nai" }) }))).toMatchObject({ act: "handoff", reason: "Khiếu nại / đòi tiền" });
    expect(decide(base({ event: ev({ isText: false, text: null }) }))).toMatchObject({ act: "handoff" });
    expect(handoffTopic("Cho xin số tài khoản")).toBe("Thông tin tài chính");
    expect(handoffTopic("Lịch học tuần sau thế nào?")).toBeNull();
    expect(fold("Đã Thanh  TOÁN")).toBe("da thanh toan");
  });

  it("khách xin dừng nhắn (đúng cả câu)", () => {
    expect(decide(base({ event: ev({ text: "Dừng nhắn." }) })).act).toBe("opt_out");
    expect(decide(base({ event: ev({ text: "Em dừng nhắn cho anh lúc 10h nhé" }) })).act).toBe("reply");
  });

  it("đọc dấu im lặng / chuyển người trong câu AI trả", () => {
    expect(parseReply("[[IM_LANG]]")).toEqual({ text: "", silent: true, handoff: false });
    expect(parseReply("Dạ, em chuyển chị Thảo nhé. [[CHUYEN_NGUOI]]")).toEqual({ text: "Dạ, em chuyển chị Thảo nhé.", silent: false, handoff: true });
    expect(parseReply("**Dạ** giá là 1tr")).toMatchObject({ text: "Dạ giá là 1tr" });
  });
});

function setup(opts: { reply?: string | Error; sendMode?: "draft" | "auto"; connected?: boolean; mediaDir?: string } = {}) {
  const db = openDb(":memory:");
  const inbox = new Inbox(db, 1);
  const profiles = new ProfileStore(db);
  const store = new AssistantStore(db);
  profiles.update(1, { name: "CSKH", tag: "Bot CSKH", identity: { voice: "Xưng em, gọi anh/chị." }, sendMode: opts.sendMode ?? "auto", applies: "both", priority: 1 });
  const sent: { thread: string; text: string }[] = [];
  const sentOpts: unknown[] = [];
  const calls: GenerateRequest[] = [];
  const labelWrites: { thread: string; target: string | null }[] = [];
  let labels: unknown[] | null = [{ text: "Bot CSKH", conversations: ["u1", "g9"] }];
  const acc: ReplierAccount = {
    accountId: 1,
    inbox,
    ownId: () => OWN,
    ownerName: () => "chị Thảo",
    isConnected: () => opts.connected ?? true,
    labels: async () => labels,
    groupName: async () => "Nhóm học viên",
    sendText: async (thread, _t, text, o) => {
      sent.push({ thread, text });
      sentOpts.push(o ?? {});
      return [`s${sent.length}`];
    },
    setLabel: async (thread, _t, target) => {
      labelWrites.push({ thread, target });
    },
    salutation: (userId) => (userId === "u1" ? "chị" : "bạn"),
    mediaDir: opts.mediaDir,
  };
  const engine: Engine = {
    kind: "codex",
    generate: async (req) => {
      calls.push(req);
      if (opts.reply instanceof Error) throw opts.reply;
      return opts.reply ?? "Dạ khoá học là 1.999.000đ ạ.";
    },
  };
  const replier = new Replier(profiles, store, () => acc, () => engine, { batchMs: 0, now: () => NOW });
  const receive = async (e: InboundEvent) => {
    inbox.recordInbound(e, { conversationName: e.displayName });
    await replier.process(1, e);
  };
  return { db, inbox, store, replier, sent, sentOpts, calls, labelWrites, receive, setLabels: (l: unknown[] | null) => (labels = l) };
}

describe("luồng trả lời", () => {
  it("tự gửi: gọi AI với khung + tính cách + lịch sử, gửi và ghi là tin của trợ lý", async () => {
    const t = setup();
    await t.receive(ev());
    expect(t.sent).toEqual([{ thread: "u1", text: "Dạ khoá học là 1.999.000đ ạ." }]);
    expect(t.calls[0].system).toContain('vai trò "CSKH"');
    expect(t.calls[0].system).toContain("Xưng em, gọi anh/chị.");
    expect(t.calls[0].system).toContain("chị Thảo");
    // Người nhắn u1 có giới tính nữ trong hồ sơ → khung dặn gọi là "chị".
    expect(t.calls[0].system).toContain('là "chị", xưng em');
    expect(t.calls[0].messages.at(-1)).toEqual({ role: "user", content: "Khoá học bao nhiêu tiền?" });
    expect(t.inbox.messages("u1").at(-1)).toMatchObject({ direction: "out", source: "ai" });
  });

  it("soạn nháp: không gửi, tạo nháp; chủ duyệt (có sửa) thì gửi", async () => {
    const t = setup({ sendMode: "draft" });
    await t.receive(ev());
    expect(t.sent).toHaveLength(0);
    const [d] = t.store.pending(1, "u1");
    expect(d.text).toBe("Dạ khoá học là 1.999.000đ ạ.");
    await t.replier.sendDraft(d.id, "Dạ khoá học hiện là 1.999.000đ ạ, anh cần em gửi lịch học không?");
    expect(t.sent[0].text).toMatch(/gửi lịch học/);
    expect(t.store.draft(d.id)?.status).toBe("sent");
  });

  it("nháp lịch gửi do AI soạn: không bị nháp trả lời thay, duyệt thì gửi kèm @All và mức độ", async () => {
    const t = setup({ sendMode: "draft" });
    t.inbox.ensureConversation("g9", "group", "Nhóm học viên");
    const sd = t.store.addScheduleDraft(1, "g9", null, "Mẹo hôm nay", 7, { mentionAll: true, urgency: 2 }, NOW);
    expect(sd).toMatchObject({ origin: "schedule", scheduleId: 7, sendOpts: { mentionAll: true, urgency: 2 } });
    t.store.addDraft(1, "g9", 1, "Dạ em trả lời", false, NOW);
    expect(t.store.pending(1, "g9").map((d) => d.origin).sort()).toEqual(["reply", "schedule"]);
    // Lượt sau của cùng lịch thay nháp cũ chưa duyệt.
    const sd2 = t.store.addScheduleDraft(1, "g9", null, "Mẹo ngày mai", 7, { mentionAll: true, urgency: 2 }, NOW + 1);
    expect(t.store.draft(sd.id)?.status).toBe("superseded");
    await t.replier.sendDraft(sd2.id);
    expect(t.sent.at(-1)).toEqual({ thread: "g9", text: "Mẹo ngày mai" });
    expect(t.sentOpts.at(-1)).toMatchObject({ mentionAll: true, urgency: 2 });
    expect(t.inbox.messages("g9").at(-1)?.text).toBe("@All Mẹo ngày mai");
  });

  it("nhóm tự trả lời: AI im thì thôi, AI đòi chuyển người thì cũng im (không khoá nhóm), quá 4 tin/giờ thì không gọi AI", async () => {
    const t = setup({ reply: "Dạ lịch học tối thứ 3 lúc 20h ạ." });
    const gq = (text: string) => ev({ threadId: "g9", threadType: "group", senderId: "u5", displayName: "Tú", text, messageId: `q${Math.random()}` });
    t.inbox.ensureConversation("g9", "group", "Nhóm học viên");
    t.inbox.setGroupAuto("g9", true);
    await t.receive(gq("Cho em hỏi lịch học thế nào ạ?"));
    expect(t.sent.at(-1)).toEqual({ thread: "g9", text: "Dạ lịch học tối thứ 3 lúc 20h ạ." });
    expect(t.calls.at(-1)!.system).toContain("KHÔNG gọi tên bạn");
    for (let i = 0; i < 3; i++) await t.receive(gq(`Hỏi thêm ${i} được không ạ?`));
    const calls = t.calls.length;
    await t.receive(gq("Còn câu nữa được không ạ?"));
    expect(t.calls.length).toBe(calls);
    expect(t.inbox.conversation("g9")?.handoff_until).toBe(0);
  });

  it("nhóm: trợ lý trả lời ai thì người đó hỏi tiếp không cần tag; người khác vẫn phải gọi", async () => {
    const t = setup({ reply: "Dạ tối nay 20h ạ." });
    let tick = 0;
    const g = (o: Partial<InboundEvent>) => ev({ threadId: "g9", threadType: "group", displayName: "Tú", messageId: `f${Math.random()}`, receivedAt: NOW + ++tick * 1000, ...o });
    t.inbox.ensureConversation("g9", "group", "Nhóm học viên");
    await t.receive(g({ senderId: "u5", text: "Lịch học tối nay mấy giờ ạ", mentions: [OWN] }));
    expect(t.sent).toHaveLength(1);
    await t.receive(g({ senderId: "u5", text: "Vậy có ghi hình lại không" }));
    expect(t.sent).toHaveLength(2);
    await t.receive(g({ senderId: "u6", text: "Vậy có ghi hình lại không" }));
    expect(t.sent).toHaveLength(2);
    await t.receive(g({ senderId: "u6", text: "Trợ lý ơi có ghi hình không ạ" }));
    expect(t.sent).toHaveLength(3);
  });

  it("nhóm: trần tự gửi tính theo từng người — một người hỏi dồn thì giữ nháp, người khác vẫn được trả lời", async () => {
    const t = setup({ reply: "Dạ em trả lời ạ." });
    let tick = 0;
    const g = (senderId: string, i: number) =>
      ev({ threadId: "g9", threadType: "group", senderId, displayName: senderId, text: `Câu ${i}`, mentions: [OWN], messageId: `c${Math.random()}`, receivedAt: NOW + ++tick * 1000 });
    t.inbox.ensureConversation("g9", "group", "Nhóm học viên");
    for (let i = 0; i < 6; i++) await t.receive(g("u5", i));
    expect(t.sent).toHaveLength(6);
    await t.receive(g("u5", 7));
    expect(t.sent).toHaveLength(6);
    expect(t.store.pending(1, "g9")).toHaveLength(1);
    await t.receive(g("u6", 1));
    expect(t.sent).toHaveLength(7);
  });

  it("giới hạn chủ tự đặt thay mức mặc định", async () => {
    const t = setup({ reply: "Dạ em trả lời ạ." });
    t.replier.limits = () => ({ privateHour: 6, privateDay: 15, groupPerSenderHour: 2, groupHour: 20, groupDay: 60, groupAutoHour: 4 });
    let tick = 0;
    const g = (i: number) =>
      ev({ threadId: "g9", threadType: "group", senderId: "u5", displayName: "u5", text: `Câu ${i}`, mentions: [OWN], messageId: `l${Math.random()}`, receivedAt: NOW + ++tick * 1000 });
    t.inbox.ensureConversation("g9", "group", "Nhóm học viên");
    for (let i = 0; i < 3; i++) await t.receive(g(i));
    expect(t.sent).toHaveLength(2);
    expect(t.store.pending(1, "g9")).toHaveLength(1);
  });

  it("AI chọn im lặng thì không gửi gì", async () => {
    const t = setup({ reply: "[[IM_LANG]]" });
    await t.receive(ev({ text: "ok cảm ơn em" }));
    expect(t.sent).toHaveLength(0);
    expect(t.store.pending(1)).toHaveLength(0);
  });

  it("AI báo chuyển người: gửi lời báo, dừng hội thoại 24h, báo chủ; tin sau không gọi AI", async () => {
    const t = setup({ reply: "Dạ em chuyển chị Thảo trao đổi trực tiếp ạ. [[CHUYEN_NGUOI]]" });
    await t.receive(ev({ text: "Anh muốn mua 5 suất cho công ty" }));
    expect(t.sent[0].text).toBe("Dạ em chuyển chị Thảo trao đổi trực tiếp ạ.");
    expect(t.inbox.conversation("u1")!.handoff_until).toBeGreaterThan(NOW);
    expect(t.store.notices(1)[0]).toMatchObject({ kind: "handoff", threadId: "u1" });
    await t.receive(ev({ text: "Em ơi?" }));
    expect(t.calls).toHaveLength(1);
  });

  it("chủ đề nhạy cảm: không gọi AI, không gửi, chỉ báo chủ", async () => {
    const t = setup();
    await t.receive(ev({ text: "Chị chuyển khoản rồi nhé" }));
    expect(t.calls).toHaveLength(0);
    expect(t.sent).toHaveLength(0);
    expect(t.store.notices(1)[0].text).toMatch(/Liên quan tiền đã chuyển/);
  });

  it("chủ nhắn tay thì nháp đang chờ bị thay và AI nhường 30 phút", async () => {
    const t = setup({ sendMode: "draft" });
    await t.receive(ev());
    expect(t.store.pending(1)).toHaveLength(1);
    const own = ev({ isSelf: true, senderId: OWN, text: "Dạ chị chờ em chút", receivedAt: NOW - 500 });
    t.inbox.recordInbound(own);
    t.replier.onInbound(1, own, false);
    expect(t.store.pending(1)).toHaveLength(0);
    await t.receive(ev({ text: "Còn chỗ không em?" }));
    expect(t.calls).toHaveLength(1);
  });

  it("chủ chen một tin rồi bật lại trợ lý: trợ lý trả lời tiếp ngay, không chờ hết 30 phút", async () => {
    const t = setup({ sendMode: "auto" });
    const own = ev({ isSelf: true, senderId: OWN, text: "Dạ để em gửi chị lịch nhé", receivedAt: NOW - 60_000 });
    t.inbox.recordInbound(own);
    await t.receive(ev({ text: "Còn chỗ tối nay không em?", receivedAt: NOW - 30_000 }));
    expect(t.calls).toHaveLength(0); // đang nhường vì chủ vừa nhắn
    expect(t.inbox.ownerTakeoverAt("u1")).toBe(NOW - 60_000);

    // Chủ bấm "Cho trợ lý trả lời tiếp": tin cuối là của khách nên trợ lý trả lời luôn tin đó.
    t.inbox.resumeAi("u1", NOW);
    expect(t.inbox.ownerTakeoverAt("u1")).toBe(0);
    expect(await t.replier.answerNow(1, "u1")).toBe(true);
    expect(t.calls).toHaveLength(1);
    expect(t.sent).toHaveLength(1);

    // Tin cuối giờ là của trợ lý: bấm lại không làm gì, chờ khách nhắn tiếp.
    expect(await t.replier.answerNow(1, "u1")).toBe(false);
    await t.receive(ev({ text: "Ok em giữ cho chị 1 chỗ", receivedAt: NOW + 1000 }));
    expect(t.calls).toHaveLength(2);
  });

  it("khách gửi tin thoại (chờ người thật) rồi nhắn thêm chữ; chủ bật lại sau hơn 10 phút: trợ lý trả lời tin chữ mới nhất, không chuyển người lại", async () => {
    const t = setup({ sendMode: "auto" });
    // Tin thoại làm trợ lý chuyển người, khách nhắn thêm chữ lúc đang chờ — tất cả đã hơn 10 phút.
    t.inbox.recordInbound(ev({ messageId: "v1", text: null, isText: false, msgType: "chat.voice", receivedAt: NOW - 20 * 60_000 }));
    t.inbox.setHandoff("u1", NOW + 86_400_000, "Khách gửi tin thoại");
    t.inbox.recordInbound(ev({ messageId: "t1", text: "Nhà thuốc", receivedAt: NOW - 16 * 60_000 }));
    t.inbox.recordInbound(ev({ messageId: "t2", text: "Bất động sản", receivedAt: NOW - 15 * 60_000 }));
    t.inbox.resumeAi("u1", NOW);
    expect(await t.replier.answerNow(1, "u1")).toBe(true);
    expect(t.calls).toHaveLength(1);
    expect(t.sent).toHaveLength(1);
    expect(t.inbox.conversation("u1")!.handoff_until).toBe(0);
  });

  it("chỉ có tin thoại chưa ai trả lời: bật lại không tự chuyển người lại, chờ khách nhắn chữ", async () => {
    const t = setup({ sendMode: "auto" });
    await t.receive(ev({ text: null, isText: false, msgType: "chat.voice", receivedAt: NOW - 60_000 }));
    t.inbox.resumeAi("u1", NOW);
    expect(await t.replier.answerNow(1, "u1")).toBe(false);
    expect(t.inbox.conversation("u1")!.handoff_until).toBe(0);
  });

  it("bật lại trợ lý rồi chủ lại nhắn tay: trợ lý lại nhường như thường", async () => {
    const t = setup({ sendMode: "auto" });
    t.inbox.recordInbound(ev({ isSelf: true, senderId: OWN, text: "Dạ em chào chị", receivedAt: NOW - 300_000 }));
    t.inbox.resumeAi("u1", NOW - 120_000); // bật lại sau tin chủ ở trên
    expect(t.inbox.ownerTakeoverAt("u1")).toBe(0);
    const own = ev({ isSelf: true, senderId: OWN, text: "Chị ơi em gọi chị nhé", receivedAt: NOW - 60_000 });
    t.inbox.recordInbound(own);
    expect(t.inbox.ownerTakeoverAt("u1")).toBe(NOW - 60_000);
    await t.receive(ev({ text: "Ừ em gọi đi" }));
    expect(t.calls).toHaveLength(0);
  });

  it("AI lỗi: không gửi gì, báo chủ", async () => {
    const t = setup({ reply: new Error("hết hạn mức") });
    await t.receive(ev());
    expect(t.sent).toHaveLength(0);
    expect(t.store.notices(1)[0]).toMatchObject({ kind: "error", text: expect.stringMatching(/hết hạn mức/) });
  });

  it("Zalo mất kết nối khi tự gửi: giữ thành nháp", async () => {
    const t = setup({ connected: false });
    await t.receive(ev());
    expect(t.sent).toHaveLength(0);
    expect(t.store.pending(1)).toHaveLength(1);
  });

  it("nhóm: lời chuyển người không viết vào nhóm", async () => {
    const t = setup({ reply: "Dạ em chuyển chị Thảo ạ [[CHUYEN_NGUOI]]" });
    await t.receive(ev({ threadId: "g9", threadType: "group", senderId: "u5", displayName: "Minh", mentions: [OWN], text: "@Thảo cho anh mua sỉ" }));
    expect(t.sent).toHaveLength(0);
    expect(t.inbox.conversation("g9")!.handoff_until).toBeGreaterThan(NOW);
  });

  it("nhóm nói 'trợ lý dừng lại' → gắn nhãn Không bot thật trong Zalo", async () => {
    const t = setup();
    await t.receive(ev({ threadId: "g9", threadType: "group", senderId: "u5", displayName: "Minh", text: "Trợ lý dừng lại" }));
    expect(t.labelWrites).toEqual([{ thread: "g9", target: "Không bot" }]);
    expect(t.calls).toHaveLength(0);
  });

  it("lệnh trong My Documents tạm dừng / chạy lại", async () => {
    const t = setup();
    const cmd = (text: string) => t.replier.onInbound(1, ev({ threadId: OWN, senderId: OWN, isSelf: true, text }), false);
    cmd("Tạm dừng trợ lý");
    expect(t.store.isPaused(1)).toBe(true);
    await t.receive(ev());
    expect(t.calls).toHaveLength(0);
    cmd("trợ lý chạy lại");
    expect(t.store.isPaused(1)).toBe(false);
  });
});

describe("ảnh / file khách gửi trong lịch sử đưa cho AI", () => {
  it("ảnh gần nhất đi kèm tin (có nhãn [Ảnh n]), chữ trong file nằm trong <noi_dung_file>; khung có luật chứng từ tiền", async () => {
    const fsm = await import("node:fs");
    const osm = await import("node:os");
    const pm = await import("node:path");
    const dir = fsm.mkdtempSync(pm.join(osm.tmpdir(), "cdn-rep-"));
    fsm.writeFileSync(pm.join(dir, "p1.jpg"), Buffer.from([0xff, 0xd8, 0xff]));
    const t = setup({ mediaDir: dir });
    t.inbox.recordInbound(ev({ messageId: "f1", isText: false, text: null, msgType: "share.file", receivedAt: NOW - 3000 }));
    t.inbox.setAttachment("u1", "f1", JSON.stringify({ kind: "file", file: "f1.txt", name: "don.txt", mime: "", size: 9, text: "3 áo size M" }));
    t.inbox.recordInbound(ev({ messageId: "p1", isText: false, text: null, msgType: "chat.photo", receivedAt: NOW - 2000 }));
    t.inbox.setAttachment("u1", "p1", JSON.stringify({ kind: "image", file: "p1.jpg", name: "", mime: "image/jpeg", size: 3 }));
    await t.receive(ev({ text: "Mẫu này còn không ạ", receivedAt: NOW - 1000 }));
    const last = t.calls[0].messages.at(-1)!;
    expect(last.content).toContain('<noi_dung_file ten="don.txt">\n3 áo size M\n</noi_dung_file>');
    expect(last.content).toContain("[Ảnh 1 khách gửi");
    expect(last.content).toContain("Mẫu này còn không ạ");
    expect(last.images).toEqual([{ path: pm.join(dir, "p1.jpg"), mime: "image/jpeg" }]);
    expect(t.calls[0].system).toMatch(/biên lai, ảnh chụp chuyển khoản/);
  });

  it("không có thư mục ảnh hoặc tải lỗi: AI chỉ thấy nhãn, không có ảnh đính kèm", async () => {
    const t = setup();
    t.inbox.recordInbound(ev({ messageId: "p2", isText: false, text: null, msgType: "chat.photo", receivedAt: NOW - 2000 }));
    t.inbox.setAttachment("u1", "p2", JSON.stringify({ kind: "image", file: "", name: "", mime: "", size: 0, error: "Zalo trả lỗi 404 khi tải" }));
    await t.receive(ev({ text: "Chị gửi ảnh rồi đó", receivedAt: NOW - 1000 }));
    const last = t.calls[0].messages.at(-1)!;
    expect(last.content).toContain("không xem được: Zalo trả lỗi 404");
    expect(last.images).toBeUndefined();
  });

  it("khách trích dẫn tin cũ: AI thấy nội dung tin đó và biết là tin của ai", async () => {
    const t = setup();
    await t.receive(ev({ text: "Ok em, 3h nhé", receivedAt: NOW - 1000, quote: { msgId: "9", ownerId: OWN, from: "Thảo", text: "Chiều thứ 5 chị rảnh không ạ?", kind: "" } }));
    expect(t.calls[0].messages.at(-1)!.content).toBe('[Trích dẫn tin cũ của bên bạn: "Chiều thứ 5 chị rảnh không ạ?"]\nOk em, 3h nhé');
  });
});
