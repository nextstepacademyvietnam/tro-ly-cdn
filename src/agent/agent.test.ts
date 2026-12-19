import { describe, expect, it } from "vitest";
import type { GenerateRequest } from "../engines/index.js";
import { decideAccess, needFor } from "../org/access.js";
import { openDb } from "../server/db.js";
import { Agent, type AgentDeps, parseLevels } from "./brain.js";
import { AgentStore } from "./store.js";
import { parseAgentReply } from "./tools.js";

/** Máy AI giả: trả lần lượt các câu soạn sẵn, ghi lại yêu cầu. */
function fakeEngine(replies: string[]) {
  const calls: GenerateRequest[] = [];
  return {
    calls,
    engine: { kind: "anthropic-api" as const, generate: async (req: GenerateRequest) => (calls.push(structuredClone(req)), replies.shift() ?? "") },
  };
}

function setup(replies: string[]) {
  const db = openDb(":memory:");
  const store = new AgentStore(db);
  const fe = fakeEngine(replies);
  const executed: unknown[] = [];
  const acc = {
    accountId: 1,
    inbox: { conversations: () => [], conversation: () => undefined, waitingReplies: () => new Map() },
    ownId: () => "me",
    ownerName: () => "Thảo",
    isConnected: () => true,
    labels: async () => [{ text: "Đã mua 179k", conversations: ["a", "b"] }],
  };
  const deps = {
    db,
    store,
    admin: {
      findCustomers: () => [],
      execAction: async (_id: number, _acc: unknown, a: unknown) => (executed.push(a), { text: "✅ Đã tạm dừng trợ lý", undo: { what: "tạm dừng", run: () => void executed.push("undo") } }),
    },
    profiles: { list: () => [] },
    assistant: { isPaused: () => false, pending: () => [] },
    reports: { build: () => "Tin khách nhắn riêng: 42" },
    insight: { topicStats: () => [], quotes: () => [] },
    groups: { tracked: () => [], events: () => [] },
    accounts: { list: () => [{ id: 1, name: "Thu Thảo" }], account: (id: number) => (id === 1 ? acc : undefined) },
    customerBrief: () => "",
    crm: () => null,
    engine: () => fe.engine,
  } as unknown as AgentDeps;
  return { agent: new Agent(deps), store, fe, executed };
}

const input = (text: string) => ({ who: "may", text, channel: "app" as const, author: "Thảo", accounts: [1], current: 1 });

describe("đọc câu trả lời của AI", () => {
  it("tách thẻ đọc, thẻ ghi và phần chữ gửi chủ", () => {
    const p = parseAgentReply('Dạ em ghi nhận.\n<nho>Gọi chủ là chị</nho>\n<so_lieu ky="tuan"/>');
    expect(p.reads).toEqual([{ tag: "so_lieu", attrs: { ky: "tuan" }, body: "" }]);
    expect(p.writes).toEqual([{ tag: "nho", attrs: {}, body: "Gọi chủ là chị" }]);
    expect(p.text).toBe("Dạ em ghi nhận.");
  });
});

