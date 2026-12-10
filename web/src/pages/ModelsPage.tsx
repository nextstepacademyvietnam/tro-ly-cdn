import { useEffect, useState } from "react";
import { BrainCircuit, CircleAlert, PlugZap, RotateCw } from "lucide-react";
import { api, type CheckResult, type EngineConfigView, type EngineKind, type Preset } from "../api";

const COST: Record<EngineKind, string> = {
  "claude-code": "Không tốn thêm",
  codex: "Không tốn thêm",
  "openai-compatible": "Trả theo lượng",
  "anthropic-api": "Trả theo lượng",
};

/** Lần kiểm gần nhất của mô hình đang dùng. Server chưa lưu nên giữ trên trình duyệt này. */
interface LastCheck extends CheckResult {
  at: number;
  kind: EngineKind;
}
const LAST_KEY = "cdn.engine.lastCheck";
function readLast(): LastCheck | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? "null");
  } catch {
    return null;
  }
}
function writeLast(v: LastCheck) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(v));
  } catch {
    /* trình duyệt chặn lưu thì thôi */
  }
}
const hm = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" });
const dm = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit" });
function whenText(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? `${hm.format(d)} hôm nay` : `${hm.format(d)} ${dm.format(d)}`;
}
const secs = (ms: number) => (ms / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 });

const KINDS: { kind: EngineKind; title: string; desc: string }[] = [
  {
    kind: "claude-code",
    title: "Gói Claude (Pro / Max)",
    desc: "Dùng Claude Code đã đăng nhập trên máy này. Không tốn thêm tiền API.",
  },
  {
    kind: "codex",
    title: "Gói ChatGPT (Plus / Pro)",
    desc: "Dùng Codex CLI đã đăng nhập bằng tài khoản ChatGPT trên máy này.",
  },
  {
    kind: "openai-compatible",
    title: "API key: OpenAI, Gemini, OpenRouter, DeepSeek, Ollama",
    desc: "Trả tiền theo lượng dùng cho nhà cung cấp bạn chọn.",
  },
  {
    kind: "anthropic-api",
    title: "API key: Anthropic (Claude)",
    desc: "Khoá từ platform.claude.com. Nên dùng khi chạy cho doanh nghiệp.",
  },
];

interface Form {
  kind: EngineKind;
  model: string;
  baseUrl: string;
  cliPath: string;
  apiKey: string;
}

const EMPTY: Form = { kind: "claude-code", model: "", baseUrl: "", cliPath: "", apiKey: "" };

