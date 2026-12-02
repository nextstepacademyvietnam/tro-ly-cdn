import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { Bot, Brain, Check, LoaderCircle, Send, Sun, Trash2, Undo2 } from "lucide-react";
import { api } from "../api";
import { timeAndDay } from "../ui";
import { TaskCard } from "./TasksPage";

type Card =
  | { kind: "done"; items: string[]; undoable: boolean; undone?: boolean }
  | { kind: "task"; taskId: number }
  | { kind: "suggest"; items: { title: string; reason: string; command: string }[] };
interface Msg {
  id: number;
  role: "chu" | "tro_ly";
  channel: "app" | "zalo";
  author: string;
  text: string;
  cards: Card[];
  createdAt: number;
}
interface Memory {
  id: number;
  text: string;
  createdAt: number;
}
interface AgentState {
  messages: Msg[];
  memories: Memory[];
  busy: boolean;
  busySince: number;
}

/** Gợi ý câu lệnh cho người mới (bấm là gửi). */
const SUGGESTIONS = [
  "Hôm nay thế nào em?",
  "Nhắn từng người trong nhóm … hỏi cảm nhận về buổi học vừa rồi",
  "Bot còn thiếu kiến thức gì, em đề xuất giúp chị",
  "Có khách nào đang chờ chị không?",
  "Tuần này khách hay hỏi gì nhất?",
  "Tìm các khách hỏi giá trong 7 ngày qua",
  "Các nhóm Zalo tuần này có ai vào ra không?",
];

/**
 * Trang Trợ lý: trò chuyện với trợ lý nhân sự. Hỏi số liệu, khách, tin nhắn; giao việc nhỏ (gắn nhãn, thêm kiến thức,
 * lưu CRM, ghi nhớ). Cùng cuộc trò chuyện với lệnh qua Zalo (Cloud của tôi).
 */