describe("Trợ lý nhân sự", () => {
  it("hỏi số liệu: gọi công cụ đọc, đưa kết quả lại cho AI rồi mới trả lời", async () => {
    const { agent, store, fe } = setup(['<so_lieu ky="ngay"/>', "Hôm nay có 42 tin khách nhắn riêng ạ."]);
    const r = await agent.chat(input("hôm nay thế nào em"));
    expect(r.text).toBe("Hôm nay có 42 tin khách nhắn riêng ạ.");
    expect(fe.calls).toHaveLength(2);
    expect(fe.calls[1]!.messages.at(-1)!.content).toContain("Tin khách nhắn riêng: 42");
    expect(fe.calls[0]!.system).toContain("Nick 1: Thu Thảo");
    expect(store.recent("may").map((m) => [m.role, m.text])).toEqual([
      ["chu", "hôm nay thế nào em"],
      ["tro_ly", "Hôm nay có 42 tin khách nhắn riêng ạ."],
    ]);
  });

  it("không lặp đọc mãi: tối đa 3 vòng đọc mỗi lượt", async () => {
    const { agent, fe } = setup(Array(10).fill('<nhan/>'));
    await agent.chat(input("nhãn"));
    expect(fe.calls).toHaveLength(4);
  });

  it("ghi nhớ và việc nhỏ: làm ngay, có thẻ Đã làm, hoàn tác được", async () => {
    const { agent, store, executed } = setup(["Dạ em nhớ rồi, em tạm dừng trợ lý luôn ạ.<nho>Gọi chủ là chị Thảo</nho><tam_dung/>"]);
    const r = await agent.chat(input("nhớ gọi chị là chị Thảo, tạm dừng trợ lý giúp chị"));
    expect(store.memories().map((m) => m.text)).toEqual(["Gọi chủ là chị Thảo"]);
    expect(executed).toEqual([{ kind: "pause" }]);
    const msg = store.get(r.messageId)!;
    expect(msg.cards).toEqual([{ kind: "done", items: ["🧠 Đã nhớ: Gọi chủ là chị Thảo", "✅ Đã tạm dừng trợ lý"], undoable: true }]);
    expect(await agent.undoMessage("may", r.messageId)).toMatch(/Đã hoàn tác/);
    expect(store.memories()).toEqual([]);
    expect(executed).toContain("undo");
    expect(store.get(r.messageId)!.cards[0]).toMatchObject({ undoable: false, undone: true });
    // Người khác không hoàn tác được việc trong cuộc trò chuyện của chủ.
    await expect(agent.undoMessage("org:ql@vd.vn", r.messageId)).rejects.toThrow();
  });

  it("mỗi người một cuộc trò chuyện; bộ nhớ có sẵn trong lời nhắc", async () => {
    const { agent, store, fe } = setup(["<nho>Báo cáo ngắn gọn</nho>Dạ.", "Chào anh."]);
    await agent.chat(input("nhớ là báo cáo ngắn gọn"));
    await agent.chat({ ...input("chào em"), who: "org:ql@vd.vn" });
    expect(store.recent("org:ql@vd.vn").map((m) => m.text)).toEqual(["chào em", "Chào anh."]);
    expect(fe.calls[1]!.system).toContain("Báo cáo ngắn gọn");
    expect(fe.calls[1]!.messages).toEqual([{ role: "user", content: "chào em" }]);
  });

  it("chưa nối máy AI thì báo rõ", async () => {
    const { agent } = setup([]);
    (agent as unknown as { d: { engine: () => null } }).d.engine = () => null;
    expect((await agent.chat(input("chào"))).text).toMatch(/chưa nối mô hình AI/);
  });
});

describe("phân quyền trang Trợ lý", () => {
  it("chỉ chủ máy, chủ công ty và quản lý", () => {
    expect(needFor("POST", "/api/agent/messages")).toBe("quan_ly");
    expect(needFor("GET", "/api/agent")).toBe("quan_ly");
    const staff = { owner: false, role: "sales", levels: new Map([[1, "quan_tri" as const]]) };
    expect(decideAccess(staff, "quan_ly", 1)).toMatchObject({ ok: false });
    expect(decideAccess({ ...staff, role: "manager" }, "quan_ly", 1)).toEqual({ ok: true });
    expect(decideAccess({ owner: true, role: "", levels: new Map() }, "quan_ly", 1)).toEqual({ ok: true });
  });
});

