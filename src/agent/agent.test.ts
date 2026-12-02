import { describe, expect, it } from "vitest";
import type { GenerateRequest } from "../engines/index.js";
import { decideAccess, needFor } from "../org/access.js";
import { openDb } from "../server/db.js";
import { Agent, type AgentDeps } from "./brain.js";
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