export function AgentPage({ onNeedEngine, onOpenTask }: { onNeedEngine: () => void; onOpenTask: (id: number) => void }) {
  const [state, setState] = useState<AgentState | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [showMemory, setShowMemory] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  const load = useCallback(async () => {
    try {
      setState(await api<AgentState>("/api/agent"));
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  // Đang trả lời: hỏi lại mỗi 1,5 giây; rảnh thì 8 giây (để thấy tin gõ từ Zalo Cloud).
  const busy = sending || !!state?.busy;
  useEffect(() => {
    const t = setInterval(() => void load(), busy ? 1500 : 8000);
    return () => clearInterval(t);
  }, [busy, load]);
  useEffect(() => {
    const n = state?.messages.length ?? 0;
    if (n !== lastCount.current) endRef.current?.scrollIntoView({ behavior: lastCount.current ? "smooth" : "auto", block: "end" });
    lastCount.current = n;
  }, [state?.messages.length, busy]);

  const send = async (value = text) => {
    const t = value.trim();
    if (!t || busy) return;
    setSending(true);
    setError("");
    setText("");
    try {
      await api("/api/agent/messages", { body: { text: t } });
      await load();
    } catch (err) {
      setError((err as Error).message);
      setText(t);
    } finally {
      setSending(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send();
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };
  const undo = async (id: number) => {
    try {
      await api(`/api/agent/messages/${id}/undo`, { method: "POST" });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const forget = async (id: number) => {
    await api(`/api/agent/memory/${id}`, { method: "DELETE" }).catch((err) => setError((err as Error).message));
    await load();
  };
  const suggest = async () => {
    setSuggesting(true);
    setError("");
    try {
      await api("/api/agent/suggest", { method: "POST" });
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSuggesting(false);
    }
  };
  const clear = async () => {
    if (!confirm("Xoá toàn bộ cuộc trò chuyện với trợ lý? Những điều trợ lý đã nhớ vẫn giữ.")) return;
    await api("/api/agent/messages", { method: "DELETE" });
    await load();
  };

  if (!state) return <div className="muted">{error || "Đang tải…"}</div>;
  const empty = state.messages.length === 0;
  const engineMissing = state.messages.at(-1)?.text.includes("chưa nối mô hình AI");

  return (
    <div className="agent">
      <div className="agent-head">
        <div>
          <h2>Trợ lý</h2>
          <p className="muted small">Hỏi số liệu, khách, tin nhắn; giao việc nhắn cho một nhóm khách (trợ lý lập kế hoạch, bạn duyệt rồi chạy); dạy thêm kiến thức cho bot. Nhắn từ Zalo (Cloud của tôi, mở đầu bằng "bot") cũng vào đây.</p>
        </div>
        <div className="row">
          <button type="button" className="small-btn" disabled={suggesting || busy} onClick={() => void suggest()} title="Trợ lý xem tình hình và đề xuất tối đa 3 việc nên làm (tự chạy lúc 8:00 mỗi sáng)">
            {suggesting ? <LoaderCircle className="spin" aria-hidden /> : <Sun aria-hidden />} Đề xuất việc hôm nay
          </button>
          <button type="button" className="small-btn" aria-expanded={showMemory} onClick={() => setShowMemory((v) => !v)}>
            <Brain aria-hidden /> Trợ lý nhớ ({state.memories.length})
          </button>
          {!empty && (
            <button type="button" className="icon-only" title="Xoá cuộc trò chuyện" aria-label="Xoá cuộc trò chuyện" onClick={() => void clear()}>
              <Trash2 aria-hidden />
            </button>
          )}
        </div>
      </div>

      {showMemory && (
        <div className="card agent-memory">
          <strong>Điều trợ lý đã nhớ</strong>
          {state.memories.length === 0 ? (
            <p className="muted small">Chưa có. Nói với trợ lý "nhớ là…" (VD: "nhớ là báo cáo ngắn gọn, gọi chị là chị Thảo").</p>
          ) : (
            <ul>
              {state.memories.map((m) => (
                <li key={m.id}>
                  <span>{m.text}</span>
                  <button type="button" className="link small danger" onClick={() => void forget(m.id)}>
                    Quên
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="agent-log" aria-live="polite">
        {empty && (
          <div className="agent-empty">
            <Bot aria-hidden />
            <p>Chào bạn, mình là trợ lý. Bạn cần gì cứ nhắn, như nhắn cho một nhân viên.</p>
            <div className="agent-chips">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="chip-btn" onClick={() => void send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {state.messages.map((m) => (
          <div key={m.id} className={m.role === "chu" ? "agent-msg me" : "agent-msg"}>
            <div className="agent-bubble">
              <div className="agent-text">{m.text}</div>
              {m.cards.map((c, i) =>
                c.kind === "done" ? (
                  <div key={i} className={c.undone ? "agent-card undone" : "agent-card"}>
                    <ul>
                      {c.items.map((it) => (
                        <li key={it}>{it}</li>
                      ))}
                    </ul>
                    {c.undone ? (
                      <span className="muted small">Đã hoàn tác</span>
                    ) : c.undoable ? (
                      <button type="button" className="link small" onClick={() => void undo(m.id)}>
                        <Undo2 aria-hidden /> Hoàn tác
                      </button>
                    ) : null}
                  </div>
                ) : c.kind === "task" ? (
                  <TaskCard key={i} taskId={c.taskId} onOpen={onOpenTask} />
                ) : c.kind === "suggest" ? (
                  <ol key={i} className="agent-suggest">
                    {c.items.map((it) => (
                      <li key={it.title}>
                        <div>
                          <strong>{it.title}</strong>
                          {it.reason && <div className="muted small">{it.reason}</div>}
                        </div>
                        <button type="button" className="small-btn" disabled={busy} onClick={() => void send(it.command)} title={it.command}>
                          Làm việc này
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : null,
              )}
            </div>
            <div className="agent-meta">
              {m.role === "chu" ? (m.author ? `${m.author} · ` : "") : "Trợ lý · "}
              {m.channel === "zalo" ? "qua Zalo · " : ""}
              {timeAndDay(m.createdAt)}
            </div>
          </div>
        ))}
        {busy && (
          <div className="agent-msg">
            <div className="agent-bubble agent-typing">
              <LoaderCircle className="spin" aria-hidden /> Trợ lý đang xem dữ liệu…
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {engineMissing && (
        <div className="notice small">
          Trợ lý cần mô hình AI.{" "}
          <button type="button" className="link" onClick={onNeedEngine}>
            Nối mô hình AI
          </button>
        </div>
      )}
      {error && <div className="notice bad small">{error}</div>}
      <form className="agent-compose" onSubmit={submit}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder="Nhắn cho trợ lý… (Enter để gửi, Shift+Enter xuống dòng)"
          rows={2}
          aria-label="Nhắn cho trợ lý"
        />
        <button type="submit" className="primary" disabled={busy || !text.trim()} aria-label="Gửi">
          {busy ? <LoaderCircle className="spin" aria-hidden /> : <Send aria-hidden />}
        </button>
      </form>
      <p className="muted small agent-foot">
        <Check aria-hidden /> Trợ lý chỉ nhắn khách khi bạn duyệt một kế hoạch. Việc nó làm (gắn nhãn, thêm kiến thức…) đều hiện ở đây và hoàn tác được.
      </p>
    </div>
  );
}
