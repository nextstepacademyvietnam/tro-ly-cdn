import { type FormEvent, useEffect, useState } from "react";
import { Building2, RefreshCw } from "lucide-react";
import { type Account, api } from "../api";
import { timeAndDay } from "../ui";
import { ask } from "../dialog";

interface OrgStatus {
  connected: boolean;
  orgName: string;
  role: string;
  email: string;
  displayName: string;
  lastSync: number;
  error: string;
  pendingEmail: string;
  pendingOrg: string;
  sessionLost: boolean;
  reconnectPending: boolean;
}

const ROLE: Record<string, string> = { owner: "Chủ công ty", manager: "Quản lý", sales: "Nhân viên kinh doanh" };

/**
 * Cài đặt → Doanh nghiệp: nối app trên máy này với công ty (bản doanh nghiệp). Không nối thì là bản cá nhân như cũ.
 * Bước 1 dán mã kết nối quản lý gửi + email; bước 2 nhập mã xác nhận gửi về email.
 */
/**
 * Nick nào trên máy này "thuộc công ty": bật thì chủ / quản lý công ty giao được cho nhân viên (xem, chăm khách, quản trị)
 * và đọc được hội thoại của nick đó. Tắt thì nick chỉ mình bạn dùng.
 */
function SharedNicks() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [shared, setShared] = useState<number[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ accounts: Account[] }>("/api/accounts").then((r) => setAccounts(r.accounts)).catch(() => undefined);
    api<{ shared: number[] }>("/api/org/shared").then((r) => setShared(r.shared)).catch(() => undefined);
  }, []);
  const toggle = async (a: Account) => {
    const on = !shared.includes(a.id);
    if (on && !(await ask({ title: `Đưa nick “${a.name}” vào công ty?`, message: "Chủ công ty và quản lý sẽ đọc được hội thoại của nick này và giao được cho nhân viên khác dùng.", confirm: "Đưa vào công ty" }))) return;
    setError("");
    try {
      setShared((await api<{ shared: number[] }>(`/api/org/shared/${a.id}`, { method: "PUT", body: { on } })).shared);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <div className="org-nicks">
      <strong className="small">Nick Zalo thuộc công ty</strong>
      <p className="muted small">
        Bật cho nick dùng việc công ty: chủ công ty, quản lý đọc được hội thoại và giao nick cho nhân viên (Chỉ xem, Chăm khách, Quản trị nick) trên
        mục Công ty. Nick riêng thì để tắt: chỉ bạn dùng. Tin nhắn vẫn nằm trên máy này, người được giao mở qua trang app của máy.
      </p>
      <ul className="org-nick-list">
        {accounts.map((a) => (
          <li key={a.id}>
            <span className="org-nick-name">{a.name}</span>
            <span className="muted small">{shared.includes(a.id) ? "Thuộc công ty" : "Riêng của bạn"}</span>
            <button type="button" role="switch" aria-checked={shared.includes(a.id)} aria-label={`Nick ${a.name} thuộc công ty`} className="switch" onClick={() => toggle(a)}>
              <i />
            </button>
          </li>
        ))}
      </ul>
      {error && <div className="notice bad small">{error}</div>}
    </div>
  );
}

/**
 * Phiên của máy hỏng (VD máy ngủ đúng lúc làm mới phiên): nối lại bằng mã gửi về email đã nối. Không ngắt kết nối,
 * không cần mã mời: nick và quyền đã giao giữ nguyên.
 */
