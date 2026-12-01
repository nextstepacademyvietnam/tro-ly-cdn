"use client";
import { useCallback, useEffect, useState } from "react";
import { Shell, useOrg } from "@/lib/shell";
import { connectCode, supabase, timeAgo } from "@/lib/supabase";

type Level = "xem" | "cham" | "quan_tri";
const LEVEL_LABEL: Record<Level, string> = { xem: "Chỉ xem", cham: "Chăm khách", quan_tri: "Quản trị nick" };
const LEVEL_HINT: Record<Level, string> = {
  xem: "Đọc hội thoại",
  cham: "Thêm: trả lời khách, duyệt nháp, gắn nhãn",
  quan_tri: "Thêm: kết nối Zalo, giới hạn gửi, báo cáo, tạm dừng trợ lý",
};

/** Ô quyền trên từng người, từng nick (giống ô tick phân quyền của Pancake). Khớp 0005_o_quyen_khoa.sql và app. */
type Perm = "so_dien_thoai" | "xuat_du_lieu" | "so_lieu" | "luu_crm" | "tinh_cach" | "lich_gui";
const PERMS: { key: Perm; label: string; hint: string }[] = [
  { key: "so_dien_thoai", label: "Xem SĐT", hint: "Xem số điện thoại khách. Tắt thì app che số (091••••678)" },
  { key: "xuat_du_lieu", label: "Xuất dữ liệu", hint: "Tải file CSV nhóm, xuất báo cáo phân tích khách" },
  { key: "so_lieu", label: "Số liệu", hint: "Xem Insight (phân tích khách), thống kê nhóm" },
  { key: "luu_crm", label: "Lưu CRM", hint: "Lưu, cập nhật khách vào CRM (cần mức Chăm khách)" },
  { key: "tinh_cach", label: "Tính cách", hint: "Sửa tính cách trợ lý, kiến thức, câu hỏi thường gặp" },
  { key: "lich_gui", label: "Lịch gửi", hint: "Lịch gửi tin, nhóm Zalo, chào thành viên mới" },
];
const DEFAULT_PERMS: Record<Level, Perm[]> = {
  xem: ["so_lieu"],
  cham: ["so_dien_thoai", "so_lieu", "luu_crm"],
  quan_tri: PERMS.map((p) => p.key),
};

interface Nick {
  id: string;
  device_id: string;
  local_id: number;
  name: string;
  state: string;
  updated_at: string;
}
interface Device {
  id: string;
  user_id: string;
  name: string;
  last_seen: string;
  remote_url?: string | null;
}
interface Grant {
  account_id: string;
  user_id: string;
  level: Level;
  perms: Perm[] | null;
}
interface Member {
  user_id: string;
  display_name: string;
  email: string;
  role: "owner" | "manager" | "sales";
  locked?: boolean;
}

const online = (d?: Device) => Boolean(d && Date.now() - Date.parse(d.last_seen) < 15 * 60_000);
const effective = (g: Grant) => g.perms ?? DEFAULT_PERMS[g.level];

/**
 * Phân quyền theo nick Zalo, kiểu Pancake: mỗi nick một bảng, nhóm "Toàn quyền" (chủ máy, chủ công ty, quản lý) ở trên,
 * người được giao ở dưới với mức và hàng ô tick. Nút Thêm mới có 2 thẻ: thêm người trong công ty / tạo mã kết nối.
 * Luật thật nằm ở Supabase (RLS) và app trên máy; trang này chỉ là chỗ chỉnh.
 */
