import { type DragEvent, useCallback, useEffect, useRef, useState } from "react";
import { FileText, LoaderCircle, MessageCircleQuestion, Plus, Trash2, Upload, UserRound, X } from "lucide-react";
import { type Profile, api, readAsBase64 } from "../api";
import { TestChat } from "./ProfilesPage";
import { ask } from "../dialog";

/** Mức tài liệu khuyên dùng mỗi tính cách (bot đọc trọn tài liệu mỗi lần trả lời). Khớp DOCS_ADVISED_CHARS ở máy chủ. */
const DOCS_ADVISED = 30_000;
const ACCEPT = ".pdf,.docx,.txt,.md";

/**
 * Cột phải trang Trợ lý: bot trả lời khách của nick đang chọn. Chọn tính cách, xem / thêm / xoá tài liệu (thả file vào
 * là lưu), hỏi đáp và thông tin có hạn; thử làm khách; mở trang Tính cách bot để chỉnh đầy đủ.
 */
export function BotPanel({
  accountName,
  memories,
  onOpenEditor,
  onShowMemory,
  onNeedEngine,
  refreshKey,
}: {
  accountName: string;
  memories: number;
  onOpenEditor: (profileId: number | null) => void;
  onShowMemory: () => void;
  onNeedEngine: () => void;
  /** Đổi khi trợ lý vừa lưu kiến thức → tải lại. */
  refreshKey: number;
}) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [pid, setPid] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [faqOpen, setFaqOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [newFaq, setNewFaq] = useState<{ question: string; answer: string } | null>(null);
  const [newNote, setNewNote] = useState<{ text: string; expiresOn: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ profiles: Profile[] }>("/api/profiles");
      setProfiles(r.profiles);
      setPid((cur) => (cur && r.profiles.some((p) => p.id === cur) ? cur : (r.profiles[0]?.id ?? null)));
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const p = profiles?.find((x) => x.id === pid);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const upload = (files: FileList | File[] | null) => {
    if (!p || !files?.length) return;
    void run(async () => {
      // Từng file một: file lỗi không chặn các file còn lại.
      const errors: string[] = [];
      for (const f of Array.from(files)) {
        try {
          await api(`/api/profiles/${p.id}/files`, { body: { name: f.name, dataBase64: await readAsBase64(f) } });
        } catch (err) {
          errors.push(`${f.name}: ${(err as Error).message}`);
        }
      }
      if (errors.length) {
        await load();
        throw new Error(errors.join(" · "));
      }
    });
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    upload(e.dataTransfer.files);
  };

  if (!profiles) return <aside className="bot-panel card muted small">{error || "Đang tải…"}</aside>;
  if (!p)
    return (
      <aside className="bot-panel card">
        <strong>Bot trả lời khách</strong>
        <p className="muted small">{accountName} chưa có tính cách nào. Tạo một tính cách để bot biết trả lời khách thế nào.</p>
        <button type="button" className="small-btn primary" onClick={() => onOpenEditor(null)}>
          <Plus aria-hidden /> Tạo tính cách
        </button>
      </aside>
    );
  const docChars = p.files.reduce((n, f) => n + f.chars, 0);
  const pct = Math.min(100, Math.round((docChars / DOCS_ADVISED) * 100));

  return (
    <aside className="bot-panel card" aria-label="Bot trả lời khách">
      <div className="bot-head">
        <strong>Bot trả lời khách</strong>
        <span className="muted small">{accountName}</span>
      </div>
      <select value={p.id} onChange={(e) => setPid(Number(e.target.value))} aria-label="Tính cách">
        {profiles.map((x) => (
          <option key={x.id} value={x.id}>
            Tính cách: {x.name}
          </option>
        ))}
      </select>
      <p className="muted small bot-meta">
        {p.tag ? `Nhãn "${p.tag}"` : "Chưa gắn nhãn"} · {p.sendMode === "auto" ? "Tự gửi" : "Soạn nháp chờ duyệt"}
      </p>

      <div
        className={drag ? "bot-drop on" : "bot-drop"}
        onDragOver={(e) => (e.preventDefault(), setDrag(true))}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        onClick={() => fileRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && fileRef.current?.click()}
      >
        {busy ? <LoaderCircle className="spin" aria-hidden /> : <Upload aria-hidden />}
        <span>Thả PDF, Word, txt vào đây để lưu làm tài liệu</span>
        <input ref={fileRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => (upload(e.target.files), (e.target.value = ""))} />
      </div>

      <div className="bot-sec">
        <div className="bot-sec-head">
          <span>Tài liệu ({p.files.length})</span>
        </div>
        {p.files.length === 0 ? (
          <p className="muted small">Chưa có. Gửi file trong chat để trợ lý đọc và đề xuất cách lưu, hoặc thả thẳng vào ô trên.</p>
        ) : (
          <ul className="bot-files">
            {p.files.map((f) => (
              <li key={f.id}>
                <FileText aria-hidden />
                <span className="bot-file-name" title={f.name}>
                  {f.name}
                </span>
                <span className="muted small">{f.chars.toLocaleString("vi-VN")}</span>
                <button
                  type="button"
                  className="icon-only"
                  aria-label={`Xoá ${f.name}`}
                  onClick={async () => (await ask({ title: `Xoá tài liệu “${f.name}”?`, message: "Trợ lý sẽ không dùng tài liệu này để trả lời nữa.", confirm: "Xoá tài liệu", danger: true })) && void run(() => api(`/api/profile-files/${f.id}`, { method: "DELETE" }))}
                >
                  <Trash2 aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="bot-cap" title="Bot đọc trọn tài liệu mỗi lần trả lời; nhiều quá thì chậm và tốn lượt AI">
          <div className="bot-cap-bar">
            <span style={{ width: `${pct}%` }} className={docChars > DOCS_ADVISED ? "over" : ""} />
          </div>
          <span className={docChars > DOCS_ADVISED ? "small danger" : "muted small"}>
            {docChars.toLocaleString("vi-VN")} / {DOCS_ADVISED.toLocaleString("vi-VN")} ký tự khuyên dùng
            {docChars > DOCS_ADVISED ? " — nên tách bớt thành hỏi đáp" : ""}
          </span>
        </div>
      </div>

      <div className="bot-sec">
        <button type="button" className="bot-sec-head link-like" aria-expanded={faqOpen} onClick={() => setFaqOpen((v) => !v)}>
          <span>Hỏi đáp (tầng 2)</span>
          <b>{p.faqs.length}</b>
        </button>
        {faqOpen && (
          <>
            <ul className="bot-items">
              {p.faqs.map((f) => (
                <li key={f.id}>
                  <div>
                    <div className="small">
                      <b>H:</b> {f.question}
                    </div>
                    <div className="muted small">Đ: {f.answer}</div>
                  </div>
                  <button type="button" className="icon-only" aria-label="Xoá hỏi đáp" onClick={() => void run(() => api(`/api/profiles/${p.id}/faqs/${f.id}`, { method: "DELETE" }))}>
                    <X aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            {newFaq ? (
              <div className="bot-form">
                <input placeholder="Câu khách hay hỏi" value={newFaq.question} onChange={(e) => setNewFaq({ ...newFaq, question: e.target.value })} />
                <textarea rows={2} placeholder="Câu trả lời" value={newFaq.answer} onChange={(e) => setNewFaq({ ...newFaq, answer: e.target.value })} />
                <div className="row">
                  <button
                    type="button"
                    className="small-btn primary"
                    disabled={busy || !newFaq.question.trim() || !newFaq.answer.trim()}
                    onClick={() => void run(() => api(`/api/profiles/${p.id}/faqs`, { body: newFaq })).then(() => setNewFaq(null))}
                  >
                    Lưu
                  </button>
                  <button type="button" className="link small" onClick={() => setNewFaq(null)}>
                    Huỷ
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="link small" onClick={() => setNewFaq({ question: "", answer: "" })}>
                <Plus aria-hidden /> Thêm hỏi đáp
              </button>
            )}
          </>
        )}
      </div>

      <div className="bot-sec">
        <button type="button" className="bot-sec-head link-like" aria-expanded={noteOpen} onClick={() => setNoteOpen((v) => !v)}>
          <span>Thông tin có hạn (tầng 3)</span>
          <b>{p.notes.length}</b>
        </button>
        {noteOpen && (
          <>
            <ul className="bot-items">
              {p.notes.map((n) => (
                <li key={n.id}>
                  <div className="small">
                    {n.text}
                    <div className="muted">{n.expiresOn ? `tới ${n.expiresOn.split("-").reverse().join("/")}` : "không hạn"}</div>
                  </div>
                  <button type="button" className="icon-only" aria-label="Xoá thông tin" onClick={() => void run(() => api(`/api/profiles/${p.id}/notes/${n.id}`, { method: "DELETE" }))}>
                    <X aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            {newNote ? (
              <div className="bot-form">
                <textarea rows={2} placeholder="VD: Giảm 20% khoá PRO tới hết 31/12" value={newNote.text} onChange={(e) => setNewNote({ ...newNote, text: e.target.value })} />
                <label className="small muted">
                  Hết hạn <input type="date" value={newNote.expiresOn} onChange={(e) => setNewNote({ ...newNote, expiresOn: e.target.value })} />
                </label>
                <div className="row">
                  <button
                    type="button"
                    className="small-btn primary"
                    disabled={busy || !newNote.text.trim()}
                    onClick={() => void run(() => api(`/api/profiles/${p.id}/notes`, { body: { text: newNote.text, expiresOn: newNote.expiresOn || null } })).then(() => setNewNote(null))}
                  >
                    Lưu
                  </button>
                  <button type="button" className="link small" onClick={() => setNewNote(null)}>
                    Huỷ
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="link small" onClick={() => setNewNote({ text: "", expiresOn: "" })}>
                <Plus aria-hidden /> Thêm thông tin
              </button>
            )}
          </>
        )}
      </div>

      <div className="bot-sec">
        <button type="button" className="bot-sec-head link-like" onClick={onShowMemory}>
          <span>Trợ lý nhớ</span>
          <b>{memories}</b>
        </button>
      </div>

      {error && <div className="notice bad small">{error}</div>}
      <div className="bot-actions">
        <button type="button" className="small-btn" onClick={() => setTesting(true)}>
          <UserRound aria-hidden /> Thử làm khách
        </button>
        <button type="button" className="small-btn" onClick={() => onOpenEditor(p.id)}>
          <MessageCircleQuestion aria-hidden /> Chỉnh đầy đủ
        </button>
      </div>

      {testing && (
        <div className="modal" onClick={() => setTesting(false)}>
          <div className="modal-body card bot-test" role="dialog" aria-label="Thử làm khách" onClick={(e) => e.stopPropagation()}>
            <div className="row between">
              <h2>Thử làm khách — {p.name}</h2>
              <button type="button" className="icon-only" aria-label="Đóng" onClick={() => setTesting(false)}>
                <X aria-hidden />
              </button>
            </div>
            <p className="muted small">Nhắn như một khách để xem bot trả lời ra sao. Tin thử không gửi cho ai.</p>
            <TestChat profileId={p.id} identity={p.identity} onNeedEngine={onNeedEngine} />
          </div>
        </div>
      )}
    </aside>
  );
}
