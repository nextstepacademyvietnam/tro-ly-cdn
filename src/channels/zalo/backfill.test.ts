import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadType as ZThreadType } from "zca-js";
import { openDb } from "../../server/db.js";
import { SecretBox } from "../../server/secrets.js";
import { Settings } from "../../server/settings.js";
import { ZaloService } from "./service.js";

/** Listener giả của zca-js: ghi lại lệnh xin tin cũ, phát sự kiện như Zalo thật. */
class FakeListener extends EventEmitter {
  asked: { type: number; lastId: string | null }[] = [];
  start() {}
  stop() {}
  requestOldMessages(type: number, lastId: string | null = null) {
    this.asked.push({ type, lastId });
  }
}
const fakeApi = (listener: FakeListener) => ({ listener, getOwnId: () => "me", fetchAccountInfo: async () => ({ profile: { displayName: "Nick" } }) });
const userMsg = (threadId: string, msgId: string, ts: number, content = "chào", isSelf = false) => ({
  type: 0,
  threadId,
  isSelf,
  data: { msgId, ts: String(ts), content, uidFrom: isSelf ? "me" : threadId, dName: "Khách", msgType: "webchat" },
});

afterEach(() => vi.useRealTimers());

describe("lấy bù tin nhắn lúc mất kết nối", () => {
  const setup = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cdn-bf-"));
    const db = openDb(":memory:");
    const settings = new Settings(db, new SecretBox(Buffer.alloc(32, 1)));
    const svc = new ZaloService(db, settings, dir, 1);
    const listener = new FakeListener();
    const attach = (svc.channel as unknown as { attach(api: unknown): Promise<void> }).attach.bind(svc.channel);
    return { db, svc, listener, attach };
  };

  it("mỗi lần kết nối mở: xin Zalo tin sau tin cuối đã lưu (riêng và nhóm); ghi tin mới, bỏ tin cũ hơn mốc và tin trùng", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const { svc, listener, attach } = setup();
    const t0 = Date.now() - 3 * 3600_000;
    svc.inbox.recordInbound({ ...baseEvent("k1", "100", t0) });
    await attach(fakeApi(listener));
    listener.emit("cipher_key", "key");
    vi.advanceTimersByTime(2_000);
    expect(listener.asked).toEqual([
      { type: ZThreadType.User, lastId: "100" },
      { type: ZThreadType.Group, lastId: null },
    ]);
    const seen: string[] = [];
    svc.onRecorded = (e) => seen.push(e.messageId);
    // Zalo trả cả tin cũ (trước mốc), tin trùng, và 2 tin lúc mất kết nối (không theo thứ tự).
    listener.emit(
      "old_messages",
      [userMsg("k1", "102", Date.now() - 60_000), userMsg("k1", "90", t0 - 86_400_000), userMsg("k1", "100", t0), userMsg("k1", "101", Date.now() - 2 * 3600_000)],
      ZThreadType.User,
    );
    await vi.waitFor(() => expect(svc.inbox.messages("k1", 50).map((m) => m.zalo_msg_id)).toEqual(["100", "101", "102"]));
    // Trợ lý AI chỉ nhận tin bù còn mới (≤ 10 phút); tin 2 tiếng trước chỉ nằm trong hộp thư.
    await vi.waitFor(() => expect(seen).toEqual(["102"]));
  });
});

function baseEvent(threadId: string, messageId: string, at: number) {
  return {
    threadId,
    threadType: "user" as const,
    senderId: threadId,
    displayName: "Khách",
    messageId,
    text: "tin cũ",
    isText: true,
    isSelf: false,
    mentions: [],
    msgType: "webchat",
    receivedAt: at,
  };
}