describe("Trợ lý lập và duyệt nhiệm vụ", () => {
  function withTasks(replies: string[]) {
    const t = setup(replies);
    const made: unknown[] = [];
    let status = "cho_duyet";
    let createdAt = 0;
    const task = () => ({ id: 7, accountId: 1, title: "Hỏi cảm nhận", goal: "feedback", brief: "", target: { kind: "label", label: "Đã mua" }, samples: ["Chào {tên}"], maxTurns: 3, replyDays: 3, startAt: 0, status, skipped: [], createdAt, report: "", finishedAt: 0 });
    const fake = {
      findGroup: () => null,
      recentNotes: () => [],
      draft: async (input: unknown) => (made.push(input), (createdAt = Date.now()), task()),
      approve: () => ((status = "dang_chay"), task()),
      cancel: () => ((status = "huy"), task()),
      store: { get: () => task(), list: () => (made.length ? [task()] : []), progress: () => ({ total: 12, sent: 0, replied: 0, needYou: 0, failed: 0, skipped: 0 }), recipients: () => [] },
    };
    (t.agent as unknown as { d: { tasks: unknown } }).d.tasks = fake;
    return { ...t, made, status: () => status, setCreated: (v: number) => (createdAt = v) };
  }

  it("lập kế hoạch: tạo nhiệm vụ chờ duyệt kèm thẻ, không tự duyệt trong cùng lượt", async () => {
    const t = withTasks([
      'Dạ em lập kế hoạch rồi ạ.<lap_nhiem_vu ten="Hỏi cảm nhận" muc_tieu="feedback" gui_toi="nhan" nhan="Đã mua"><mo_ta>Hỏi cảm nhận</mo_ta><mau>Chào {tên}</mau><mau>Dạ {tên} ơi</mau></lap_nhiem_vu><duyet_nhiem_vu ma="7"/>',
    ]);
    const r = await t.agent.chat(input("duyệt luôn kế hoạch hỏi cảm nhận khách đã mua"));
    expect(t.made).toEqual([expect.objectContaining({ target: { kind: "label", label: "Đã mua" }, samples: ["Chào {tên}", "Dạ {tên} ơi"], goal: "feedback" })]);
    expect(t.status()).toBe("cho_duyet");
    const msg = t.store.get(r.messageId)!;
    expect(msg.cards).toContainEqual({ kind: "task", taskId: 7 });
    expect(JSON.stringify(msg.cards)).toMatch(/xem kế hoạch trước/);
  });

  it("lệnh hỏng: viết lại câu trả lời theo kết quả thật, không báo đã làm xong; thẻ trong câu viết lại không chạy", async () => {
    const bad = 'Em đã lên 2 nhiệm vụ rồi ạ.<lap_nhiem_vu ten="A" gui_toi="nhom" nhom="Nhóm lạ"><mau>Chào</mau></lap_nhiem_vu>';
    const t = withTasks([bad, "Dạ chưa lập được, em không thấy nhóm **Nhóm lạ** ạ.<nho>không được ghi</nho>", bad, ""]);
    const r = await t.agent.chat(input("nhắn nhóm lạ"));
    expect(r.text).toBe("Dạ chưa lập được, em không thấy nhóm **Nhóm lạ** ạ.");
    expect(t.fe.calls[1]!.messages.at(-1)!.content).toMatch(/không tìm thấy nhóm/);
    expect(t.store.memories()).toEqual([]);
    expect(t.made).toEqual([]);
    // AI không viết lại được: dùng câu có sẵn, vẫn đúng sự thật.
    expect((await t.agent.chat(input("nhắn lại đi"))).text).toMatch(/chưa làm được/);
  });

  it("trả lời qua Zalo không còn dấu sao", async () => {
    const t = setup(["Có **42** tin ạ"]);
    const r = await t.agent.chatFromZalo({ accountId: 1, thread: "me", text: "hôm nay", author: "Thảo", allAccounts: true });
    expect(r.text).toBe("Có 42 tin ạ");
  });

  it("duyệt chỉ khi chủ nói rõ, với kế hoạch có từ trước", async () => {
    const t = withTasks(['<duyet_nhiem_vu ma="7"/>Dạ.', "Dạ kế hoạch đang chờ duyệt.", '<duyet_nhiem_vu ma="7"/>Dạ em chạy ạ.']);
    t.made.push({});
    t.setCreated(Date.now() - 60_000);
    await t.agent.chat(input("kế hoạch thế nào em"));
    expect(t.status()).toBe("cho_duyet");
    await t.agent.chat(input("ok duyệt đi em"));
    expect(t.status()).toBe("dang_chay");
  });
});