function Nicks() {
  const { member, userId } = useOrg();
  const manager = member.role === "owner" || member.role === "manager";
  const [nicks, setNicks] = useState<Nick[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState("");
  /** Chưa chạy 0005 trên Supabase: ẩn ô tick, khoá (cột chưa có). */
  const [hasPerms, setHasPerms] = useState(true);
  const [adding, setAdding] = useState<{ nick: string; tab: "nguoi" | "ma"; user: string; level: Level; code: string } | null>(null);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const org = member.org_id;
    const sb = supabase();
    type Res = { data: unknown[] | null; error: { message: string } | null };
    let [g, m]: Res[] = await Promise.all([
      sb.from("account_grants").select("account_id, user_id, level, perms").eq("org_id", org),
      sb.from("members").select("user_id, display_name, email, role, locked").eq("org_id", org),
    ]);
    const old = Boolean(g.error && /perms/.test(g.error.message)) || Boolean(m.error && /locked/.test(m.error.message));
    if (old) {
      [g, m] = await Promise.all([
        sb.from("account_grants").select("account_id, user_id, level").eq("org_id", org),
        sb.from("members").select("user_id, display_name, email, role").eq("org_id", org),
      ]);
    }
    setHasPerms(!old);
    const [n, d] = await Promise.all([sb.from("zalo_accounts").select("*").eq("org_id", org).order("name"), sb.from("devices").select("*").eq("org_id", org)]);
    const err = n.error ?? d.error ?? g.error ?? m.error;
    if (err) setError(/relation .* does not exist|zalo_accounts/.test(err.message) ? "Chưa chạy file 0003_nick_quyen.sql trên Supabase (xem org/README.md)." : err.message);
    setNicks((n.data ?? []) as Nick[]);
    setDevices((d.data ?? []) as Device[]);
    setGrants(((g.data ?? []) as Grant[]).map((x) => ({ ...x, perms: x.perms ?? null })));
    setMembers((m.data ?? []) as Member[]);
  }, [member.org_id]);
  useEffect(() => {
    void load();
  }, [load]);

  const person = (id: string) => members.find((x) => x.user_id === id);
  const name = (id: string) => {
    const m = person(id);
    return m?.display_name || m?.email || "—";
  };
  const run = async (fn: () => PromiseLike<{ error: { message: string } | null }>, ok = "") => {
    setError("");
    setMsg("");
    const { error } = await fn();
    if (error) setError(error.message);
    else if (ok) setMsg(ok);
    await load();
    return !error;
  };
  const update = (g: Grant, patch: Partial<Grant>) =>
    run(() => supabase().from("account_grants").update(patch).eq("account_id", g.account_id).eq("user_id", g.user_id));
  // Đổi mức thì ô tick về mặc định của mức mới (như chọn lại nhóm quyền).
  const setLevel = (g: Grant, level: Level) => update(g, hasPerms ? { level, perms: null } : { level });
  const toggle = (g: Grant, p: Perm, on: boolean) => {
    const cur = effective(g);
    const next = PERMS.map((x) => x.key).filter((k) => (k === p ? on : cur.includes(k)));
    return update(g, { perms: next });
  };
  const remove = (g: Grant) => {
    if (!confirm(`Gỡ quyền của ${name(g.user_id)} trên nick này?`)) return;
    void run(() => supabase().from("account_grants").delete().eq("account_id", g.account_id).eq("user_id", g.user_id));
  };
  const add = () => {
    if (!adding?.user) return;
    void run(
      () => supabase().from("account_grants").insert({ account_id: adding.nick, org_id: member.org_id, user_id: adding.user, level: adding.level }),
      `Đã giao nick cho ${name(adding.user)}.`,
    ).then((ok) => ok && setAdding(null));
  };
  const makeCode = async () => {
    if (!adding) return;
    setError("");
    const { data, error } = await supabase().rpc("create_invite", { p_org: member.org_id, p_role: "sales" });
    if (error) return setError(error.message);
    setAdding({ ...adding, code: connectCode(String(data), member.orgs?.name ?? "") });
  };

  const cols = hasPerms ? PERMS.length : 0;
  return (
    <div className="stack">
      <div className="head">
        <h1>Nick Zalo</h1>
      </div>
      <p className="muted small">
        Nick hiện ở đây khi chủ máy bật <b>Thuộc công ty</b> trong app Trợ lý CDN (Cài đặt → Doanh nghiệp). Mỗi nick giao cho ai, mức nào, được làm thêm gì
        (ô tick) là do chủ công ty hoặc quản lý chỉnh ở đây. Nhân viên đăng nhập app trên máy đó bằng email công ty và chỉ thấy nick được giao.
      </p>
      {!hasPerms && manager && <div className="notice">Chưa chạy file 0005_o_quyen_khoa.sql trên Supabase nên chưa có ô quyền và khoá thành viên.</div>}
      {error && <div className="notice bad">{error}</div>}
      {msg && <div className="notice ok">{msg}</div>}
      {nicks.length === 0 && !error && (
        <div className="card">
          <p className="muted small">Chưa có nick nào thuộc công ty. Nhờ người chạy máy bật Thuộc công ty cho nick dùng việc công ty.</p>
        </div>
      )}
      {nicks.map((n) => {
        const dev = devices.find((d) => d.id === n.device_id);
        const on = online(dev) && n.state === "connected";
        const gs = grants.filter((g) => g.account_id === n.id);
        const mine = gs.find((g) => g.user_id === userId);
        // Nhóm toàn quyền: người chạy máy, chủ công ty, quản lý (không cần giao, không bỏ ô nào được).
        const full = members.filter((m) => m.user_id === dev?.user_id || m.role !== "sales");
        const free = members.filter((m) => !full.includes(m) && !gs.some((g) => g.user_id === m.user_id));
        const open = adding?.nick === n.id ? adding : null;
        return (
          <div key={n.id} className="card stack">
            <div className="nick-head">
              <div>
                <h2>{n.name || `Nick ${n.local_id}`}</h2>
                <p className="muted small">
                  Máy {dev?.name || "—"} của {dev ? name(dev.user_id) : "—"} ·{" "}
                  <span className={on ? "badge ok" : "badge off"}>{on ? "Đang chạy" : dev ? `Tắt / mất kết nối · ${timeAgo(dev.last_seen)}` : "Không rõ máy"}</span>
                </p>
              </div>
              <div className="row">
                {dev?.remote_url && online(dev) && (
                  <a className="button" href={dev.remote_url} target="_blank" rel="noreferrer">
                    Mở
                  </a>
                )}
                {manager && !open && (
                  <button type="button" className="primary" onClick={() => setAdding({ nick: n.id, tab: "nguoi", user: "", level: "cham", code: "" })}>
                    + Thêm mới
                  </button>
                )}
              </div>
            </div>

            {!manager && (
              <p className="small">
                Quyền của bạn:{" "}
                <b>{mine ? `${LEVEL_LABEL[mine.level]}${hasPerms ? ` · ${PERMS.filter((p) => effective(mine).includes(p.key)).map((p) => p.label).join(", ") || "không thêm ô nào"}` : ""}` : dev?.user_id === userId ? "Toàn quyền (máy của bạn)" : "Chưa được giao"}</b>
              </p>
            )}

            {open && (
              <div className="add-box">
                <div className="tabs" role="tablist">
                  <button type="button" role="tab" aria-selected={open.tab === "nguoi"} onClick={() => setAdding({ ...open, tab: "nguoi" })}>
                    Thêm người trong công ty
                  </button>
                  <button type="button" role="tab" aria-selected={open.tab === "ma"} onClick={() => setAdding({ ...open, tab: "ma" })}>
                    Tạo mã kết nối
                  </button>
                  <button type="button" className="link push" onClick={() => setAdding(null)}>
                    Đóng
                  </button>
                </div>
                {open.tab === "nguoi" ? (
                  <div className="grant-add">
                    <select value={open.user} onChange={(e) => setAdding({ ...open, user: e.target.value })} aria-label="Nhân viên">
                      <option value="">{free.length ? "Chọn nhân viên…" : "Mọi nhân viên đã có quyền trên nick này"}</option>
                      {free.map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.display_name || m.email}
                          {m.locked ? " (đang khoá)" : ""}
                        </option>
                      ))}
                    </select>
                    <select value={open.level} onChange={(e) => setAdding({ ...open, level: e.target.value as Level })} aria-label="Mức quyền">
                      {(Object.keys(LEVEL_LABEL) as Level[]).map((l) => (
                        <option key={l} value={l}>
                          {LEVEL_LABEL[l]}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="primary" disabled={!open.user} onClick={add}>
                      Giao nick
                    </button>
                    <span className="muted small">Ô tick lấy theo mặc định của mức; chỉnh từng ô sau khi giao.</span>
                  </div>
                ) : (
                  <div className="stack">
                    <p className="muted small">
                      Người chưa ở công ty: tạo mã, gửi cho họ (Zalo, email). Họ mở app Trợ lý CDN → <b>Cài đặt → Doanh nghiệp</b> → dán mã, nhập email, nhập mã
                      xác nhận gửi về email. Vào công ty xong, quay lại thẻ <b>Thêm người trong công ty</b> để giao nick này. Mã dùng được 14 ngày; ai có mã cũng
                      vào được công ty nên chỉ gửi đúng người.
                    </p>
                    {open.code ? (
                      <>
                        <div className="code">{open.code}</div>
                        <div className="row">
                          <button type="button" onClick={() => navigator.clipboard.writeText(open.code).then(() => setMsg("Đã chép mã kết nối."))}>
                            Chép mã
                          </button>
                        </div>
                      </>
                    ) : (
                      <div>
                        <button type="button" className="primary" onClick={() => void makeCode()}>
                          Tạo mã kết nối
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {manager && (
              <div className="table-wrap">
                <table className="perm-table">
                  <thead>
                    <tr>
                      <th>Người</th>
                      <th>Mức</th>
                      {hasPerms &&
                        PERMS.map((p) => (
                          <th key={p.key} className="perm-col" title={p.hint}>
                            {p.label}
                          </th>
                        ))}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="group-row">
                      <td colSpan={3 + cols}>Toàn quyền · không cần giao</td>
                    </tr>
                    {full.map((m) => (
                      <tr key={`f-${m.user_id}`} className="muted">
                        <td>{m.display_name || m.email}</td>
                        <td className="small">{m.user_id === dev?.user_id ? "Người chạy máy" : m.role === "owner" ? "Chủ công ty" : "Quản lý"}</td>
                        {hasPerms &&
                          PERMS.map((p) => (
                            <td key={p.key} className="perm-col">
                              <input type="checkbox" checked disabled aria-label={`${p.label} của ${m.display_name || m.email}`} />
                            </td>
                          ))}
                        <td />
                      </tr>
                    ))}
                    <tr className="group-row">
                      <td colSpan={3 + cols}>Được giao</td>
                    </tr>
                    {gs.length === 0 && (
                      <tr>
                        <td colSpan={3 + cols} className="muted small">
                          Chưa giao cho nhân viên nào. Bấm <b>+ Thêm mới</b>.
                        </td>
                      </tr>
                    )}
                    {gs.map((g) => {
                      const set = effective(g);
                      return (
                        <tr key={g.user_id}>
                          <td>
                            {name(g.user_id)} {person(g.user_id)?.locked && <span className="badge off">Đang khoá</span>}
                          </td>
                          <td>
                            <select value={g.level} onChange={(e) => void setLevel(g, e.target.value as Level)} aria-label={`Mức quyền của ${name(g.user_id)}`}>
                              {(Object.keys(LEVEL_LABEL) as Level[]).map((l) => (
                                <option key={l} value={l}>
                                  {LEVEL_LABEL[l]}
                                </option>
                              ))}
                            </select>
                          </td>
                          {hasPerms &&
                            PERMS.map((p) => (
                              <td key={p.key} className="perm-col">
                                <input
                                  type="checkbox"
                                  checked={set.includes(p.key)}
                                  disabled={p.key === "luu_crm" && g.level === "xem"}
                                  title={p.key === "luu_crm" && g.level === "xem" ? "Lưu CRM cần mức Chăm khách trở lên" : p.hint}
                                  onChange={(e) => void toggle(g, p.key, e.target.checked)}
                                  aria-label={`${p.label} của ${name(g.user_id)}`}
                                />
                              </td>
                            ))}
                          <td>
                            <button type="button" className="link danger" onClick={() => remove(g)}>
                              Gỡ
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
      <div className="card small">
        <b>Mức và ô quyền</b>
        <ul className="levels">
          {(Object.keys(LEVEL_LABEL) as Level[]).map((l) => (
            <li key={l}>
              <b>{LEVEL_LABEL[l]}</b>: {LEVEL_HINT[l]}. Ô mặc định: {DEFAULT_PERMS[l].map((k) => PERMS.find((p) => p.key === k)!.label).join(", ")}.
            </li>
          ))}
        </ul>
        {hasPerms && (
          <ul className="levels">
            {PERMS.map((p) => (
              <li key={p.key}>
                <b>{p.label}</b>: {p.hint}
              </li>
            ))}
          </ul>
        )}
        <p className="muted">
          Đổi mức thì ô tick về mặc định của mức đó. Đổi quyền có hiệu lực trên máy trong khoảng một phút. Muốn tạm chặn một người mà không gỡ quyền: Thành viên →
          Khoá.
        </p>
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <Shell>
      <Nicks />
    </Shell>
  );
}
