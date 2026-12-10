import { useCallback, useEffect, useState } from "react";
import { Copy, RefreshCw, Trash2 } from "lucide-react";
import { type Level, LEVEL_LABEL, api } from "../api";
import { fullDate, timeAndDay } from "../ui";
import { ask } from "../dialog";

/**
 * Mục Công ty (chủ công ty, quản lý): thay trang quản lý trên web. Giao nick Zalo cho nhân viên, mời người mới,
 * đổi vai / khoá / gỡ thành viên, xem các máy. Luật thật nằm trên Supabase: app chỉ gửi lệnh bằng phiên của bạn.
 */
type Role = "owner" | "manager" | "sales";
type Perm = "so_dien_thoai" | "xuat_du_lieu" | "so_lieu" | "luu_crm" | "tinh_cach" | "lich_gui";
interface Member {
  user_id: string;
  role: Role;
  display_name: string;
  email: string;
  joined_at: string;
  locked?: boolean;
}
interface Company {
  orgName: string;
  me: { userId: string; role: Role | ""; manager: boolean };
  thisDevice: string;
  members: Member[];
  invites: { code: string; role: Role; expires_at: string; max_uses: number; uses: number }[];
  devices: { id: string; user_id: string; name: string; app_version: string; nicks: { name: string; state: string }[]; last_seen: string; remote_url?: string | null }[];
  nicks: { id: string; device_id: string; local_id: number; name: string; state: string }[];
  grants: { account_id: string; user_id: string; level: Level; perms: Perm[] | null }[];
  hasPerms: boolean;
}

export type CompanyTab = "nick" | "nguoi" | "may";
export const COMPANY_TABS: [CompanyTab, string][] = [
  ["nick", "Nick Zalo"],
  ["nguoi", "Thành viên"],
  ["may", "Máy"],
];
const ROLE: Record<Role, string> = { owner: "Chủ công ty", manager: "Quản lý", sales: "Nhân viên kinh doanh" };
const LEVEL_HINT: Record<Level, string> = {
  xem: "Đọc hội thoại, không nhắn được",
  cham: "Trả lời khách, duyệt nháp, gắn nhãn",
  quan_tri: "Thêm: kết nối Zalo, giới hạn gửi, báo cáo, tạm dừng trợ lý",
};
const PERMS: { key: Perm; label: string; hint: string }[] = [
  { key: "so_dien_thoai", label: "Xem SĐT khách", hint: "Tắt thì app che số điện thoại khách (091••••678) ở mọi chỗ" },
  { key: "luu_crm", label: "Lưu CRM", hint: "Lưu, cập nhật khách vào CRM (cần mức Chăm khách)" },
  { key: "so_lieu", label: "Xem số liệu", hint: "Insight (phân tích khách), thống kê nhóm" },
  { key: "xuat_du_lieu", label: "Xuất dữ liệu", hint: "Tải CSV nhóm, xuất báo cáo Insight" },
  { key: "tinh_cach", label: "Sửa tính cách", hint: "Tính cách trợ lý, kiến thức, câu hỏi thường gặp" },
  { key: "lich_gui", label: "Lịch gửi & nhóm", hint: "Lịch gửi tin, nhóm Zalo, chào thành viên mới" },
];
const DEFAULT_PERMS: Record<Level, Perm[]> = { xem: ["so_lieu"], cham: ["so_dien_thoai", "so_lieu", "luu_crm"], quan_tri: PERMS.map((p) => p.key) };
const ONLINE_MS = 15 * 60_000;
const online = (iso: string) => Date.now() - Date.parse(iso) < ONLINE_MS;
const who = (m?: Member) => (m ? m.display_name || m.email : "Người đã rời công ty");