export function ModelsPage() {
  const [form, setForm] = useState<Form>(EMPTY);
  const [saved, setSaved] = useState<EngineConfigView | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [busy, setBusy] = useState<"" | "check" | "save">("");
  const [message, setMessage] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [last, setLast] = useState<LastCheck | null>(readLast);
  const [rechecking, setRechecking] = useState(false);

  const load = () => {
    setLoadError("");
    api<{ config: EngineConfigView | null; presets: Preset[] }>("/api/engine").then((r) => {
      setLoaded(true);
      setPresets(r.presets);
      setSaved(r.config);
      if (r.config) {
        setForm({
          kind: r.config.kind,
          model: r.config.model ?? "",
          baseUrl: r.config.baseUrl ?? "",
          cliPath: r.config.cliPath ?? "",
          apiKey: "",
        });
      }
    }, (err: Error) => setLoadError(err.message));
  };
  useEffect(load, []);

  /** Kiểm lại đúng cấu hình đã lưu (server tự dùng key đã lưu). */
  const recheck = async () => {
    if (!saved) return;
    setRechecking(true);
    let r: CheckResult;
    try {
      r = await api<CheckResult>("/api/engine/check", { body: { kind: saved.kind, model: saved.model, baseUrl: saved.baseUrl, cliPath: saved.cliPath } });
    } catch (err) {
      r = { ok: false, ms: 0, error: (err as Error).message };
    }
    const v = { ...r, at: Date.now(), kind: saved.kind };
    writeLast(v);
    setLast(v);
    setRechecking(false);
  };

  const set = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setCheck(null);
    setMessage("");
  };
  const needsKey = form.kind === "openai-compatible" || form.kind === "anthropic-api";
  const isCli = form.kind === "claude-code" || form.kind === "codex";
  const keySaved = saved?.kind === form.kind && saved.hasApiKey;

  const runCheck = async () => {
    setBusy("check");
    setCheck(null);
    try {
      setCheck(await api<CheckResult>("/api/engine/check", { body: form }));
    } catch (err) {
      setCheck({ ok: false, ms: 0, error: (err as Error).message });
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    setBusy("save");
    try {
      await api("/api/engine", { method: "PUT", body: form });
      const r = await api<{ config: EngineConfigView | null }>("/api/engine");
      setSaved(r.config);
      if (check) {
        const v = { ...check, at: Date.now(), kind: form.kind };
        writeLast(v);
        setLast(v);
      }
      set({ apiKey: "" });
      setMessage("Đã lưu. Trợ lý sẽ dùng mô hình này.");
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy("");
    }
  };

  if (loadError)
    return (
      <div className="notice bad err-row" role="alert">
        <CircleAlert size={16} aria-hidden="true" />
        <span className="grow">Không tải được cài đặt mô hình. App trên máy có thể đang khởi động lại.</span>
        <button className="small-btn" onClick={load}>
          <RotateCw size={14} aria-hidden="true" /> Thử lại
        </button>
      </div>
    );
  if (!loaded)
    return (
      <div className="page-stack" aria-busy="true">
        <div className="card sk-card"><span className="sk t" /><span className="sk s" /></div>
        <div className="card sk-card"><span className="sk t" /><span className="sk" /><span className="sk s" /></div>
      </div>
    );

  const kindTitle = (k: EngineKind) => KINDS.find((x) => x.kind === k)?.title ?? k;
  const lastFits = last && saved && last.kind === saved.kind ? last : null;
  const bad = lastFits ? !lastFits.ok : false;

  return (
    <div className="page-stack">
      <section className="card engine-status">
        <span className="ico-tile lg" data-tone={!saved ? "mid" : bad ? "high" : "brand"}>
          {bad ? <CircleAlert aria-hidden="true" /> : <BrainCircuit aria-hidden="true" />}
        </span>
        <div className="engine-status-text">
          <span className="muted small">Trợ lý đang dùng</span>
          <strong>
            {saved ? kindTitle(saved.kind) : "Chưa chọn mô hình"}
            {lastFits && (
              <span className={lastFits.ok ? "badge ok" : "badge bad"}>
                <span className={lastFits.ok ? "dot-s ok" : "dot-s bad"} />
                {lastFits.ok ? "Chạy được" : "Chưa chạy được"}
              </span>
            )}
          </strong>
          <span className={bad ? "small" : "small muted"}>
            {!saved
              ? "Trợ lý chưa trả lời khách được. Chọn một mô hình bên dưới rồi bấm Kiểm tra."
              : !lastFits
                ? `${saved.model || "Model mặc định"} · chưa kiểm trên máy này`
                : lastFits.ok
                  ? `${saved.model || "Model mặc định"} · kiểm lúc ${whenText(lastFits.at)}, trả lời sau ${secs(lastFits.ms)} giây`
                  : `Kiểm lúc ${whenText(lastFits.at)}: ${lastFits.error ?? "lỗi không rõ"}${lastFits.hint ? ` ${lastFits.hint}` : ""}`}
          </span>
        </div>
        {saved && (
          <div className="row">
            <button onClick={recheck} disabled={rechecking}>
              <RotateCw size={16} aria-hidden="true" /> {rechecking ? "Đang kiểm tra…" : "Kiểm tra lại"}
            </button>
          </div>
        )}
      </section>

      <section className="card stack">
        <div className="sec-head">
          <strong>{saved ? "Đổi mô hình" : "Chọn mô hình"}</strong>
        </div>
        <div className="engine-kinds">
          {KINDS.map((k) => (
            <label key={k.kind} className={form.kind === k.kind ? "choice selected" : "choice"}>
              <input type="radio" name="kind" checked={form.kind === k.kind} onChange={() => set({ kind: k.kind })} />
              <span>
                <strong>{k.title}</strong>
                <small>{k.desc}</small>
                <span className="badge neutral">{saved?.kind === k.kind ? "Đang dùng" : COST[k.kind]}</span>
              </span>
            </label>
          ))}
        </div>

        <div className="engine-form">
          {form.kind === "openai-compatible" && (
            <label>
              Nhà cung cấp
              <select
                value={presets.find((p) => p.baseUrl === form.baseUrl)?.id ?? ""}
                onChange={(e) => {
                  const p = presets.find((x) => x.id === e.target.value);
                  if (p) set({ baseUrl: p.baseUrl, model: p.model || form.model });
                }}
              >
                <option value="">— Tự nhập địa chỉ —</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {form.kind === "openai-compatible" && (
            <label>
              Địa chỉ API (Base URL)
              <input value={form.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} placeholder="https://…/v1" />
            </label>
          )}
          {needsKey && (
            <label>
              API key
              <input
                type="password"
                value={form.apiKey}
                onChange={(e) => set({ apiKey: e.target.value })}
                placeholder={keySaved ? "Đã lưu — để trống nếu không đổi" : "Dán API key vào đây"}
                autoComplete="off"
              />
            </label>
          )}
          <label>
            <span>
              Tên model {form.kind !== "openai-compatible" && <span className="muted">(để trống = mặc định)</span>}
            </span>
            <input value={form.model} onChange={(e) => set({ model: e.target.value })} />
          </label>
          {isCli && (
            <details>
              <summary>Nâng cao</summary>
              <label>
                Đường dẫn tới {form.kind === "codex" ? "codex" : "claude"} (nếu không có sẵn trên PATH)
                <input value={form.cliPath} onChange={(e) => set({ cliPath: e.target.value })} />
              </label>
            </details>
          )}
          {isCli && (
            <p className="muted small">
              {form.kind === "claude-code"
                ? "Chưa đăng nhập? Mở terminal trên máy chạy app, gõ `claude` rồi làm theo hướng dẫn đăng nhập."
                : "Chưa đăng nhập? Mở terminal trên máy chạy app, gõ `codex login` (trên VPS: `codex login --device-auth`)."}
            </p>
          )}

          <div className="row">
            <button onClick={runCheck} disabled={busy !== ""}>
              <PlugZap size={16} aria-hidden="true" /> {busy === "check" ? "Đang kiểm tra…" : "Kiểm tra kết nối"}
            </button>
            <button className="primary" onClick={save} disabled={busy !== "" || !check?.ok}>
              {busy === "save" ? "Đang lưu…" : "Lưu và dùng"}
            </button>
          </div>
          {!check?.ok && <p className="muted small">Nút Lưu sáng lên sau khi kiểm tra chạy được.</p>}

          {check && (
            <div className={check.ok ? "notice ok" : "notice bad"}>
              {check.ok ? (
                <>
                  Chạy được ({secs(check.ms)} giây). Mô hình trả lời: “{check.reply}”
                </>
              ) : (
                <>
                  <strong>Chưa chạy được.</strong> {check.error}
                  {check.hint && <div className="small">{check.hint}</div>}
                </>
              )}
            </div>
          )}
          {message && <p className="muted">{message}</p>}
        </div>
      </section>
    </div>
  );
}
