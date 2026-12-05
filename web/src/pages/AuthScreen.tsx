import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";

type Status = { platform?: string; installKind?: "launcher" | "git" | "folder"; orgLogin?: { orgName: string } | null };

/** Cách đặt lại mật khẩu ngay trên máy cài app, theo hệ điều hành và cách cài. */
function ResetHelp({ status }: { status: Status }) {
  const { platform = "", installKind = "folder" } = status;
  let steps: React.ReactNode;
  if (installKind !== "launcher") {
    steps = (
      <>
        <p>Mở cửa sổ lệnh trong thư mục app (nơi có file package.json) rồi chạy:</p>
        <pre className="doc-text auth-cmd">npm run reset-password</pre>
      </>
    );
  } else if (platform === "win32") {
    steps = (
      <ol>
        <li>
          Bấm nút Start, gõ <b>Đặt lại mật khẩu Trợ lý CDN</b> rồi bấm Enter.
        </li>
        <li>Cửa sổ hiện tên đăng nhập và mật khẩu mới. Ghi lại rồi đăng nhập ở đây.</li>
      </ol>
    );
  } else if (platform === "darwin") {
    steps = (
      <>
        <p>Mở Terminal (Command + phím cách, gõ Terminal), dán lệnh này rồi bấm Enter:</p>
        <pre className="doc-text auth-cmd">bash ~/Library/Application\ Support/TroLyCDN/dat-lai-mat-khau.sh</pre>
        <p>Terminal hiện tên đăng nhập và mật khẩu mới.</p>
      </>
    );
  } else {
    steps = (
      <>
        <p>Trên máy chủ (VPS) chạy:</p>
        <pre className="doc-text auth-cmd">bash ~/.tro-ly-cdn/dat-lai-mat-khau.sh</pre>
      </>
    );
  }
  return (
    <div className="auth-help small">
      <strong>Quên mật khẩu?</strong>
      <p className="muted">Mật khẩu chỉ đặt lại được trên chính máy đang chạy app, để người khác không chiếm được nick Zalo của bạn. Dữ liệu giữ nguyên.</p>
      {steps}
    </div>
  );
}

