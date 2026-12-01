"use client";
import { useCallback, useEffect, useState } from "react";
import { Shell, useOrg } from "@/lib/shell";
import { ROLE_LABEL, type Role, connectCode, supabase, timeLeft } from "@/lib/supabase";
import { useToast } from "@/lib/toast";

interface Member {
  user_id: string;
  role: Role;
  display_name: string;
  email: string;
  joined_at: string;
  locked?: boolean;
}
interface Invite {
  code: string;
  role: Role;
  expires_at: string;
  max_uses: number;
  uses: number;
  revoked: boolean;
}

/** Thành viên: danh sách, đổi vai, gỡ người nghỉ; tạo mã kết nối cho nhân viên nhập vào app trên máy. */
function Members() {
  const { member, userId, reload } = useOrg();
  const org = member.org_id;
  const isManager = member.role === "owner" || member.role === "manager";
  const [list, setList] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  /** Nick Zalo được giao của từng người (tên nick · mức). */
  const [nicksOf, setNicksOf] = useState<Record<string, string[]>>({});
  const [newRole, setNewRole] = useState<Role>("sales");
  const [shown, setShown] = useState<{ code: string; text: string } | null>(null);
  const toast = useToast();
  const setMsg = (t: string) => t && toast.show(t);
  const setError = (t: string) => t && toast.show(t, true);

  const load = useCallback(async () => {
    // Supabase chưa chạy 0005 thì chưa có cột locked: đọc lại không có cột đó.
    let r: { data: unknown[] | null; error: { message: string } | null } = await supabase().from("members").select("user_id, role, display_name, email, joined_at, locked").eq("org_id", org).order("joined_at");
    if (r.error && /locked/.test(r.error.message)) r = await supabase().from("members").select("user_id, role, display_name, email, joined_at").eq("org_id", org).order("joined_at");
    setList((r.data ?? []) as Member[]);
    const LV: Record<string, string> = { xem: "Chỉ xem", cham: "Chăm khách", quan_tri: "Quản trị" };
    const { data: gs } = await supabase().from("account_grants").select("user_id, level, zalo_accounts(name)").eq("org_id", org);
    const map: Record<string, string[]> = {};
    for (const g of (gs ?? []) as unknown as { user_id: string; level: string; zalo_accounts: { name: string } | null }[]) {
      (map[g.user_id] ??= []).push(`${g.zalo_accounts?.name ?? "nick"} · ${LV[g.level] ?? g.level}`);
    }
    setNicksOf(map);
    if (isManager) {
      const { data: inv } = await supabase().from("invites").select("*").eq("org_id", org).order("created_at", { ascending: false });
      setInvites((inv ?? []) as Invite[]);
    }
  }, [org, isManager]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (p: PromiseLike<{ error: { message: string } | null }>, ok?: string) => {
    setError("");
    setMsg("");
    const { error } = await p;
    if (error) setError(error.message);
    else if (ok) setMsg(ok);
    await load();
  };
  const create = async () => {
    setError("");
    const { data, error } = await supabase().rpc("create_invite", { p_org: org, p_role: newRole });
    if (error) return setError(error.message);
    const code = String(data);
    setShown({ code, text: connectCode(code, member.orgs?.name ?? "") });
    await load();
  };
  const canEdit = (m: Member) => m.user_id !== userId && m.role !== "owner" && (member.role === "owner" || (member.role === "manager" && m.role === "sales"));
  const active = invites.filter((i) => !i.revoked && Date.parse(i.expires_at) > Date.now() && i.uses < i.max_uses);

  return (
    <div className="stack">
      <div className="head">
        <h1>Thành viên</h1>
      </div>
      {!isManager && (
        <div className="notice">
          Bạn là <b>{ROLE_LABEL[member.role]}</b>: xem được danh sách, không đổi được vai hay mời người. Cần mời đồng nghiệp thì nhờ quản lý tạo mã kết nối.
        </div>
      )}
      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tên</th>
                <th>Email</th>
                <th>Vai trò</th>
                <th>Nick được giao</th>
                <th>Vào từ</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((m) => (
                <tr key={m.user_id}>
                  <td>
                    {m.display_name || "—"} {m.locked && <span className="badge off">Đang khoá</span>}
                  </td>
                  <td>{m.email}</td>
                  <td>
                    {canEdit(m) && member.role === "owner" ? (
                      <select
                        value={m.role}
                        onChange={(e) => act(supabase().from("members").update({ role: e.target.value }).eq("org_id", org).eq("user_id", m.user_id), "Đã đổi vai trò.")}
                      >
                        <option value="manager">{ROLE_LABEL.manager}</option>
                        <option value="sales">{ROLE_LABEL.sales}</option>
                      </select>
                    ) : (
                      ROLE_LABEL[m.role]
                    )}
                  </td>
                  <td className="small">
                    {m.role !== "sales" ? <span className="muted">Mọi nick công ty</span> : nicksOf[m.user_id]?.join(", ") || <span className="muted">—</span>}
                  </td>
                  <td className="muted">{new Date(m.joined_at).toLocaleDateString("vi-VN")}</td>
                  <td>
                    {member.role === "owner" && m.user_id !== userId && (
                      <button
                        type="button"
                        className="link"
                        onClick={() =>
                          confirm(`Chuyển quyền chủ công ty cho ${m.display_name || m.email}? Bạn sẽ thành Quản lý và không tự lấy lại được.`) &&
                          act(supabase().rpc("transfer_owner", { p_org: org, p_user: m.user_id }), "Đã chuyển quyền chủ công ty.").then(reload)
                        }
                      >
                        Chuyển quyền chủ
                      </button>
                    )}{" "}
                    {canEdit(m) && m.locked !== undefined && (
                      <button
                        type="button"
                        className="link"
                        onClick={() =>
                          (m.locked || confirm(`Tạm khoá ${m.display_name || m.email}? Họ không đăng nhập được app và trang này cho tới khi mở khoá; nick được giao vẫn giữ nguyên.`)) &&
                          act(
                            supabase().from("members").update({ locked: !m.locked }).eq("org_id", org).eq("user_id", m.user_id),
                            m.locked ? "Đã mở khoá. App trên máy nhận trong khoảng một phút." : "Đã khoá. App trên máy chặn trong khoảng một phút.",
                          )
                        }
                      >
                        {m.locked ? "Mở khoá" : "Khoá"}
                      </button>
                    )}{" "}
                    {canEdit(m) && (
                      <button
                        type="button"
                        className="link danger"
                        onClick={() =>
                          confirm(`Gỡ ${m.display_name || m.email} khỏi công ty? Máy của họ sẽ không đồng bộ nữa.`) &&
                          act(supabase().from("members").delete().eq("org_id", org).eq("user_id", m.user_id), "Đã gỡ.")
                        }
                      >
                        Gỡ
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {isManager && (
        <div className="card">
          <h2>Mời nhân viên</h2>
          <p className="muted small">
            Tạo mã kết nối, gửi cho nhân viên (Zalo, email). Họ mở app Trợ lý CDN trên máy mình → <b>Cài đặt → Doanh nghiệp</b> → dán mã, nhập email, nhập
            mã xác nhận gửi về email. Một mã dùng được cho nhiều người trong 14 ngày.
          </p>
          <div className="row">
            <select value={newRole} onChange={(e) => setNewRole(e.target.value as Role)}>
              <option value="sales">{ROLE_LABEL.sales}</option>
              {member.role === "owner" && <option value="manager">{ROLE_LABEL.manager}</option>}
            </select>
            <button type="button" className="primary" onClick={create}>
              Tạo mã kết nối
            </button>
          </div>
          {shown && (
            <div className="stack">
              <div className="code">{shown.text}</div>
              <div className="row">
                <button type="button" onClick={() => navigator.clipboard.writeText(shown.text).then(() => setMsg("Đã chép mã kết nối."))}>
                  Chép mã
                </button>
                <span className="muted small">Mã mời {shown.code}</span>
              </div>
            </div>
          )}
          {active.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Mã mời</th>
                    <th>Vai trò</th>
                    <th>Đã dùng</th>
                    <th>Hết hạn</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {active.map((i) => (
                    <tr key={i.code}>
                      <td>{i.code}</td>
                      <td>{ROLE_LABEL[i.role]}</td>
                      <td>
                        {i.uses}/{i.max_uses}
                      </td>
                      <td className="muted">{timeLeft(i.expires_at)}</td>
                      <td>
                        <button type="button" className="link" onClick={() => setShown({ code: i.code, text: connectCode(i.code, member.orgs?.name ?? "") })}>
                          Xem mã
                        </button>{" "}
                        <button type="button" className="link danger" onClick={() => act(supabase().from("invites").update({ revoked: true }).eq("code", i.code), "Đã thu hồi mã.")}>
                          Thu hồi
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <Permissions />
      {toast.view}
    </div>
  );
}

const PERMS: [string, boolean, boolean, boolean][] = [
  ["Xem thành viên và máy đang chạy app", true, true, true],
  ["Nối app trên máy mình vào công ty", true, true, true],
  ["Mời nhân viên kinh doanh (tạo mã kết nối)", true, true, false],
  ["Gỡ, khoá / mở khoá nhân viên kinh doanh, thu hồi mã mời", true, true, false],
  ["Giao nick Zalo, chỉnh mức và ô quyền (trang Nick Zalo)", true, true, false],
  ["Mời quản lý, đổi vai Quản lý ↔ Nhân viên, gỡ hoặc khoá quản lý", true, false, false],
  ["Chuyển quyền chủ công ty", true, false, false],
];

/** Bảng vai trò: ai làm được gì, để chủ công ty chọn vai khi mời. */
function Permissions() {
  return (
    <div className="card">
      <h2>Vai trò và quyền</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Việc</th>
              <th>{ROLE_LABEL.owner}</th>
              <th>{ROLE_LABEL.manager}</th>
              <th>{ROLE_LABEL.sales}</th>
            </tr>
          </thead>
          <tbody>
            {PERMS.map(([label, ...can]) => (
              <tr key={label}>
                <td>{label}</td>
                {can.map((c, i) => (
                  <td key={i} className={c ? "yes" : "muted"}>
                    {c ? "✓" : "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Công ty chỉ có một chủ. Tin nhắn của khách không lên trang này: nó chỉ nằm trên máy của người đang chat với khách.
      </p>
    </div>
  );
}

export default function Page() {
  return (
    <Shell>
      <Members />
    </Shell>
  );
}
