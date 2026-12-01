"use client";
import { useCallback, useEffect, useState } from "react";
import { Shell, useOrg } from "@/lib/shell";
import { supabase, timeAgo } from "@/lib/supabase";

type Level = "xem" | "cham" | "quan_tri";
const LEVEL_LABEL: Record<Level, string> = { xem: "Chỉ xem", cham: "Chăm khách", quan_tri: "Quản trị nick" };
const LEVEL_HINT: Record<Level, string> = {
  xem: "Đọc hội thoại, số liệu",
  cham: "Trả lời khách, duyệt nháp, gắn nhãn, lưu CRM",
  quan_tri: "Thêm: tính cách, lịch gửi, nhóm, kết nối Zalo",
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
}
interface Member {
  user_id: string;
  display_name: string;
  email: string;
  role: "owner" | "manager" | "sales";
}

const online = (d?: Device) => Boolean(d && Date.now() - Date.parse(d.last_seen) < 15 * 60_000);

/**
 * Nick Zalo thuộc công ty (chủ máy bật "Thuộc công ty" trong app) và ai được dùng nick nào, ở mức nào.
 * Chủ / quản lý giao quyền; nhân viên thấy danh sách và quyền của chính mình. Luật thật nằm ở Supabase (RLS).
 */
function Nicks() {
  const { member, userId } = useOrg();
  const manager = member.role === "owner" || member.role === "manager";
  const [nicks, setNicks] = useState<Nick[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState<{ nick: string; user: string; level: Level } | null>(null);

  const load = useCallback(async () => {
    const org = member.org_id;
    const [n, d, g, m] = await Promise.all([
      supabase().from("zalo_accounts").select("*").eq("org_id", org).order("name"),
      supabase().from("devices").select("*").eq("org_id", org),
      supabase().from("account_grants").select("account_id, user_id, level").eq("org_id", org),
      supabase().from("members").select("user_id, display_name, email, role").eq("org_id", org),
    ]);
    const err = n.error ?? d.error ?? g.error ?? m.error;
    if (err) setError(/relation .* does not exist|zalo_accounts/.test(err.message) ? "Chưa chạy file 0003_nick_quyen.sql trên Supabase (xem org/README.md)." : err.message);
    setNicks((n.data ?? []) as Nick[]);
    setDevices((d.data ?? []) as Device[]);
    setGrants((g.data ?? []) as Grant[]);
    setMembers((m.data ?? []) as Member[]);
  }, [member.org_id]);
  useEffect(() => {
    void load();
  }, [load]);

  const name = (id: string) => {
    const m = members.find((x) => x.user_id === id);
    return m?.display_name || m?.email || "—";
  };
  const run = async (fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setError("");
    const { error } = await fn();
    if (error) setError(error.message);
    await load();
  };
  const setLevel = (g: Grant, level: Level) =>
    run(() => supabase().from("account_grants").update({ level }).eq("account_id", g.account_id).eq("user_id", g.user_id));
  const remove = (g: Grant) => {
    if (!confirm(`Gỡ quyền của ${name(g.user_id)} trên nick này?`)) return;
    void run(() => supabase().from("account_grants").delete().eq("account_id", g.account_id).eq("user_id", g.user_id));
  };
  const add = () => {
    if (!adding?.user) return;
    void run(() =>
      supabase().from("account_grants").insert({ account_id: adding.nick, org_id: member.org_id, user_id: adding.user, level: adding.level }),
    ).then(() => setAdding(null));
  };

  return (
    <div className="stack">
      <div className="head">
        <h1>Nick Zalo</h1>
      </div>
      <p className="muted small">
        Nick hiện ở đây khi chủ máy bật <b>Thuộc công ty</b> trong app Trợ lý CDN (Cài đặt → Doanh nghiệp). Người chạy máy, chủ công ty và quản lý
        luôn quản trị được nick. Người khác chỉ dùng được nick được giao, đăng nhập app trên máy đó bằng email công ty.
      </p>
      {error && <div className="notice bad">{error}</div>}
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
        const free = members.filter((m) => m.user_id !== dev?.user_id && m.role === "sales" && !gs.some((g) => g.user_id === m.user_id));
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
              {dev?.remote_url && online(dev) && (
                <a className="button primary" href={dev.remote_url} target="_blank" rel="noreferrer">
                  Mở
                </a>
              )}
            </div>
            {!manager && <p className="small">Quyền của bạn: <b>{mine ? LEVEL_LABEL[mine.level] : dev?.user_id === userId ? "Quản trị nick (máy của bạn)" : "Chưa được giao"}</b></p>}
            {manager && (
              <>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Người được giao</th>
                        <th>Mức</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {gs.length === 0 && (
                        <tr>
                          <td colSpan={3} className="muted small">
                            Chưa giao cho nhân viên nào.
                          </td>
                        </tr>
                      )}
                      {gs.map((g) => (
                        <tr key={g.user_id}>
                          <td>{name(g.user_id)}</td>
                          <td>
                            <select value={g.level} onChange={(e) => void setLevel(g, e.target.value as Level)} aria-label={`Mức quyền của ${name(g.user_id)}`}>
                              {(Object.keys(LEVEL_LABEL) as Level[]).map((l) => (
                                <option key={l} value={l}>
                                  {LEVEL_LABEL[l]}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <button type="button" className="link danger" onClick={() => remove(g)}>
                              Gỡ
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {adding?.nick === n.id ? (
                  <div className="grant-add">
                    <select value={adding.user} onChange={(e) => setAdding({ ...adding, user: e.target.value })} aria-label="Nhân viên">
                      <option value="">Chọn nhân viên…</option>
                      {free.map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.display_name || m.email}
                        </option>
                      ))}
                    </select>
                    <select value={adding.level} onChange={(e) => setAdding({ ...adding, level: e.target.value as Level })} aria-label="Mức quyền">
                      {(Object.keys(LEVEL_LABEL) as Level[]).map((l) => (
                        <option key={l} value={l}>
                          {LEVEL_LABEL[l]} · {LEVEL_HINT[l]}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="primary" disabled={!adding.user} onClick={add}>
                      Giao
                    </button>
                    <button type="button" className="link" onClick={() => setAdding(null)}>
                      Huỷ
                    </button>
                  </div>
                ) : (
                  <div>
                    <button type="button" disabled={!free.length} onClick={() => setAdding({ nick: n.id, user: "", level: "cham" })}>
                      + Giao cho nhân viên
                    </button>
                    {!free.length && <span className="muted small"> Mọi nhân viên đã có quyền trên nick này.</span>}
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
      <div className="card small">
        <b>Các mức quyền</b>
        <ul className="levels">
          {(Object.keys(LEVEL_LABEL) as Level[]).map((l) => (
            <li key={l}>
              <b>{LEVEL_LABEL[l]}</b>: {LEVEL_HINT[l]}
            </li>
          ))}
        </ul>
        <p className="muted">Quản lý và chủ công ty luôn có toàn quyền nên không cần giao. Đổi quyền có hiệu lực trong khoảng một phút.</p>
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