describe("Trợ lý đọc và sửa tính cách", () => {
  it("đọc đủ 3 tầng; sửa tầng 1 có hoàn tác", async () => {
    const { ProfileStore } = await import("../core/profiles.js");
    const t = setup(['<tinh_cach ma="1"/>', 'Dạ em thêm vào tầng 1 rồi ạ.<sua_tinh_cach ma="1" muc="cannot">Không hứa giảm giá</sua_tinh_cach>']);
    const db = (t.store as unknown as { db: import("../server/db.js").DB }).db;
    const profiles = new ProfileStore(db);
    profiles.update(1, { name: "CSKH", tag: "Bot CSKH", identity: { who: "Bạn là Mai", cannot: "Không hứa doanh số" }, sendMode: "draft", applies: "both", priority: 1 });
    profiles.saveFaq(1, { question: "Học online không?", answer: "Có, qua Zoom" });
    profiles.saveNote(1, { text: "Giảm 30% tới 30/12", expiresOn: "2026-12-30" });
    const d = (t.agent as unknown as { d: Record<string, unknown> }).d;
    d.profiles = profiles;
    const r = await t.agent.chat(input("thêm cho bot: không được hứa giảm giá"));
    const sys = t.fe.calls[1]!.messages.at(-1)!.content;
    expect(sys).toContain("cannot (Không được làm): Không hứa doanh số");
    expect(sys).toContain("H: Học online không? | Đ: Có, qua Zoom");
    expect(sys).toContain("Giảm 30% tới 30/12 (tới 2026-12-30)");
    expect(profiles.get(1)!.identity.cannot).toBe("Không hứa doanh số\nKhông hứa giảm giá");
    await t.agent.undoMessage("may", r.messageId);
    expect(profiles.get(1)!.identity.cannot).toBe("Không hứa doanh số");
  });
});

describe("đề xuất việc buổi sáng", () => {
  it("đọc thẻ đề xuất; 8:00 mỗi ngày một lần, ghi vào trò chuyện của chủ kèm thẻ, nhắn Zalo", async () => {
    const { parseSuggestions, MorningSuggester } = await import("./morning.js");
    expect(parseSuggestions('Chào chị.\n<de_xuat tieu_de="Hỏi thăm khách im lặng" ly_do="12 khách im 30 ngày">Nhắn các khách im lặng hơn 30 ngày</de_xuat>')).toEqual({
      text: "Chào chị.",
      items: [{ title: "Hỏi thăm khách im lặng", reason: "12 khách im 30 ngày", command: "Nhắn các khách im lặng hơn 30 ngày" }],
    });
    const db = openDb(":memory:");
    const store = new AgentStore(db);
    const kv = new Map<string, unknown>();
    const alerts: string[] = [];
    let calls = 0;
    const acc = { inbox: { conversations: () => [], waitingReplies: () => new Map(), conversation: () => undefined }, isConnected: () => true };
    // 02/12/2026 08:05 giờ VN
    let now = Date.UTC(2026, 11, 2, 1, 5);
    const m = new MorningSuggester({
      db,
      store,
      insight: { topicStats: () => [] } as never,
      groups: { tracked: () => [] } as never,
      tasks: null,
      accounts: { list: () => [{ id: 1, name: "Thu Thảo" }], account: () => acc as never },
      careDueToday: () => 3,
      alert: (_id, text) => void alerts.push(text),
      getSetting: (k) => kv.get(k) as never,
      setSetting: (k, v) => void kv.set(k, v),
      engine: () => ({ kind: "codex", generate: async (r) => (calls++, r.messages[0]!.content.includes("chăm sóc tới hạn hôm nay: 3") ? 'Chào chị.<de_xuat tieu_de="Chăm 3 khách" ly_do="3 khách tới hạn">Soạn tin chăm sóc 3 khách tới hạn</de_xuat>' : "") }),
      now: () => now,
    });
    await m.tick(Date.UTC(2026, 11, 2, 0, 30)); // 07:30: chưa tới giờ
    expect(calls).toBe(0);
    await m.tick(now);
    await m.tick(now + 60_000); // cùng ngày: không đề xuất lại
    expect(calls).toBe(1);
    const msg = store.recent("may").at(-1)!;
    expect(msg.cards).toEqual([{ kind: "suggest", items: [{ title: "Chăm 3 khách", reason: "3 khách tới hạn", command: "Soạn tin chăm sóc 3 khách tới hạn" }] }]);
    expect(alerts[0]).toMatch(/1\. Chăm 3 khách — 3 khách tới hạn/);
    now += 86_400_000;
    await m.tick(now);
    expect(calls).toBe(2);
  });
});

