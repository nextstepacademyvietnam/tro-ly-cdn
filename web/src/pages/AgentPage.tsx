import { type DragEvent, type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { Bot, Brain, Check, FileText, LoaderCircle, MessageSquarePlus, Paperclip, PanelLeft, PanelRight, Pencil, Send, Sun, Trash2, Undo2, X } from "lucide-react";
import { type Account, api, readAsBase64 } from "../api";
import { RichText, timeAndDay } from "../ui";
import { BotPanel } from "./BotPanel";
import { ProfilesPage } from "./ProfilesPage";
import { TaskCard } from "./TasksPage";
import { ask } from "../dialog";

type SaveItem = { label: string; call: { tag: string } };
type Card =
  | { kind: "done"; items: string[]; undoable: boolean; undone?: boolean }
  | { kind: "task"; taskId: number }
  | { kind: "suggest"; items: { title: string; reason: string; command: string }[] }
  | { kind: "save"; items: SaveItem[]; saved?: number[]; results?: string[]; undoable?: boolean; undone?: boolean };
interface FileRef {
  id: number;
  name: string;
  chars: number;
}
interface Msg {
  id: number;
  role: "chu" | "tro_ly";
  channel: "app" | "zalo";
  author: string;
  text: string;
  cards: Card[];
  files: FileRef[];
  createdAt: number;
}
interface Thread {
  id: number;
  title: string;
  kind: string;
  updatedAt: number;
}
interface Memory {
  id: number;
  text: string;
  createdAt: number;
}
interface AgentState {
  threads: Thread[];
  threadId: number;
  messages: Msg[];
  memories: Memory[];
  busy: boolean;
  busySince: number;
}

export type AgentTab = "chat" | "tinhcach";
const ACCEPT = ".pdf,.docx,.txt,.md";
const KIND_ICON: Record<string, string> = { zalo: "Zalo", sang: "Đề xuất", nhiem_vu: "Nhiệm vụ" };

/** Gợi ý câu lệnh cho người mới (bấm là gửi). */
const SUGGESTIONS = [
  "Hôm nay thế nào em?",
  "Nhắn từng người trong nhóm … hỏi cảm nhận về buổi học vừa rồi",
  "Bot còn thiếu kiến thức gì, em đề xuất giúp chị",
  "Có khách nào đang chờ chị không?",
  "Tuần này khách hay hỏi gì nhất?",
];

/** Nhóm đoạn chat theo ngày (Hôm nay / Hôm qua / Trước đó). */
function dayGroup(ms: number): string {
  const d = new Date(ms);
  const t = new Date();
  const start = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  if (ms >= start) return "Hôm nay";
  if (ms >= start - 86_400_000) return "Hôm qua";
  if (ms >= start - 7 * 86_400_000) return "7 ngày qua";
  return `Tháng ${d.getMonth() + 1}/${d.getFullYear()}`;
}

/**
 * Trang Trợ lý, 2 thẻ:
 * - Trò chuyện: các đoạn chat (trái), chat với trợ lý kèm gửi file (giữa), bot trả lời khách (phải).
 * - Tính cách bot: trang chỉnh tính cách đầy đủ (trước là mục Tính cách riêng).
 */
export function AgentPage({
  tab,
  onTab,
  accounts,
  accountId,
  onNeedEngine,
  onOpenTask,
}: {
  tab: AgentTab;
  onTab: (t: AgentTab) => void;
  accounts: Account[];
  accountId: number;
  onNeedEngine: () => void;
  onOpenTask: (id: number) => void;
}) {
  const [editProfile, setEditProfile] = useState<number | null>(null);
  const [prefill, setPrefill] = useState("");
  const accountName = accounts.find((a) => a.id === accountId)?.name ?? "Nick";
  return (
    <div className="agent-page">
      <div className="seg agent-tabs" role="tablist" aria-label="Trợ lý">
        <button type="button" role="tab" aria-selected={tab === "chat"} onClick={() => onTab("chat")}>
          Trò chuyện
        </button>
        <button type="button" role="tab" aria-selected={tab === "tinhcach"} onClick={() => onTab("tinhcach")}>
          Tính cách bot
        </button>
      </div>
      {tab === "chat" ? (
        <AgentChat
          accountName={accountName}
          onNeedEngine={onNeedEngine}
          onOpenTask={onOpenTask}
          prefill={prefill}
          onPrefillUsed={() => setPrefill("")}
          onOpenEditor={(id) => (setEditProfile(id), onTab("tinhcach"))}
        />
      ) : (
        <ProfilesPage
          accounts={accounts}
          accountId={accountId}
          onNeedEngine={onNeedEngine}
          initialSelected={editProfile}
          onAskAgent={(text) => (setPrefill(text), onTab("chat"))}
        />
      )}
    </div>
  );
}

function AgentChat({
  accountName,
  onNeedEngine,
  onOpenTask,
  onOpenEditor,
  prefill,
  onPrefillUsed,
}: {
  accountName: string;
  onNeedEngine: () => void;
  onOpenTask: (id: number) => void;
  onOpenEditor: (profileId: number | null) => void;
  prefill: string;
  onPrefillUsed: () => void;
}) {
  const [state, setState] = useState<AgentState | null>(null);
  const [threadId, setThreadId] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<FileRef[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [showMemory, setShowMemory] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [drag, setDrag] = useState(false);
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [botKey, setBotKey] = useState(0);
  const [renaming, setRenaming] = useState<{ id: number; title: string } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastCount = useRef(0);

  const load = useCallback(
    async (tid: number | null = threadId) => {
      try {
        const r = await api<AgentState>(`/api/agent${tid ? `?thread=${tid}` : ""}`);
        setState(r);
        if (!tid && r.threadId) setThreadId(r.threadId);
      } catch (err) {
        setError((err as Error).message);
      }
    },
    [threadId],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (prefill) {
      setText(prefill);
      onPrefillUsed();
    }
  }, [prefill, onPrefillUsed]);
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

  const openThread = (id: number | null) => {
    setThreadId(id);
    setLeftOpen(false);
    lastCount.current = 0;
    void load(id);
  };
  const newThread = async () => {
    const r = await api<{ id: number }>("/api/agent/threads", { body: {} });
    openThread(r.id);
  };
  const attach = async (list: FileList | File[] | null) => {
    if (!list?.length) return;
    setUploading(true);
    setError("");
    // Từng file một: file lỗi không chặn các file còn lại; báo lỗi kèm tên file.
    const errors: string[] = [];
    const room = 5 - files.length;
    const picked = Array.from(list);
    if (room <= 0) errors.push("Mỗi tin gửi kèm tối đa 5 file. Gửi tin này trước rồi tải tiếp.");
    else if (picked.length > room) errors.push(`Mỗi tin gửi kèm tối đa 5 file, đã bỏ qua ${picked.length - room} file.`);
    for (const f of picked.slice(0, Math.max(0, room))) {
      try {
        const ref = await api<FileRef>("/api/agent/files", { body: { name: f.name, dataBase64: await readAsBase64(f) } });
        setFiles((cur) => [...cur, ref].slice(0, 5));
      } catch (err) {
        errors.push(`${f.name}: ${(err as Error).message}`);
      }
    }
    setError(errors.join("\n"));
    setUploading(false);
  };
  const send = async (value = text) => {
    const t = value.trim();
    if ((!t && !files.length) || busy || uploading) return;
    setSending(true);
    setError("");
    setText("");
    const sentFiles = files;
    setFiles([]);
    try {
      const r = await api<{ threadId: number }>("/api/agent/messages", { body: { text: t, threadId: threadId ?? undefined, files: sentFiles.map((f) => f.id) } });
      if (r.threadId !== threadId) setThreadId(r.threadId);
      await load(r.threadId);
    } catch (err) {
      setError((err as Error).message);
      setText(t);
      setFiles(sentFiles);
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
  const act = async (fn: () => Promise<unknown>) => {
    setError("");
    try {
      await fn();
      await load();
      setBotKey((k) => k + 1);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const suggest = async () => {
    setSuggesting(true);
    setError("");
    try {
      const r = await api<{ threadId: number }>("/api/agent/suggest", { method: "POST" });
      openThread(r.threadId);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSuggesting(false);
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    void attach(e.dataTransfer.files);
  };

  if (!state) return <div className="muted">{error || "Đang tải…"}</div>;
  const empty = state.messages.length === 0;
  const engineMissing = state.messages.at(-1)?.text.includes("chưa nối mô hình AI");
  const groups: [string, Thread[]][] = [];
  for (const t of state.threads) {
    const g = dayGroup(t.updatedAt);
    const last = groups[groups.length - 1];
    if (last && last[0] === g) last[1].push(t);
    else groups.push([g, [t]]);
  }
  const current = state.threads.find((t) => t.id === state.threadId);

  return (
    <div className={`agent3${leftOpen ? " left-open" : ""}${rightOpen ? " right-open" : ""}`}>
      <aside className="agent-threads card" aria-label="Các đoạn chat">
        <button type="button" className="small-btn primary" onClick={() => void newThread()}>
          <MessageSquarePlus aria-hidden /> Đoạn chat mới
        </button>
        <button type="button" className="small-btn" disabled={suggesting || busy} onClick={() => void suggest()} title="Trợ lý xem tình hình và đề xuất tối đa 3 việc (tự chạy lúc 8:00 mỗi sáng)">
          {suggesting ? <LoaderCircle className="spin" aria-hidden /> : <Sun aria-hidden />} Đề xuất việc hôm nay
        </button>
        <nav className="thread-list">
          {groups.map(([g, list]) => (
            <div key={g}>
              <div className="thread-group">{g}</div>
              {list.map((t) =>
                renaming?.id === t.id ? (
                  <form
                    key={t.id}
                    className="thread-rename"
                    onSubmit={(e) => (e.preventDefault(), void act(() => api(`/api/agent/threads/${t.id}`, { method: "PUT", body: { title: renaming.title } })).then(() => setRenaming(null)))}
                  >
                    <input autoFocus value={renaming.title} onChange={(e) => setRenaming({ id: t.id, title: e.target.value })} onBlur={() => setRenaming(null)} aria-label="Tên đoạn chat" />
                  </form>
                ) : (
                  <div key={t.id} className={t.id === state.threadId ? "thread-item on" : "thread-item"}>
                    <button type="button" className="thread-open" onClick={() => openThread(t.id)}>
                      <span className="thread-title">{t.title || "Đoạn chat mới"}</span>
                      {KIND_ICON[t.kind] && <span className="thread-kind">{KIND_ICON[t.kind]}</span>}
                    </button>
                    <button type="button" className="icon-only thread-act" aria-label="Đổi tên" onClick={() => setRenaming({ id: t.id, title: t.title })}>
                      <Pencil aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="icon-only thread-act"
                      aria-label="Xoá đoạn chat"
                      onClick={async () =>
                        (await ask({ title: `Xoá đoạn chat “${t.title || "Đoạn chat mới"}”?`, message: "Điều trợ lý đã nhớ, kiến thức đã lưu và nhiệm vụ vẫn giữ.", confirm: "Xoá đoạn chat" })) &&
                        void act(() => api(`/api/agent/threads/${t.id}`, { method: "DELETE" })).then(() => t.id === state.threadId && openThread(null))
                      }
                    >
                      <Trash2 aria-hidden />
                    </button>
                  </div>
                ),
              )}
            </div>
          ))}
          {state.threads.length === 0 && <p className="muted small">Chưa có đoạn chat nào.</p>}
        </nav>
      </aside>

      <section
        className={drag ? "agent-main drag" : "agent-main"}
        onDragOver={(e) => (e.preventDefault(), setDrag(true))}
        onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)}
        onDrop={onDrop}
      >
        <div className="agent-head">
          <button type="button" className="icon-only agent-drawer-btn" aria-label="Các đoạn chat" onClick={() => setLeftOpen((v) => !v)}>
            <PanelLeft aria-hidden />
          </button>
          <h2 className="agent-title">{current?.title || "Đoạn chat mới"}</h2>
          <button type="button" className="small-btn" aria-expanded={showMemory} onClick={() => setShowMemory((v) => !v)}>
            <Brain aria-hidden /> Trợ lý nhớ ({state.memories.length})
          </button>
          <button type="button" className="icon-only agent-drawer-btn" aria-label="Bot trả lời khách" onClick={() => setRightOpen((v) => !v)}>
            <PanelRight aria-hidden />
          </button>
        </div>

        {showMemory && (
          <div className="card agent-memory">
            <strong>Điều trợ lý đã nhớ (dùng chung mọi đoạn chat)</strong>
            {state.memories.length === 0 ? (
              <p className="muted small">Chưa có. Nói với trợ lý "nhớ là…" (VD: "nhớ là báo cáo ngắn gọn, gọi chị là chị Thảo").</p>
            ) : (
              <ul>
                {state.memories.map((m) => (
                  <li key={m.id}>
                    <span>{m.text}</span>
                    <button type="button" className="link small danger" onClick={() => void act(() => api(`/api/agent/memory/${m.id}`, { method: "DELETE" }))}>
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
              <p>Bạn cần gì cứ nhắn, như nhắn cho một nhân viên. Gửi kèm PDF, Word để trợ lý đọc và đề xuất lưu vào kiến thức của bot.</p>
              <div className="agent-chips">
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" className="chip-btn" onClick={() => (s.includes("…") ? setText(s) : void send(s))}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {state.messages.map((m) => (
            <div key={m.id} className={m.role === "chu" ? "agent-msg me" : "agent-msg"}>
              <div className="agent-bubble">
                {m.files.length > 0 && (
                  <div className="agent-files">
                    {m.files.map((f) => (
                      <span key={f.id} className="file-chip">
                        <FileText aria-hidden /> {f.name}
                      </span>
                    ))}
                  </div>
                )}
                <div className="agent-text">{m.role === "chu" ? m.text : <RichText text={m.text} />}</div>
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
                        <button type="button" className="link small" onClick={() => void act(() => api(`/api/agent/messages/${m.id}/undo`, { method: "POST" }))}>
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
                  ) : c.kind === "save" ? (
                    <SaveCard key={i} card={c} onSave={(idx) => act(() => api(`/api/agent/messages/${m.id}/save`, { body: { indexes: idx } }))} onUndo={() => act(() => api(`/api/agent/messages/${m.id}/undo`, { method: "POST" }))} />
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
        {error && <div className="notice bad small" style={{ whiteSpace: "pre-line" }}>{error}</div>}
        <form className="agent-compose" onSubmit={submit}>
          {(files.length > 0 || uploading) && (
            <div className="agent-files pending">
              {files.map((f) => (
                <span key={f.id} className="file-chip">
                  <FileText aria-hidden /> {f.name} <span className="muted">· {f.chars.toLocaleString("vi-VN")} ký tự</span>
                  <button type="button" className="icon-only" aria-label={`Bỏ ${f.name}`} onClick={() => setFiles((cur) => cur.filter((x) => x.id !== f.id))}>
                    <X aria-hidden />
                  </button>
                </span>
              ))}
              {uploading && (
                <span className="file-chip muted">
                  <LoaderCircle className="spin" aria-hidden /> Đang đọc file… (PDF ảnh chụp mất vài chục giây)
                </span>
              )}
            </div>
          )}
          <div className="agent-compose-row">
            <button type="button" className="icon-only" aria-label="Gửi kèm file" title="Gửi kèm PDF, Word (.docx), txt" onClick={() => fileRef.current?.click()}>
              <Paperclip aria-hidden />
            </button>
            <input ref={fileRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => (void attach(e.target.files), (e.target.value = ""))} />
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
              placeholder="Nhắn cho trợ lý, kéo thả PDF, Word vào đây… (Enter để gửi)"
              rows={2}
              aria-label="Nhắn cho trợ lý"
            />
            <button type="submit" className="primary" disabled={busy || uploading || (!text.trim() && !files.length)} aria-label="Gửi">
              {busy ? <LoaderCircle className="spin" aria-hidden /> : <Send aria-hidden />}
            </button>
          </div>
        </form>
        <p className="muted small agent-foot">
          <Check aria-hidden /> Trợ lý chỉ nhắn khách khi bạn duyệt một kế hoạch, chỉ lưu kiến thức khi bạn chọn. Việc nó làm đều hoàn tác được.
        </p>
      </section>

      <div className="agent-side">
        <BotPanel accountName={accountName} memories={state.memories.length} refreshKey={botKey} onOpenEditor={onOpenEditor} onShowMemory={() => setShowMemory(true)} onNeedEngine={onNeedEngine} />
      </div>
      {(leftOpen || rightOpen) && <div className="agent-scrim" onClick={() => (setLeftOpen(false), setRightOpen(false))} />}
    </div>
  );
}

/** Thẻ đề xuất lưu kiến thức: tick chọn mục, bấm Lưu. Mục đã lưu thì khoá lại; hoàn tác được cả lượt lưu. */
function SaveCard({ card, onSave, onUndo }: { card: Extract<Card, { kind: "save" }>; onSave: (idx: number[]) => Promise<unknown>; onUndo: () => Promise<unknown> }) {
  const saved = new Set(card.saved ?? []);
  const [picked, setPicked] = useState<Set<number>>(() => new Set(card.items.map((_, i) => i).filter((i) => !saved.has(i))));
  const [busy, setBusy] = useState(false);
  const left = card.items.map((_, i) => i).filter((i) => !saved.has(i));
  const chosen = left.filter((i) => picked.has(i));
  return (
    <div className={card.undone ? "agent-card save-card undone" : "agent-card save-card"}>
      <ul>
        {card.items.map((it, i) => (
          <li key={i}>
            <label>
              <input
                type="checkbox"
                checked={saved.has(i) || picked.has(i)}
                disabled={saved.has(i) || card.undone}
                onChange={(e) => setPicked((cur) => {
                  const n = new Set(cur);
                  if (e.target.checked) n.add(i);
                  else n.delete(i);
                  return n;
                })}
              />
              <span>
                {it.label}
                {saved.has(i) && <span className="badge ok-badge">Đã lưu</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {card.results && card.results.length > 0 && (
        <div className="muted small save-results">
          {card.results.map((r, i) => (
            <div key={i}>{r.split("\n")[0]}</div>
          ))}
        </div>
      )}
      <div className="row">
        {card.undone ? (
          <span className="muted small">Đã hoàn tác</span>
        ) : (
          <>
            {left.length > 0 && (
              <button type="button" className="small-btn primary" disabled={busy || !chosen.length} onClick={() => (setBusy(true), void onSave(chosen).finally(() => setBusy(false)))}>
                {busy ? <LoaderCircle className="spin" aria-hidden /> : <Check aria-hidden />} Lưu {chosen.length} mục đã chọn
              </button>
            )}
            {card.undoable && (
              <button type="button" className="link small" onClick={() => void onUndo()}>
                <Undo2 aria-hidden /> Hoàn tác lượt lưu
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