/** Nhân viên đăng nhập bằng email công ty (máy đã nối công ty): nhập email → nhận mã 6 số → vào, chỉ thấy nick được giao. */
function OrgLoginForm({ orgName, onDone, onBack, onJoin }: { orgName: string; onDone: () => void; onBack: () => void; onJoin: () => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (!sent) {
        await api("/api/auth/org/start", { body: { email } });
        setSent(true);
      } else {
        await api("/api/auth/org/verify", { body: { email, token: code } });
        onDone();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card auth" onSubmit={submit}>
      <h1>Trợ lý CDN</h1>
      <p className="muted">
        Đăng nhập bằng email của bạn trong công ty <b>{orgName}</b>. Bạn sẽ thấy các nick Zalo quản lý đã giao cho mình.
      </p>
      <label>
        Email công ty
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required disabled={sent} />
      </label>
      {sent && (
        <label>
          Mã 6 số gửi tới email
          <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" required autoFocus />
        </label>
      )}
      {error && <p className="error">{error}</p>}
      <button className="primary" disabled={busy}>
        {busy ? "Đang xử lý…" : sent ? "Đăng nhập" : "Gửi mã"}
      </button>
      {sent && (
        <button type="button" className="link auth-forgot" onClick={() => (setSent(false), setCode(""))}>
          Đổi email / gửi lại mã
        </button>
      )}
      <button type="button" className="link auth-forgot" onClick={onJoin}>
        Lần đầu vào? Nhập mã kết nối quản lý gửi
      </button>
      <button type="button" className="link auth-forgot" onClick={onBack}>
        Đăng nhập bằng mật khẩu máy
      </button>
    </form>
  );
}

/**
 * Người mới vào công ty ngay trên máy dùng chung, không cần cài app riêng: dán mã kết nối quản lý gửi + email → mã
 * 6 số + tên → vào luôn (thấy nick quản lý giao cho mình).
 */
function OrgJoinForm({ orgName, onDone, onBack }: { orgName: string; onDone: () => void; onBack: () => void }) {
  const [connect, setConnect] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (!sent) {
        await api("/api/auth/org/join/start", { body: { code: connect, email } });
        setSent(true);
      } else {
        await api("/api/auth/org/join/verify", { body: { email, token: code, displayName: name } });
        onDone();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card auth" onSubmit={submit}>
      <h1>Vào công ty {orgName}</h1>
      <p className="muted">Dán mã kết nối quản lý gửi cho bạn (bắt đầu bằng CDN1.) và email của bạn. Không cần cài app riêng.</p>
      <label>
        Mã kết nối
        <textarea value={connect} onChange={(e) => setConnect(e.target.value)} rows={3} required disabled={sent} spellCheck={false} />
      </label>
      <label>
        Email của bạn
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required disabled={sent} />
      </label>
      {sent && (
        <>
          <label>
            Mã 6 số gửi tới email
            <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" required autoFocus />
          </label>
          <label>
            Tên của bạn
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required placeholder="Quản lý sẽ thấy tên này" />
          </label>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <button className="primary" disabled={busy}>
        {busy ? "Đang xử lý…" : sent ? "Vào công ty" : "Gửi mã"}
      </button>
      {sent && (
        <button type="button" className="link auth-forgot" onClick={() => (setSent(false), setCode(""))}>
          Sửa mã kết nối / email
        </button>
      )}
      <button type="button" className="link auth-forgot" onClick={onBack}>
        Đã có tài khoản? Đăng nhập bằng email
      </button>
    </form>
  );
}

export function AuthScreen({ firstRun, onDone }: { firstRun: boolean; onDone: () => void }) {
  const [viaOrg, setViaOrg] = useState<false | "login" | "join">(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [status, setStatus] = useState<Status>({});
  useEffect(() => {
    api<Status>("/api/status").then(setStatus).catch(() => undefined);
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (firstRun && password !== confirm) return setError("Hai lần nhập mật khẩu không khớp");
    setBusy(true);
    try {
      await api(firstRun ? "/api/setup" : "/api/login", { body: { username, password } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (viaOrg && status.orgLogin) {
    return (
      <div className="center">
        {viaOrg === "join" ? (
          <OrgJoinForm orgName={status.orgLogin.orgName} onDone={onDone} onBack={() => setViaOrg("login")} />
        ) : (
          <OrgLoginForm orgName={status.orgLogin.orgName} onDone={onDone} onBack={() => setViaOrg(false)} onJoin={() => setViaOrg("join")} />
        )}
      </div>
    );
  }

  return (
    <div className="center">
      <form className="card auth" onSubmit={submit}>
        <h1>Trợ lý CDN</h1>
        <p className="muted">
          {firstRun
            ? "Lần đầu mở app: tạo tài khoản quản trị. Chỉ người có tài khoản này mới vào được trang quản lý."
            : "Đăng nhập để quản lý trợ lý."}
        </p>
        <label>
          Tên đăng nhập
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
        </label>
        <label>
          Mật khẩu
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={firstRun ? "new-password" : "current-password"}
            required
          />
        </label>
        {firstRun && (
          <label>
            Nhập lại mật khẩu
            <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
          </label>
        )}
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? "Đang xử lý…" : firstRun ? "Tạo tài khoản" : "Đăng nhập"}
        </button>
        {!firstRun && (
          <button type="button" className="link auth-forgot" aria-expanded={forgot} onClick={() => setForgot((v) => !v)}>
            Quên mật khẩu?
          </button>
        )}
        {!firstRun && forgot && <ResetHelp status={status} />}
        {!firstRun && status.orgLogin && (
          <button type="button" className="auth-org" onClick={() => setViaOrg("login")}>
            Nhân viên {status.orgLogin.orgName}? Đăng nhập bằng email công ty
          </button>
        )}
      </form>
    </div>
  );
}
