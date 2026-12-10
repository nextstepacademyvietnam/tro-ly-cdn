// Hộp hỏi của app, thay confirm() / prompt() của trình duyệt.
// Gọi được ở bất kỳ đâu: `if (!(await ask({...}))) return;` — <DialogHost /> đặt một lần trong App.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

type AskOptions = {
  /** Câu hỏi chính, nêu đúng tên thứ bị tác động: "Xoá tài liệu “Bảng giá.pdf”?" */
  title: string;
  /** Hệ quả, một hai câu. */
  message?: string;
  /** Chữ nút đồng ý, nói việc sẽ làm: "Xoá tài liệu", không phải "OK". */
  confirm: string;
  /** Chữ nút huỷ, mặc định "Huỷ". */
  cancel?: string;
  /** Việc không hoàn tác được: nút đồng ý tô đỏ, focus mặc định ở nút huỷ. */
  danger?: boolean;
};

type TextOptions = {
  title: string;
  label: string;
  value?: string;
  placeholder?: string;
  confirm: string;
  cancel?: string;
  /** Cho bấm đồng ý khi ô còn trống (máy chủ tự đặt tên mặc định). */
  allowEmpty?: boolean;
};

type Request =
  | { kind: "ask"; opts: AskOptions; resolve: (ok: boolean) => void }
  | { kind: "text"; opts: TextOptions; resolve: (v: string | null) => void };

let current: Request | null = null;
const queue: Request[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function push(r: Request) {
  if (current) queue.push(r);
  else current = r;
  emit();
}
function finish() {
  current = queue.shift() ?? null;
  emit();
}

/** Hỏi đồng ý / huỷ. Trả về true khi người dùng bấm nút đồng ý. */
export function ask(opts: AskOptions): Promise<boolean> {
  return new Promise((resolve) => push({ kind: "ask", opts, resolve }));
}

/** Hỏi một dòng chữ. Trả về chữ đã gõ (đã cắt khoảng trắng), hoặc null khi huỷ. */
export function askText(opts: TextOptions): Promise<string | null> {
  return new Promise((resolve) => push({ kind: "text", opts, resolve }));
}

export function DialogHost() {
  const req = useSyncExternalStore(subscribe, () => current);
  if (!req) return null;
  return <DialogView key={Math.random()} req={req} />;
}

function DialogView({ req }: { req: Request }) {
  const [text, setText] = useState(req.kind === "text" ? (req.opts.value ?? "") : "");
  const safeRef = useRef<HTMLButtonElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const close = (ok: boolean) => {
    if (req.kind === "ask") req.resolve(ok);
    else req.resolve(ok ? text.trim() : null);
    finish();
  };

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (req.kind === "text") {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (req.opts.danger) safeRef.current?.focus();
    else okRef.current?.focus();
    return () => {
      if (before && document.contains(before)) before.focus();
    };
  }, [req]);

  // Esc huỷ; Tab xoay vòng trong hộp, không lọt ra trang phía sau.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close(false);
      return;
    }
    if (e.key !== "Tab" || !boxRef.current) return;
    const items = [...boxRef.current.querySelectorAll<HTMLElement>("button, input")].filter((el) => !el.hasAttribute("disabled"));
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const o = req.opts;
  const danger = req.kind === "ask" && req.opts.danger;
  const canOk = req.kind === "ask" || !!req.opts.allowEmpty || text.trim().length > 0;

  return (
    <div className="modal" onMouseDown={() => close(false)} onKeyDown={onKeyDown}>
      <div
        ref={boxRef}
        className="modal-body card ask-box"
        role={danger ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby="ask-title"
        aria-describedby={req.kind === "ask" && req.opts.message ? "ask-msg" : undefined}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="ask-title" className="ask-title">
          {o.title}
        </h2>
        {req.kind === "ask" && req.opts.message && (
          <p id="ask-msg" className="ask-msg">
            {req.opts.message}
          </p>
        )}
        {req.kind === "text" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canOk) close(true);
            }}
          >
            <label>
              {req.opts.label}
              <input ref={inputRef} value={text} placeholder={req.opts.placeholder} onChange={(e) => setText(e.target.value)} />
            </label>
          </form>
        )}
        <div className="ask-actions">
          <button ref={safeRef} type="button" onClick={() => close(false)}>
            {o.cancel ?? "Huỷ"}
          </button>
          <button ref={okRef} type="button" className={danger ? "danger" : "primary"} disabled={!canOk} onClick={() => close(true)}>
            {o.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}
