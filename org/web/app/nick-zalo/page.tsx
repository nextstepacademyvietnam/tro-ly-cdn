"use client";
import { useCallback, useEffect, useState } from "react";
import { Shell, useOrg } from "@/lib/shell";
import { connectCode, supabase, timeAgo } from "@/lib/supabase";
import { useToast } from "@/lib/toast";

type Level = "xem" | "cham" | "quan_tri";
const LEVELS: { key: Level; label: string; hint: string }[] = [
  { key: "xem", label: "Chỉ xem", hint: "Đọc hội thoại, không nhắn được" },
  { key: "cham", label: "Chăm khách", hint: "Trả lời khách, duyệt nháp, gắn nhãn" },
  { key: "quan_tri", label: "Quản trị nick", hint: "Thêm: kết nối Zalo, giới hạn gửi, báo cáo, tạm dừng trợ lý" },
];
const LEVEL_LABEL = Object.fromEntries(LEVELS.map((l) => [l.key, l.label])) as Record<Level, string>;

/** Ô quyền trên từng người, từng nick (giống ô tick phân quyền của Pancake). Khớp 0005_o_quyen_khoa.sql và app. */
type Perm = "so_dien_thoai" | "xuat_du_lieu" | "so_lieu" | "luu_crm" | "tinh_cach" | "lich_gui";
const PERMS: { key: Perm; label: string; hint: string }[] = [
  { key: "so_dien_thoai", label: "Xem SĐT khách", hint: "Tắt thì app che số điện thoại khách (091••••678) ở mọi chỗ" },
  { key: "luu_crm", label: "Lưu CRM", hint: "Lưu, cập nhật khách vào CRM (cần mức Chăm khách)" },
  { key: "so_lieu", label: "Xem số liệu", hint: "Insight (phân tích khách), thống kê nhóm" },
  { key: "xuat_du_lieu", label: "Xuất dữ liệu", hint: "Tải CSV nhóm, xuất báo cáo Insight" },
  { key: "tinh_cach", label: "Sửa tính cách", hint: "Tính cách trợ lý, kiến thức, câu hỏi thường gặp" },
  { key: "lich_gui", label: "Lịch gửi & nhóm", hint: "Lịch gửi tin, nhóm Zalo, chào thành viên mới" },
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
type Res = { data: unknown[] | null; error: { message: string } | null };

const online = (d?: Device) => Boolean(d && Date.now() - Date.parse(d.last_seen) < 15 * 60_000);
const effective = (g: Grant) => g.perms ?? DEFAULT_PERMS[g.level];
const sameSet = (a: Perm[], b: Perm[]) => a.length === b.length && a.every((x) => b.includes(x));
const key = (g: Pick<Grant, "account_id" | "user_id">) => `${g.account_id}:${g.user_id}`;

/**
 * Phân quyền theo nick Zalo, kiểu Pancake: mỗi nick một thẻ; người toàn quyền gom một dòng; mỗi người được giao một dòng
 * gồm mức và các nút bật / tắt việc được làm thêm (bấm là lưu). Luật thật nằm ở Supabase (RLS) và app trên máy.
 */
function Nicks() {
  const { member, userId } = useOrg();
  const manager = member.role === "owner" || member.role === "manager";
  const [nicks, setNicks] = useState<Nick[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  /** Supabase chưa chạy 0005: chưa có ô quyền, khoá. */
  const [hasPerms, setHasPerms] = useState(true);
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<{ nick: string; tab: "nguoi" | "ma"; user: string; level: Level; code: string } | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    const org = member.org_id;
    const sb = supabase();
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
    const [n, d] = await Promise.all([sb.from("zalo_accounts").select("id, device_id, local_id, name, state").eq("org_id", org).order("name"), sb.from("devices").select("*").eq("org_id", org)]);
    const err = n.error ?? d.error ?? g.error ?? m.error;
    if (err) setError(/relation .* does not exist|zalo_accounts/.test(err.message) ? "Chưa chạy file 0003_nick_quyen.sql trên Supabase (xem org/README.md)." : err.message);
    setNicks((n.data ?? []) as Nick[]);
    setDevices((d.data ?? []) as Device[]);
    setGrants(((g.data ?? []) as Grant[]).map((x) => ({ ...x, perms: x.perms ?? null })));
    setMembers((m.data ?? []) as Member[]);
    setLoaded(true);
  }, [member.org_id]);
  useEffect(() => {
    void load();
  }, [load]);

  const person = (id: string) => members.find((x) => x.user_id === id);
  const name = (id: string) => {
    const m = person(id);
    return m?.display_name || m?.email || "—";
  };

  /** Đổi một quyền: hiện ngay trên trang, lưu nền; lỗi thì trả lại như cũ và báo. */
  const patch = async (g: Grant, next: Partial<Grant>, ok: string) => {
    const k = key(g);
    setGrants((all) => all.map((x) => (key(x) === k ? { ...x, ...next } : x)));
    setSaving((s) => new Set(s).add(k));
    const { error } = await supabase().from("account_grants").update(next).eq("account_id", g.account_id).eq("user_id", g.user_id);
    setSaving((s) => {
      const c = new Set(s);
      c.delete(k);
      return c;
    });
    if (error) {
      toast.show(`Chưa lưu được: ${error.message}`, true);
      await load();
    } else toast.show(ok);
  };
  const setLevel = (g: Grant, level: Level) => {
    if (g.perms && !sameSet(g.perms, DEFAULT_PERMS[level]) && !confirm(`Đổi sang ${LEVEL_LABEL[level]} sẽ đặt lại các việc được làm thêm về mặc định của mức này. Tiếp tục?`)) return;
    void patch(g, hasPerms ? { level, perms: null } : { level }, `${name(g.user_id)}: ${LEVEL_LABEL[level]}`);
  };
  const toggle = (g: Grant, p: Perm) => {
    const cur = effective(g);
    const on = !cur.includes(p);
    const next = PERMS.map((x) => x.key).filter((k) => (k === p ? on : cur.includes(k)));
    // Trùng mặc định của mức thì lưu null (đổi mức sau này không phải hỏi).
    void patch(g, { perms: sameSet(next, DEFAULT_PERMS[g.level]) ? null : next }, `${on ? "Đã bật" : "Đã tắt"} “${PERMS.find((x) => x.key === p)!.label}” cho ${name(g.user_id)}`);
  };
  const reset = (g: Grant) => void patch(g, { perms: null }, `${name(g.user_id)}: về mặc định của ${LEVEL_LABEL[g.level]}`);
  const remove = async (g: Grant) => {
    if (!confirm(`Gỡ ${name(g.user_id)} khỏi nick này? Họ sẽ không thấy nick này nữa (trong khoảng một phút).`)) return;
    const { error } = await supabase().from("account_grants").delete().eq("account_id", g.account_id).eq("user_id", g.user_id);
    if (error) toast.show(error.message, true);
    else toast.show(`Đã gỡ ${name(g.user_id)}`);
    await load();
  };
  const add = async () => {
    if (!adding?.user) return;
    const { error } = await supabase().from("account_grants").insert({ account_id: adding.nick, org_id: member.org_id, user_id: adding.user, level: adding.level });
    if (error) return toast.show(error.message, true);
    toast.show(`Đã giao nick cho ${name(adding.user)}`);
    setAdding(null);
    await load();
  };
  const makeCode = async () => {
    if (!adding) return;
    const { data, error } = await supabase().rpc("create_invite", { p_org: member.org_id, p_role: "sales" });
    if (error) return toast.show(error.message, true);
    setAdding({ ...adding, code: connectCode(String(data), member.orgs?.name ?? "") });
  };
  const openAdd = (nick: string, free: Member[]) => setAdding({ nick, tab: free.length ? "nguoi" : "ma", user: free.length === 1 ? free[0]!.user_id : "", level: "cham", code: "" });

  return (
    <div className="stack">
      <div className="head">
        <h1>Nick Zalo</h1>
      </div>
      <p className="muted small lead">
        Giao nick cho nhân viên và chọn họ được làm gì. Nhân viên đăng nhập app trên máy chạy nick bằng <b>email công ty</b> và chỉ thấy nick được giao.
        Đổi quyền có hiệu lực trên máy trong khoảng một phút.
      </p>
      {manager && <Guide hasPerms={hasPerms} />}
      {!hasPerms && manager && <div className="notice">Chưa chạy file 0005_o_quyen_khoa.sql trên Supabase nên chưa chỉnh được việc được làm thêm và chưa khoá được thành viên.</div>}
      {error && <div className="notice bad">{error}</div>}
      {loaded && nicks.length === 0 && !error && (
        <div className="card empty">
          <strong>Chưa có nick nào thuộc công ty</strong>
          <p className="muted small">
            Người chạy máy mở app Trợ lý CDN → <b>Cài đặt → Doanh nghiệp</b> → bật <b>Thuộc công ty</b> cho nick dùng việc công ty. Nick sẽ hiện ở đây sau
            vài phút.
          </p>
        </div>
      )}
      {nicks.map((n) => {
        const dev = devices.find((d) => d.id === n.device_id);
        const on = online(dev) && n.state === "connected";
        const gs = grants.filter((g) => g.account_id === n.id);
        const mine = gs.find((g) => g.user_id === userId);
        // Toàn quyền: người chạy máy, chủ công ty, quản lý (không cần giao).
        const full = members.filter((m) => m.user_id === dev?.user_id || m.role !== "sales");
        const free = members.filter((m) => !full.includes(m) && !gs.some((g) => g.user_id === m.user_id));
        const open = adding?.nick === n.id ? adding : null;
        return (
          <section key={n.id} className="card nick" aria-labelledby={`nick-${n.id}`}>
            <div className="nick-head">
              <div className="nick-title">
                <h2 id={`nick-${n.id}`}>{n.name || `Nick ${n.local_id}`}</h2>
                <p className="muted small">
                  <span className={on ? "badge ok" : "badge off"}>{on ? "Đang chạy" : dev ? `Máy tắt · ${timeAgo(dev.last_seen)}` : "Không rõ máy"}</span> Máy{" "}
                  {dev?.name || "—"} của {dev ? name(dev.user_id) : "—"}
                </p>
              </div>
              <div className="row">
                {dev?.remote_url && online(dev) && (
                  <a className="button" href={dev.remote_url} target="_blank" rel="noreferrer" title="Mở app trên máy này từ xa">
                    Mở app
                  </a>
                )}
                {manager && !open && (
                  <button type="button" className="primary" onClick={() => openAdd(n.id, free)}>
                    + Thêm người
                  </button>
                )}
              </div>
            </div>

            {!manager && (
              <p className="small">
                Quyền của bạn:{" "}
                <b>
                  {mine
                    ? `${LEVEL_LABEL[mine.level]}${hasPerms ? ` · ${PERMS.filter((p) => effective(mine).includes(p.key)).map((p) => p.label).join(", ") || "không thêm việc nào"}` : ""}`
                    : dev?.user_id === userId
                      ? "Toàn quyền (máy của bạn)"
                      : "Chưa được giao"}
                </b>
              </p>
            )}

            {open && (
              <div className="add-box">
                <div className="tabs" role="tablist" aria-label="Cách thêm người">
                  <button type="button" role="tab" aria-selected={open.tab === "nguoi"} onClick={() => setAdding({ ...open, tab: "nguoi" })}>
                    Người trong công ty
                  </button>
                  <button type="button" role="tab" aria-selected={open.tab === "ma"} onClick={() => setAdding({ ...open, tab: "ma" })}>
                    Mời người mới
                  </button>
                  <button type="button" className="link push" onClick={() => setAdding(null)}>
                    Đóng
                  </button>
                </div>
                {open.tab === "nguoi" ? (
                  free.length === 0 ? (
                    <p className="muted small">
                      Mọi nhân viên trong công ty đã được giao nick này. Người chưa ở công ty: chuyển sang thẻ <b>Mời người mới</b>.
                    </p>
                  ) : (
                    <div className="stack-sm">
                      <div className="add-grid">
                        <label className="field">
                          <span>Nhân viên</span>
                          <select value={open.user} onChange={(e) => setAdding({ ...open, user: e.target.value })}>
                            <option value="">Chọn nhân viên…</option>
                            {free.map((m) => (
                              <option key={m.user_id} value={m.user_id}>
                                {m.display_name || m.email}
                                {m.locked ? " (đang khoá)" : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="field">
                          <span>Mức</span>
                          <div className="seg" role="radiogroup" aria-label="Mức">
                            {LEVELS.map((l) => (
                              <button key={l.key} type="button" role="radio" aria-checked={open.level === l.key} title={l.hint} onClick={() => setAdding({ ...open, level: l.key })}>
                                {l.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                      <p className="muted small">
                        {LEVELS.find((l) => l.key === open.level)!.hint}.{" "}
                        {hasPerms && <>Được làm thêm: {DEFAULT_PERMS[open.level].map((k) => PERMS.find((p) => p.key === k)!.label).join(", ")} (chỉnh sau khi giao).</>}
                      </p>
                      <div>
                        <button type="button" className="primary" disabled={!open.user} onClick={() => void add()}>
                          Giao nick
                        </button>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="stack-sm">
                    <ol className="steps small">
                      <li>Tạo mã kết nối, gửi cho người cần mời (Zalo, email). Ai có mã cũng vào được công ty trong 14 ngày, nên chỉ gửi đúng người.</li>
                      <li>
                        Họ mở app Trợ lý CDN → <b>Cài đặt → Doanh nghiệp</b> → dán mã, nhập email, nhập mã xác nhận gửi về email.
                      </li>
                      <li>
                        Quay lại đây, bấm <b>+ Thêm người</b> → <b>Người trong công ty</b> để giao nick này.
                      </li>
                    </ol>
                    {open.code ? (
                      <>
                        <div className="code">{open.code}</div>
                        <div>
                          <button type="button" className="primary" onClick={() => navigator.clipboard.writeText(open.code).then(() => toast.show("Đã chép mã kết nối"))}>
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
              <>
                {full.length > 0 && (
                  <p className="small full-line">
                    <span className="muted">Toàn quyền, không cần giao:</span>{" "}
                    {full
                      .map((m) => `${m.display_name || m.email} (${m.user_id === dev?.user_id ? "chạy máy" : m.role === "owner" ? "chủ công ty" : "quản lý"})`)
                      .join(" · ")}
                  </p>
                )}
                {gs.length === 0 ? (
                  <p className="muted small">Chưa giao cho nhân viên nào.</p>
                ) : (
                  <ul className="grants">
                    {gs.map((g) => {
                      const set = effective(g);
                      const k = key(g);
                      const busy = saving.has(k);
                      const custom = Boolean(g.perms) && !sameSet(g.perms!, DEFAULT_PERMS[g.level]);
                      const who = person(g.user_id);
                      return (
                        <li key={g.user_id} className={who?.locked ? "grant locked" : "grant"} aria-busy={busy}>
                          <div className="grant-top">
                            <div className="grant-who">
                              <span className="avatar" aria-hidden>
                                {name(g.user_id).trim().charAt(0).toUpperCase()}
                              </span>
                              <div>
                                <b>{name(g.user_id)}</b>
                                {who?.locked && <span className="badge off">Đang khoá</span>}
                                {who?.email && who.display_name && <div className="muted small">{who.email}</div>}
                              </div>
                            </div>
                            <div className="grant-actions">
                              <select value={g.level} disabled={busy} onChange={(e) => setLevel(g, e.target.value as Level)} aria-label={`Mức của ${name(g.user_id)}`}>
                                {LEVELS.map((l) => (
                                  <option key={l.key} value={l.key}>
                                    {l.label}
                                  </option>
                                ))}
                              </select>
                              <button type="button" className="icon-btn danger" onClick={() => void remove(g)} title="Gỡ khỏi nick" aria-label={`Gỡ ${name(g.user_id)} khỏi nick`}>
                                ×
                              </button>
                            </div>
                          </div>
                          {hasPerms && (
                            <div className="chips" role="group" aria-label={`Việc ${name(g.user_id)} được làm thêm`}>
                              <span className="chips-label">Được làm thêm:</span>
                              {PERMS.map((p) => {
                                const needCham = p.key === "luu_crm" && g.level === "xem";
                                const onP = set.includes(p.key) && !needCham;
                                return (
                                  <button
                                    key={p.key}
                                    type="button"
                                    className="chip"
                                    aria-pressed={onP}
                                    disabled={busy || needCham}
                                    title={needCham ? "Cần mức Chăm khách trở lên" : p.hint}
                                    onClick={() => toggle(g, p.key)}
                                  >
                                    <span aria-hidden>{onP ? "✓" : "+"}</span> {p.label}
                                  </button>
                                );
                              })}
                              {custom && (
                                <button type="button" className="link small" disabled={busy} onClick={() => reset(g)} title={`Về các việc mặc định của mức ${LEVEL_LABEL[g.level]}`}>
                                  Về mặc định
                                </button>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </section>
        );
      })}
      {toast.view}
    </div>
  );
}

/** Giải thích mức và việc được làm thêm, thu gọn sẵn (mở khi cần). */
function Guide({ hasPerms }: { hasPerms: boolean }) {
  return (
    <details className="card guide">
      <summary>Mức và việc được làm thêm nghĩa là gì?</summary>
      <div className="guide-body small">
        <div>
          <b>Mức</b> quyết định nhân viên làm được gì trong hộp thư:
          <ul>
            {LEVELS.map((l) => (
              <li key={l.key}>
                <b>{l.label}</b>: {l.hint}.
              </li>
            ))}
          </ul>
        </div>
        {hasPerms && (
          <div>
            <b>Việc được làm thêm</b> bật / tắt riêng cho từng người (nút có dấu ✓ là đang cho phép). Mỗi mức có sẵn một bộ mặc định:
            <ul>
              {PERMS.map((p) => (
                <li key={p.key}>
                  <b>{p.label}</b>: {p.hint}. Mặc định cho:{" "}
                  {LEVELS.filter((l) => DEFAULT_PERMS[l.key].includes(p.key))
                    .map((l) => l.label)
                    .join(", ")}
                  .
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="muted">
          Người chạy máy, chủ công ty và quản lý luôn toàn quyền. Muốn tạm chặn một người mà không gỡ quyền: trang <b>Thành viên</b> → <b>Khoá</b>.
        </p>
      </div>
    </details>
  );
}

export default function Page() {
  return (
    <Shell>
      <Nicks />
    </Shell>
  );
}