function Reconnect({ s, busy, run }: { s: OrgStatus; busy: boolean; run: (fn: () => Promise<OrgStatus>) => (e?: FormEvent) => Promise<void> }) {
  const [token, setToken] = useState("");
  return (
    <div className="notice warn stack org-reconnect">
      <div>
        <strong>Máy này đang mất kết nối với công ty</strong>
        <p className="small">
          Nick không đồng bộ lên mục Công ty, nhân viên đăng nhập bằng email chưa vào được. Bấm Nối lại để nhận mã mới qua <b>{s.email}</b>. Không cần ngắt
          kết nối, nick và quyền đã giao giữ nguyên.
        </p>
      </div>
      {s.reconnectPending ? (
        <form className="row" onSubmit={run(() => api<OrgStatus>("/api/org/reconnect/verify", { body: { token } }))}>
          <input value={token} onChange={(e) => setToken(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="6 số trong email" aria-label="Mã gửi về email" autoFocus />
          <button type="submit" className="primary" disabled={busy || !token.trim()}>
            {busy ? "Đang nối…" : "Xác nhận"}
          </button>
          <button type="button" className="link small" disabled={busy} onClick={run(() => api<OrgStatus>("/api/org/reconnect/start", { method: "POST" }))}>
            Gửi lại mã
          </button>
        </form>
      ) : (
        <div className="row">
          <button type="button" className="primary" disabled={busy} onClick={run(() => api<OrgStatus>("/api/org/reconnect/start", { method: "POST" }))}>
            {busy ? "Đang gửi…" : "Nối lại"}
          </button>
        </div>
      )}
    </div>
  );
}

export function OrgPage() {
  const [s, setS] = useState<OrgStatus | null>(null);
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<OrgStatus>("/api/org")
      .then(setS)
      .catch((err) => setError((err as Error).message));
  }, []);

  const run = (fn: () => Promise<OrgStatus>) => async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError("");
    try {
      setS(await fn());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!s) return error ? <div className="notice bad">{error}</div> : null;

  return (
    <section className="stack">
      <div className="card stack">
        <div className="row org-head">
          <Building2 aria-hidden className="org-icon" />
          <div>
            <strong>Bản doanh nghiệp</strong>
            <p className="muted small alert-intro">
              Dùng cho phòng kinh doanh: mỗi người chạy app trên máy mình với nick Zalo của mình. Nối vào công ty thì quản lý thấy máy này, các nick Zalo
              đang chạy, và giao được nick thuộc công ty cho nhân viên; nhân viên vào app trên máy này bằng email công ty, chỉ thấy nick được giao. <b>Tin nhắn của khách vẫn chỉ nằm trên máy
              này.</b> Dùng một mình thì không cần nối.
            </p>
          </div>
        </div>

        {s.connected ? (
          <>
            <dl className="info-dl org-dl">
              <dt>Công ty</dt>
              <dd>{s.orgName}</dd>
              <dt>Bạn là</dt>
              <dd>
                {s.displayName || s.email} · {ROLE[s.role] ?? s.role}
              </dd>
              <dt>Email</dt>
              <dd>{s.email}</dd>
              <dt>Đồng bộ</dt>
              <dd>{s.lastSync ? `lần cuối ${timeAndDay(s.lastSync)}` : "chưa đồng bộ lần nào"}</dd>
            </dl>
            {s.sessionLost ? (
              <Reconnect s={s} busy={busy} run={run} />
            ) : (
              s.error && <div className="notice bad small">{s.error}</div>
            )}
            <SharedNicks />
            <div className="row">
              <button type="button" disabled={busy} onClick={run(() => api<OrgStatus>("/api/org/sync", { method: "POST" }))}>
                <RefreshCw aria-hidden /> Đồng bộ ngay
              </button>
              <button
                type="button"
                className="link small danger"
                disabled={busy}
                onClick={async () => (await ask({ title: "Ngắt kết nối với công ty?", message: "App trên máy quay về bản cá nhân, dữ liệu trên máy giữ nguyên.", confirm: "Ngắt kết nối" })) && run(() => api<OrgStatus>("/api/org/disconnect", { method: "POST" }))()}
              >
                Ngắt kết nối
              </button>
            </div>
          </>
        ) : s.pendingEmail ? (
          <form className="stack org-form" onSubmit={run(() => api<OrgStatus>("/api/org/verify", { body: { token, displayName: name } }))}>
            <p className="small">
              Đã gửi mã xác nhận tới <b>{s.pendingEmail}</b> để vào <b>{s.pendingOrg || "công ty"}</b>. Mở email (xem cả mục Spam), nhập mã ở đây.
            </p>
            <label className="care-field">
              <span>Mã xác nhận</span>
              <input value={token} onChange={(e) => setToken(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="6 số trong email" autoFocus />
            </label>
            <label className="care-field">
              <span>Tên hiển thị trong công ty</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="VD: Hưng Sales" />
            </label>
            <div className="row">
              <button type="submit" className="primary" disabled={busy || !token.trim()}>
                {busy ? "Đang nối…" : "Vào công ty"}
              </button>
              <button type="button" className="link small" onClick={run(() => api<OrgStatus>("/api/org/cancel", { method: "POST" }))}>
                Làm lại
              </button>
            </div>
          </form>
        ) : (
          <form className="stack org-form" onSubmit={run(() => api<OrgStatus>("/api/org/start", { body: { code, email } }))}>
            <label className="care-field">
              <span>Mã kết nối (quản lý gửi cho bạn, bắt đầu bằng CDN1.)</span>
              <textarea rows={3} value={code} onChange={(e) => setCode(e.target.value)} placeholder="CDN1.…" spellCheck={false} />
            </label>
            <label className="care-field">
              <span>Email của bạn</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ten@congty.vn" autoComplete="email" />
            </label>
            <div className="row">
              <button type="submit" className="primary" disabled={busy || !code.trim() || !email.trim()}>
                {busy ? "Đang gửi…" : "Gửi mã xác nhận"}
              </button>
            </div>
          </form>
        )}
        {error && <div className="notice bad small">{error}</div>}
      </div>
      <RemoteAccess />
    </section>
  );
}

interface TunnelStatus {
  enabled: boolean;
  mode: "quick" | "named";
  hostname: string;
  hasToken: boolean;
  state: "off" | "downloading" | "starting" | "running" | "error";
  url: string;
  error: string;
  installed: boolean;
  logins: { at: number; who: string; ip: string; ok: boolean }[];
}
const TUNNEL_STATE: Record<TunnelStatus["state"], string> = {
  off: "Đang tắt",
  downloading: "Đang tải cloudflared (bản chính thức của Cloudflare)…",
  starting: "Đang mở…",
  running: "Đang mở",
  error: "Có lỗi",
};

/**
 * Mở app trên máy này ra Internet qua Cloudflare Tunnel: người được giao nick (máy chung văn phòng) hoặc quản lý vào từ
 * nơi khác bằng email công ty; bạn vào bằng mật khẩu máy. Không mở cổng modem; app vẫn chỉ nghe trong máy.
 */
function RemoteAccess() {
  const [t, setT] = useState<TunnelStatus | null>(null);
  const [mode, setMode] = useState<"quick" | "named">("quick");
  const [token, setToken] = useState("");
  const [hostname, setHostname] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const load = () =>
    api<TunnelStatus>("/api/org/tunnel")
      .then((r) => {
        setT(r);
        return r;
      })
      .catch(() => null);
  useEffect(() => {
    void load().then((r) => {
      if (r) {
        setMode(r.mode);
        setHostname(r.hostname);
      }
    });
  }, []);
  // Đang tải / đang mở: hỏi lại mỗi 2 giây tới khi xong.
  useEffect(() => {
    if (!t || (t.state !== "downloading" && t.state !== "starting")) return;
    const id = setInterval(() => void load(), 2000);
    return () => clearInterval(id);
  }, [t?.state]);
  if (!t) return null;
  const save = async (enabled: boolean) => {
    setBusy(true);
    setError("");
    try {
      setT(await api<TunnelStatus>("/api/org/tunnel", { method: "PUT", body: { enabled, mode, hostname, ...(token ? { token } : {}) } }));
      setToken("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    await navigator.clipboard.writeText(t.url).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="card stack">
      <div className="row between">
        <div>
          <strong>Mở từ xa</strong>
          <p className="muted small alert-intro">
            Cho mở app trên máy này từ nơi khác (điện thoại, máy ở nhà, máy nhân viên) qua Cloudflare Tunnel, không cần mở cổng modem. Ai mở cũng phải
            đăng nhập: nhân viên bằng email công ty (chỉ thấy nick được giao), bạn bằng mật khẩu máy. Dùng cho máy chung ở văn phòng chạy nick công ty,
            hoặc để quản lý xem nick trên máy này. Máy tắt hoặc ngủ thì không mở được.
          </p>
        </div>
        <button type="button" role="switch" aria-checked={t.enabled} aria-label="Mở từ xa" className="switch" disabled={busy} onClick={() => void save(!t.enabled)}>
          <i />
        </button>
      </div>
      <fieldset className="rep-group">
        <legend>Kiểu địa chỉ</legend>
        <label className="rep-check">
          <input type="radio" name="tmode" checked={mode === "quick"} onChange={() => setMode("quick")} />
          Địa chỉ tạm *.trycloudflare.com (không cần tài khoản; đổi mỗi lần app hoặc máy chạy lại, trang quản lý tự cập nhật nút Mở)
        </label>
        <label className="rep-check">
          <input type="radio" name="tmode" checked={mode === "named"} onChange={() => setMode("named")} />
          Địa chỉ cố định của công ty (VD https://cskh.congty.vn), cần tài khoản Cloudflare
        </label>
        {mode === "named" && (
          <div className="stack-sm">
            <label className="care-field">
              <span>Địa chỉ cố định</span>
              <input value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="https://cskh.congty.vn" />
            </label>
            <label className="care-field">
              <span>Token tunnel {t.hasToken && "(đã lưu, để trống nếu không đổi)"}</span>
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Cloudflare Zero Trust → Networks → Tunnels → Create → token" autoComplete="off" />
            </label>
          </div>
        )}
        {t.enabled && (mode !== t.mode || (mode === "named" && (hostname !== t.hostname || token))) && (
          <div>
            <button type="button" className="small-btn" disabled={busy} onClick={() => void save(true)}>
              Lưu và mở lại
            </button>
          </div>
        )}
      </fieldset>
      <div className="small">
        Trạng thái: <b>{TUNNEL_STATE[t.state]}</b>
        {t.url && (
          <>
            {" · "}
            <a href={t.url} target="_blank" rel="noreferrer">
              {t.url}
            </a>{" "}
            <button type="button" className="link small" onClick={() => void copy()}>
              {copied ? "Đã chép" : "Chép địa chỉ"}
            </button>
          </>
        )}
      </div>
      {(error || t.error) && <div className="notice bad small">{error || t.error}</div>}
      {t.logins.length > 0 && (
        <details className="small">
          <summary>Đăng nhập từ xa gần đây ({t.logins.length})</summary>
          <ul className="remote-log">
            {t.logins.map((l) => (
              <li key={`${l.at}-${l.ip}`}>
                <span className="muted">{timeAndDay(l.at)}</span> {l.who} · {l.ip} · {l.ok ? "vào được" : <b className="danger">sai mật khẩu</b>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