describe("đoạn chat và file gửi kèm", () => {
  it("mỗi đoạn chat một lịch sử, tên tự đặt theo câu đầu; Zalo vào đoạn riêng", async () => {
    const t = setup(["Dạ chào chị.", "Dạ em đây.", "Dạ."]);
    const a = t.store.createThread("may");
    const b = t.store.createThread("may");
    await t.agent.chat({ ...input("Bảng giá khoá 2027 thế nào em"), threadId: a });
    await t.agent.chat({ ...input("chào em"), threadId: b });
    expect(t.fe.calls[1]!.messages).toEqual([{ role: "user", content: "chào em" }]);
    expect(t.store.threads("may").find((x) => x.id === a)!.title).toBe("Bảng giá khoá 2027 thế nào em");
    await t.agent.chatFromZalo({ accountId: 1, thread: "cloud", text: "hôm nay thế nào", author: "Thảo", allAccounts: true });
    expect(t.store.threads("may").find((x) => x.kind === "zalo")).toBeTruthy();
  });

  it("gửi file: AI đọc nội dung, đề xuất lưu thành thẻ có ô tick; chỉ lưu mục được chọn, hoàn tác được", async () => {
    const { ProfileStore } = await import("../core/profiles.js");
    const t = setup([
      'Dạ file có 3 khoá, giá mới từ 01/01. Em đề xuất:<de_xuat_luu><tai_lieu ma="1" tep="1"/><hoi_dap ma="1"><hoi>Khoá PRO giá bao nhiêu?</hoi><dap>1.999.000đ</dap></hoi_dap><thong_tin ma="1" het_han="2026-12-31">Giảm 20% đăng ký sớm</thong_tin><go_hoi_dap ma="1" so="999"/></de_xuat_luu>',
    ]);
    const db = (t.store as unknown as { db: import("../server/db.js").DB }).db;
    const profiles = new ProfileStore(db);
    profiles.update(1, { name: "CSKH", tag: "Bot CSKH", identity: { who: "Mai" }, sendMode: "draft", applies: "both", priority: 1 });
    (t.agent as unknown as { d: Record<string, unknown> }).d.profiles = profiles;
    const f = t.store.addFile("may", "Bang-gia.pdf", "Khoá PRO: 1.999.000đ. Khoá 179k...", 1234);
    const r = await t.agent.chat({ ...input("Em đọc file này"), files: [f.id] });
    expect(t.fe.calls[0]!.messages.at(-1)!.content).toContain('<tep ma="1" ten="Bang-gia.pdf"');
    const card = t.store.get(r.messageId)!.cards.find((c) => c.kind === "save")!;
    expect(card.kind === "save" && card.items.map((x) => x.label)).toEqual([
      'Tài liệu cho "CSKH": Bang-gia.pdf (34 ký tự)',
      'Hỏi đáp (tầng 2) cho "CSKH": Khoá PRO giá bao nhiêu?',
      'Thông tin có hạn (tầng 3) cho "CSKH": Giảm 20% đăng ký sớm — tới 2026-12-31',
    ]); // mục gỡ hỏi đáp mã 999 không có thật → bỏ
    expect(profiles.files(1)).toEqual([]); // chưa chọn thì chưa lưu
    await t.agent.saveProposal("may", r.messageId, [0, 1], [1], "Thảo");
    expect(profiles.files(1).map((x) => x.name)).toEqual(["Bang-gia.pdf"]);
    expect(t.executed).toEqual([{ kind: "faq", profileId: 1, question: "Khoá PRO giá bao nhiêu?", answer: "1.999.000đ" }]);
    expect(profiles.notes(1)).toEqual([]);
    await t.agent.undoMessage("may", r.messageId);
    expect(profiles.files(1)).toEqual([]);
    expect(t.executed).toContain("undo");
  });
});