export function CompanyPage({ tab, onTab, onGoOrg }: { tab: CompanyTab; onTab: (t: CompanyTab) => void; onGoOrg: () => void }) {
  const [c, setC] = useState<Company | null>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setC(await api<Company>("/api/company"));
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  /** Chạy một lệnh, báo kết quả, tải lại. */
  const act = async (fn: () => Promise<unknown>, done = "") => {
    setBusy(true);
    setMsg("");
    setError("");
    try {
      await fn();
      if (done) setMsg(done);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!c) {
    return error ? (
      <div className="card stack">
        <div className="notice bad">{error}</div>
        {/Cài đặt|nối lại|hết hạn/i.test(error) && (
          <div className="row">
            <button type="button" onClick={onGoOrg}>
              Mở Cài đặt → Doanh nghiệp
            </button>
          </div>
        )}
      </div>
    ) : (
      <p className="muted">Đang tải…</p>
    );
  }

  const byId = new Map(c.members.map((m) => [m.user_id, m]));
  return (
    <div className="company stack">
      <div className="company-head">
        <div>
          <h2>{c.orgName}</h2>
          <p className="muted small">
            Bạn là {ROLE[c.me.role as Role] ?? "thành viên"}
            {!c.me.manager && " · chỉ xem, chủ công ty hoặc quản lý mới sửa được"}
          </p>
        </div>
        <button type="button" className="small-btn" onClick={() => act(async () => undefined)} disabled={busy}>
          <RefreshCw aria-hidden /> Tải lại
        </button>
      </div>
      <div className="utabs" role="tablist" aria-label="Công ty">
        {COMPANY_TABS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => onTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {msg && <div className="notice ok small">{msg}</div>}
      {error && <div className="notice bad small">{error}</div>}
      {tab === "nick" && <NickTab c={c} byId={byId} busy={busy} act={act} />}
      {tab === "nguoi" && <MemberTab c={c} busy={busy} act={act} />}
      {tab === "may" && <DeviceTab c={c} byId={byId} busy={busy} act={act} />}
    </div>
  );
}

type Act = (fn: () => Promise<unknown>, done?: string) => Promise<void>;

/** Nick Zalo thuộc công ty: ai có toàn quyền, ai được giao mức nào, làm thêm được gì. */
function NickTab({ c, byId, busy, act }: { c: Company; byId: Map<string, Member>; busy: boolean; act: Act }) {
  if (!c.nicks.length) {
    return (
      <div className="card stack">
        <strong>Chưa có nick Zalo nào thuộc công ty</strong>
        <p className="muted small">
          Trên máy đang chạy nick, vào Cài đặt → Doanh nghiệp, bật "thuộc công ty" cho nick cần giao. Khoảng 5 phút sau nick hiện ở đây (bấm Đồng bộ ngay
          để nhanh hơn).
        </p>
      </div>
    );
  }
  return (
    <div className="stack">
      {c.nicks.map((n) => (
        <NickCard key={n.id} c={c} nick={n} byId={byId} busy={busy} act={act} />
      ))}
    </div>
  );
}

function NickCard({ c, nick, byId, busy, act }: { c: Company; nick: Company["nicks"][number]; byId: Map<string, Member>; busy: boolean; act: Act }) {
  const [pick, setPick] = useState("");
  const [level, setLevel] = useState<Level>("cham");
  const device = c.devices.find((d) => d.id === nick.device_id);
  const grants = c.grants.filter((g) => g.account_id === nick.id);
  // Chủ máy và mọi người không phải nhân viên kinh doanh có đủ quyền trên nick, không cần giao.
  const full = c.members.filter((m) => m.user_id === device?.user_id || m.role !== "sales");
  const canGive = c.members.filter((m) => m.role === "sales" && m.user_id !== device?.user_id && !grants.some((g) => g.user_id === m.user_id));
  const edit = c.me.manager;
  const save = (userId: string, body: { level?: Level; perms?: Perm[] | null }, done = "Đã lưu.") =>
    act(() => api("/api/company/grants", { method: "PATCH", body: { accountId: nick.id, userId, ...body } }), done);

  return (
    <section className="card stack company-nick">
      <div className="company-nick-head">
        <div>
          <strong>{nick.name}</strong>
          <p className="muted small">
            <span className={`dot ${nick.state === "connected" ? "on" : "off"}`} /> {nick.state === "connected" ? "Đang chạy" : "Chưa kết nối"} · máy{" "}
            {device?.name || "?"} của {who(byId.get(device?.user_id ?? ""))}
            {device && !online(device.last_seen) ? " · máy đang tắt" : ""}
          </p>
        </div>
      </div>
      <p className="small">
        <span className="muted">Toàn quyền: </span>
        {full.map((m) => who(m)).join(", ")}
      </p>
      {grants.length > 0 && (
        <div className="table-wrap">
          <table className="task-table company-table">
            <thead>
              <tr>
                <th>Người được giao</th>
                <th>Mức</th>
                {c.hasPerms && <th>Làm thêm được</th>}
                {edit && <th aria-label="Gỡ" />}
              </tr>
            </thead>
            <tbody>
              {grants.map((g) => {
                const m = byId.get(g.user_id);
                const perms = g.perms ?? DEFAULT_PERMS[g.level];
                return (
                  <tr key={g.user_id}>
                    <td>
                      {who(m)}
                      {m?.locked && <span className="badge task-st-huy">Đang khoá</span>}
                      <div className="muted small">{m?.email}</div>
                    </td>
                    <td>
                      {edit ? (
                        <select
                          value={g.level}
                          disabled={busy}
                          title={LEVEL_HINT[g.level]}
                          // Đổi mức thì ô quyền về mặc định của mức mới.
                          onChange={(e) => save(g.user_id, { level: e.target.value as Level, ...(c.hasPerms ? { perms: null } : {}) })}
                        >
                          {(Object.keys(LEVEL_LABEL) as Level[]).map((l) => (
                            <option key={l} value={l}>
                              {LEVEL_LABEL[l]}
                            </option>
                          ))}
                        </select>
                      ) : (
                        LEVEL_LABEL[g.level]
                      )}
                    </td>
                    {c.hasPerms && (
                      <td>
                        <div className="company-perms">
                          {PERMS.map((p) => {
                            const on = perms.includes(p.key);
                            const needCham = p.key === "luu_crm" && g.level === "xem";
                            return (
                              <label key={p.key} className={on ? "company-perm on" : "company-perm"} title={needCham ? "Cần mức Chăm khách" : p.hint}>
                                <input
                                  type="checkbox"
                                  checked={on}
                                  disabled={!edit || busy || needCham}
                                  onChange={() => {
                                    const next = on ? perms.filter((x) => x !== p.key) : [...perms, p.key];
                                    const same = next.length === DEFAULT_PERMS[g.level].length && next.every((x) => DEFAULT_PERMS[g.level].includes(x));
                                    void save(g.user_id, { perms: same ? null : next });
                                  }}
                                />
                                {p.label}
                              </label>
                            );
                          })}
                          {g.perms && edit && (
                            <button type="button" className="link small" disabled={busy} onClick={() => save(g.user_id, { perms: null }, "Đã đặt lại theo mức.")}>
                              Đặt lại theo mức
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                    {edit && (
                      <td>
                        <button
                          type="button"
                          className="icon-only"
                          aria-label={`Gỡ ${who(m)} khỏi nick ${nick.name}`}
                          title="Gỡ khỏi nick"
                          disabled={busy}
                          onClick={async () =>
                            (await ask({ title: `Gỡ ${who(m)} khỏi nick ${nick.name}?`, message: "Người này không thấy nick này nữa. Giao lại được bất cứ lúc nào.", confirm: "Gỡ khỏi nick" })) &&
                            act(() => api("/api/company/grants", { method: "DELETE", body: { accountId: nick.id, userId: g.user_id } }), "Đã gỡ.")
                          }
                        >
                          <Trash2 aria-hidden />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {edit &&
        (canGive.length ? (
          <div className="row company-give">
            <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Chọn nhân viên">
              <option value="">Giao cho nhân viên…</option>
              {canGive.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {who(m)}
                </option>
              ))}
            </select>
            <select value={level} onChange={(e) => setLevel(e.target.value as Level)} aria-label="Mức" title={LEVEL_HINT[level]}>
              {(Object.keys(LEVEL_LABEL) as Level[]).map((l) => (
                <option key={l} value={l}>
                  {LEVEL_LABEL[l]}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="primary"
              disabled={busy || !pick}
              onClick={() =>
                act(() => api("/api/company/grants", { body: { accountId: nick.id, userId: pick, level } }), `Đã giao nick ${nick.name}.`).then(() => setPick(""))
              }
            >
              Giao
            </button>
          </div>
        ) : (
          <p className="muted small">Mọi nhân viên kinh doanh đã được giao nick này. Mời thêm người ở tab Thành viên.</p>
        ))}
    </section>
  );
}

/** Thành viên: mời người mới (mã kết nối), đổi vai, khoá, gỡ, chuyển quyền chủ. */
function MemberTab({ c, busy, act }: { c: Company; busy: boolean; act: Act }) {
  const [role, setRole] = useState<Role>("sales");
  const [made, setMade] = useState<{ code: string; role: Role } | null>(null);
  const [copied, setCopied] = useState(false);
  const me = c.me;
  const canEdit = (m: Member) => m.user_id !== me.userId && m.role !== "owner" && (me.role === "owner" || (me.role === "manager" && m.role === "sales"));
  const nickCount = (id: string) => c.grants.filter((g) => g.user_id === id).length;
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="stack">
      {me.manager && (
        <section className="card stack">
          <strong>Mời người mới</strong>
          <p className="muted small">
            Tạo mã kết nối rồi gửi cho người đó (Zalo, email). Người đó dán mã ở màn đăng nhập app của máy dùng chung (Lần đầu vào? Nhập mã kết nối), hoặc
            trong Cài đặt → Doanh nghiệp nếu cài app trên máy riêng. Mã dùng được một lần, hết hạn sau 7 ngày.
          </p>
          <div className="row">
            <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Vai của người mới">
              <option value="sales">{ROLE.sales}</option>
              {me.role === "owner" && <option value="manager">{ROLE.manager}</option>}
            </select>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  const r = await api<{ code: string }>("/api/company/invites", { body: { role } });
                  setMade({ code: r.code, role });
                  setCopied(false);
                })
              }
            >
              Tạo mã kết nối
            </button>
          </div>
          {made && (
            <div className="company-code stack-sm">
              <span className="small">
                Mã cho <b>{ROLE[made.role]}</b>:
              </span>
              <textarea readOnly rows={3} value={made.code} onFocus={(e) => e.currentTarget.select()} spellCheck={false} aria-label="Mã kết nối vừa tạo" />
              <div className="row">
                <button type="button" onClick={() => copy(made.code)}>
                  <Copy aria-hidden /> {copied ? "Đã chép" : "Chép mã"}
                </button>
              </div>
            </div>
          )}
          {c.invites.length > 0 && (
            <div className="stack-sm">
              <span className="muted small">Mã chưa dùng</span>
              <ul className="company-invites">
                {c.invites.map((i) => (
                  <li key={i.code}>
                    <code>{i.code}</code>
                    <span className="small">{ROLE[i.role]}</span>
                    <span className="muted small">hết hạn {timeAndDay(Date.parse(i.expires_at))}</span>
                    <button
                      type="button"
                      className="link small danger"
                      disabled={busy}
                      onClick={async () => (await ask({ title: "Thu hồi mã mời này?", message: "Người chưa dùng mã sẽ không vào được nữa.", confirm: "Thu hồi mã" })) && act(() => api(`/api/company/invites/${encodeURIComponent(i.code)}`, { method: "DELETE" }), "Đã thu hồi mã.")}
                    >
                      Thu hồi
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
      <section className="card">
        <div className="table-wrap">
          <table className="task-table company-table">
            <thead>
              <tr>
                <th>Người</th>
                <th>Vai</th>
                <th>Nick giao</th>
                <th>Vào từ</th>
                <th aria-label="Việc" />
              </tr>
            </thead>
            <tbody>
              {c.members.map((m) => {
                const e = canEdit(m);
                return (
                  <tr key={m.user_id}>
                    <td>
                      {who(m)}
                      {m.user_id === me.userId && <span className="muted small"> (bạn)</span>}
                      {m.locked && <span className="badge task-st-huy">Đang khoá</span>}
                      <div className="muted small">{m.email}</div>
                    </td>
                    <td>
                      {e && me.role === "owner" ? (
                        <select
                          value={m.role}
                          disabled={busy}
                          onChange={(ev) => act(() => api(`/api/company/members/${m.user_id}`, { method: "PATCH", body: { role: ev.target.value } }), "Đã đổi vai.")}
                        >
                          <option value="sales">Nhân viên</option>
                          <option value="manager">{ROLE.manager}</option>
                        </select>
                      ) : (
                        ROLE[m.role]
                      )}
                    </td>
                    <td className="nowrap">{m.role === "sales" ? nickCount(m.user_id) || <span className="muted">chưa có</span> : <span className="muted">toàn quyền</span>}</td>
                    <td className="muted small nowrap">{m.joined_at ? fullDate(Date.parse(m.joined_at)) : ""}</td>
                    <td>
                      <div className="row company-actions">
                        {me.role === "owner" && m.user_id !== me.userId && (
                          <button
                            type="button"
                            className="link small"
                            disabled={busy}
                            onClick={async () =>
                              (await ask({ title: `Chuyển quyền chủ công ty cho ${who(m)}?`, message: "Bạn sẽ thành Quản lý và không tự lấy lại được.", confirm: "Chuyển quyền chủ", danger: true })) &&
                              act(() => api(`/api/company/members/${m.user_id}/transfer-owner`, { method: "POST" }), "Đã chuyển quyền chủ công ty.")
                            }
                          >
                            Chuyển quyền chủ
                          </button>
                        )}
                        {e && m.locked !== undefined && (
                          <button
                            type="button"
                            className="link small"
                            disabled={busy}
                            onClick={() =>
                              act(() => api(`/api/company/members/${m.user_id}`, { method: "PATCH", body: { locked: !m.locked } }), m.locked ? "Đã mở khoá." : "Đã khoá.")
                            }
                          >
                            {m.locked ? "Mở khoá" : "Khoá"}
                          </button>
                        )}
                        {e && (
                          <button
                            type="button"
                            className="link small danger"
                            disabled={busy}
                            onClick={async () =>
                              (await ask({ title: `Gỡ ${who(m)} khỏi công ty?`, message: "Người này mất mọi nick được giao. Dữ liệu trên các máy giữ nguyên.", confirm: "Gỡ khỏi công ty", danger: true })) &&
                              act(() => api(`/api/company/members/${m.user_id}`, { method: "DELETE" }), "Đã gỡ khỏi công ty.")
                            }
                          >
                            Gỡ
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/** Các máy đang chạy app của công ty: ai, phiên bản nào, nick nào, còn bật không. */
function DeviceTab({ c, byId, busy, act }: { c: Company; byId: Map<string, Member>; busy: boolean; act: Act }) {
  // Gỡ được: máy đã tắt (máy đang chạy gỡ đi sẽ tự hiện lại), không phải máy đang dùng; chủ máy hoặc chủ / quản lý công ty.
  const canRemove = (d: Company["devices"][number]) => d.id !== c.thisDevice && !online(d.last_seen) && (c.me.manager || d.user_id === c.me.userId);
  const remove = async (d: Company["devices"][number]) => {
    const shared = c.nicks.filter((n) => n.device_id === d.id);
    const lost = shared.length ? ` Nick thuộc công ty trên máy này sẽ biến khỏi mục Công ty cùng quyền đã giao: ${shared.map((n) => n.name).join(", ")}.` : "";
    const ok = await ask({
      title: `Gỡ máy ${d.name || "không tên"} (v${d.app_version}, của ${who(byId.get(d.user_id))}) khỏi công ty?`,
      message: `Dữ liệu trên chính máy đó không bị xoá. Nếu máy đó bật app lại, nó sẽ tự hiện lại.${lost}`,
      confirm: "Gỡ máy",
    });
    if (!ok) return;
    void act(() => api(`/api/company/devices/${encodeURIComponent(d.id)}`, { method: "DELETE" }), "Đã gỡ máy.");
  };
  const on = c.devices.filter((d) => online(d.last_seen)).length;
  const nicksOn = c.devices.reduce((n, d) => n + (online(d.last_seen) ? d.nicks.filter((x) => x.state === "connected").length : 0), 0);
  const noDevice = c.members.filter((m) => !c.devices.some((d) => d.user_id === m.user_id));
  return (
    <div className="stack">
      <div className="company-stats">
        <div className="card">
          <span className="muted small">Thành viên</span>
          <strong>{c.members.length}</strong>
        </div>
        <div className="card">
          <span className="muted small">Máy đang bật</span>
          <strong>
            {on}/{c.devices.length}
          </strong>
        </div>
        <div className="card">
          <span className="muted small">Nick đang chạy</span>
          <strong>{nicksOn}</strong>
        </div>
      </div>
      <section className="card">
        {c.devices.length ? (
          <div className="table-wrap">
            <table className="task-table company-table">
              <thead>
                <tr>
                  <th>Máy</th>
                  <th>Của</th>
                  <th>Nick Zalo</th>
                  <th>Phiên bản</th>
                  <th>Lần cuối thấy</th>
                  <th aria-label="Gỡ" />
                </tr>
              </thead>
              <tbody>
                {c.devices.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <span className={`dot ${online(d.last_seen) ? "on" : "off"}`} /> {d.name || "Không tên"}
                    </td>
                    <td>{who(byId.get(d.user_id))}</td>
                    <td className="small">{d.nicks.length ? d.nicks.map((n) => n.name).join(", ") : <span className="muted">chưa có</span>}</td>
                    <td className="small">{d.app_version ? `v${d.app_version}` : ""}</td>
                    <td className="muted small">
                      {d.id === c.thisDevice ? "máy này" : online(d.last_seen) ? "đang bật" : timeAndDay(Date.parse(d.last_seen))}
                    </td>
                    <td>
                      {canRemove(d) && (
                        <button type="button" className="link small danger" disabled={busy} onClick={() => remove(d)}>
                          Gỡ máy
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">Chưa có máy nào nối vào công ty.</p>
        )}
      </section>
      {noDevice.length > 0 && (
        <p className="muted small">
          Chưa có máy riêng: {noDevice.map((m) => who(m)).join(", ")}. Người dùng máy chung đăng nhập bằng email thì không cần máy riêng.
        </p>
      )}
    </div>
  );
}