describe("Trợ lý và mức tiềm năng khách", () => {
  function withLeads(replies: string[]) {
    const t = setup(replies);
    const asked: string[][] = [];
    const leads = {
      counts: () => ({ chua: 10, tiem_nang: 3, rat: 2, san_sang: 1, da_mua: 4, khong_phu_hop: 0 }),
      rising: () => [{ threadId: "b", name: "Bình", level: "san_sang", prevLevel: "rat", score: 75, changedAt: Date.now() - 3_600_000, why: "Hỏi cách thanh toán" }],
      byLevels: (_id: number, levels: string[]) => (
        asked.push(levels),
        [
          { threadId: "b", name: "Bình", level: "san_sang", score: 75, decay: 1, reasons: [{ signal: "hoi_thanh_toan", label: "Hỏi cách thanh toán, chuyển khoản", points: 30, at: 0, quote: "cho em xin stk", source: "auto" }] },
          { threadId: "a", name: "An", level: "rat", score: 50, decay: 1, reasons: [] },
        ]
      ),
      get: () => null,
    };
    (t.agent as unknown as { d: { leads: unknown } }).d.leads = leads;
    return { ...t, asked };
  }

  it("đọc mức: lời nhắc có số khách mỗi mức; thẻ <tiem_nang> trả danh sách kèm lý do", async () => {
    const t = withLeads(['<tiem_nang muc="rất tiềm năng, sẵn sàng mua" ngay="7"/>', "Tuần này có 1 khách vừa lên Sẵn sàng mua: Bình ạ."]);
    await t.agent.chat(input("tuần này có bao nhiêu khách nóng?"));
    expect(t.fe.calls[0]!.system).toContain("Khách theo mức tiềm năng: Sẵn sàng mua 1, Rất tiềm năng 2, Tiềm năng 3, Đã mua 4");
    expect(t.asked).toEqual([["rat", "san_sang"]]);
    const res = t.fe.calls[1]!.messages.at(-1)!.content;
    expect(res).toContain("Vừa lên Rất tiềm năng / Sẵn sàng mua trong 7 ngày (vẫn đang ở mức đó): 1 — Bình (Sẵn sàng mua");
    expect(res).toContain('- Bình: Sẵn sàng mua, 75 điểm — hỏi cách thanh toán, chuyển khoản ("cho em xin stk")');
  });

  it("giao việc theo mức: lập nhiệm vụ gửi tới khách theo mức, không nhắn khách Không phù hợp", async () => {
    const t = withLeads([
      '<lap_nhiem_vu ten="Hỏi thăm khách nóng" muc_tieu="hoi_tham" gui_toi="tiem_nang" muc="rat,san_sang"><mau>Dạ chào {xưng hô} {tên}</mau></lap_nhiem_vu>Dạ kế hoạch sẵn rồi ạ.',
      '<lap_nhiem_vu gui_toi="tiem_nang" muc="khong_phu_hop"><mau>Chào</mau></lap_nhiem_vu>',
    ]);
    const made: unknown[] = [];
    (t.agent as unknown as { d: { tasks: unknown } }).d.tasks = {
      draft: async (x: unknown) => (made.push(x), { id: 9, title: "Hỏi thăm khách nóng", target: (x as { target: unknown }).target, samples: [], goal: "hoi_tham", status: "cho_duyet", brief: "", skipped: [], startAt: 0, maxTurns: 3, replyDays: 3, createdAt: 0 }),
      recentNotes: () => [],
      store: { list: () => [], progress: () => ({ total: 3 }) },
    };
    await t.agent.chat(input("nhắn hỏi thăm những khách Rất tiềm năng và Sẵn sàng mua chưa mua"));
    expect(made).toEqual([expect.objectContaining({ target: { kind: "lead", levels: ["rat", "san_sang"], desc: "khách mức Rất tiềm năng + Sẵn sàng mua" } })]);
    const r = await t.agent.chat(input("nhắn khách không phù hợp"));
    expect(made).toHaveLength(1);
    expect(JSON.stringify(t.store.get(r.messageId)!.cards)).toMatch(/không nhắn khách Không phù hợp/);
  });

  it("đọc tên mức chủ gõ tự nhiên", () => {
    expect(parseLevels("rat,san_sang")).toEqual(["rat", "san_sang"]);
    expect(parseLevels("Rất tiềm năng và Sẵn sàng mua")).toEqual(["rat", "san_sang"]);
    expect(parseLevels("tiem_nang; da_mua")).toEqual(["tiem_nang", "da_mua"]);
    expect(parseLevels("linh tinh")).toBeNull();
    expect(parseLevels("")).toBeNull();
  });
});
