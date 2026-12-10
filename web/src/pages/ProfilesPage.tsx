import { ChevronDown, CircleAlert, CircleDot, Copy, Ellipsis, Eye, FileText, Plus, RotateCw, Sparkles, Tag, Trash2 } from "lucide-react";
import { Popover } from "../ui";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { type Account, type CareSettings, type Profile, api, ApiError, readAsBase64 } from "../api";
import {
  EMPTY_IDENTITY,
  type Faq,
  IDENTITY_FIELDS,
  type Identity,
  type TimelyNote,
  daysAgo,
  fmtDate,
  fmtDay,
  identityLength,
} from "../layers";
import { ask } from "../dialog";

const ACCEPT = ".txt,.md,.docx,.pdf";
type Settings = Pick<Profile, "name" | "tag" | "sendMode" | "applies" | "priority">;
type Draft = Settings & { identity: Identity };
const EMPTY: Draft = { name: "", tag: "", sendMode: "draft", applies: "both", priority: 100, identity: EMPTY_IDENTITY };
const toDraft = (p: Profile): Draft => ({
  name: p.name,
  tag: p.tag,
  sendMode: p.sendMode,
  applies: p.applies,
  priority: p.priority,
  identity: { ...EMPTY_IDENTITY, ...p.identity },
});
const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);
const todayVN = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

type PTab = "settings" | "identity" | "knowledge" | "timely" | "care" | "safety";

/** Trang Tính cách: chọn một tính cách, các tầng chia thẻ, chat thử luôn ở bên phải. Mỗi tính cách gắn một nhãn Zalo thật. */
export function ProfilesPage({
  accounts,
  accountId,
  onNeedEngine,
  initialSelected,
  onAskAgent,
}: {
  accounts: Account[];
  accountId: number;
  onNeedEngine: () => void;
  /** Mở sẵn tính cách này (từ cột "Bot trả lời khách" ở trang Trợ lý). */
  initialSelected?: number | null;
  /** Có = người xem dùng được Trợ lý: thay khung "Tối ưu với AI" bằng nút nhờ trợ lý sửa. */
  onAskAgent?: (text: string) => void;
}) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [offTag, setOffTag] = useState("Không bot");
  const [labels, setLabels] = useState<string[]>([]);
  const [labelsConnected, setLabelsConnected] = useState(true);
  const [labelCounts, setLabelCounts] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<number | "new" | null>(initialSelected ?? null);
  const [copying, setCopying] = useState(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const r = await api<{ profiles: Profile[]; offTag: string }>("/api/profiles");
      setProfiles(r.profiles);
      setOffTag(r.offTag);
      setSelected((cur) => (cur === "new" || r.profiles.some((p) => p.id === cur) ? cur : (r.profiles[0]?.id ?? null)));
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
    api<{ labels: string[]; connected: boolean; details: { name: string; count: number }[] }>("/api/zalo/labels")
      .then((r) => {
        setLabels(r.labels);
        setLabelsConnected(r.connected);
        setLabelCounts(Object.fromEntries(r.details.map((d) => [d.name.toLocaleLowerCase("vi"), d.count])));
      })
      .catch(() => setLabelsConnected(false));
  }, [load]);

  if (loadError && !profiles)
    return (
      <div className="notice bad err-row" role="alert">
        <CircleAlert size={16} aria-hidden="true" />
        <span className="grow">Không tải được tính cách. App trên máy có thể đang khởi động lại.</span>
        <button type="button" className="small-btn" onClick={() => void load()}>
          <RotateCw size={14} aria-hidden="true" /> Thử lại
        </button>
      </div>
    );
  if (!profiles)
    return (
      <div className="pf-layout" aria-busy="true">
        <div className="page-stack">
          <div className="card sk-card"><span className="sk t" /><span className="sk s" /></div>
          <div className="card sk-card"><span className="sk t" /><span className="sk" /><span className="sk" /><span className="sk s" /></div>
        </div>
        <div className="card sk-card"><span className="sk t" /><span className="sk" /><span className="sk s" /></div>
      </div>
    );
  if (!profiles.length && selected !== "new")
    return (
      <div className="card empty-block">
        <span className="ico-tile lg">
          <Sparkles aria-hidden="true" />
        </span>
        <h3>Chưa có tính cách nào</h3>
        <p className="muted">Mỗi tính cách gắn với một nhãn Zalo thật. Gắn nhãn đó cho khách nào, trên điện thoại hay ở Hộp thư, trợ lý trả lời họ bằng tính cách ấy.</p>
        <div className="row">
          <button type="button" className="primary" onClick={() => setSelected("new")}>
            <Plus aria-hidden="true" /> Tạo tính cách đầu tiên
          </button>
        </div>
      </div>
    );

  const current = typeof selected === "number" ? profiles.find((p) => p.id === selected) : undefined;
  const picker = (
    <Popover
      wrapClassName="pop-wrap pf-picker-wrap"
      trigger={({ toggle }) => (
        <button type="button" className="ghost pf-picker" onClick={toggle} aria-haspopup="menu">
          <Sparkles aria-hidden="true" />
          <span>{current ? current.name : "Tính cách mới"}</span>
          <ChevronDown aria-hidden="true" />
        </button>
      )}
    >
      {(close) => (
        <>
          {profiles.map((p) => (
            <button key={p.id} type="button" role="menuitem" className="menu-item pf-pick-item" aria-current={p.id === selected || undefined} onClick={() => (close(), setSelected(p.id))}>
              <span>
                <b>{p.name}</b>
                <span className="small muted">
                  {p.tag || "Chưa gắn nhãn"} · {p.sendMode === "auto" ? "Tự gửi" : "Soạn nháp"}
                </span>
              </span>
            </button>
          ))}
        </>
      )}
    </Popover>
  );
  const editorProps = {
    labels,
    labelCounts,
    labelsConnected,
    offTag,
    onNeedEngine,
    onAskAgent,
    picker,
    onAdd: () => setSelected("new"),
    onCopy: accounts.length > 1 && profiles.length > 0 ? () => setCopying(true) : undefined,
  };

  return (
    <>
      {selected === "new" ? (
        <ProfileEditor key="new" {...editorProps} onSaved={(id) => load().then(() => setSelected(id))} />
      ) : current ? (
        <ProfileEditor
          key={current.id}
          {...editorProps}
          profile={current}
          onSaved={() => load()}
          onDeleted={() => {
            setSelected(null);
            void load();
          }}
        />
      ) : null}
      {copying && <CopyDialog profiles={profiles} accounts={accounts.filter((a) => a.id !== accountId)} onClose={() => setCopying(false)} />}
    </>
  );
}

function Layer({ title, freq, intro, children, right }: { n: 0 | 1 | 2 | 3; title: string; freq: string; intro: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="card stack layer" aria-label={title}>
      <div className="sec-head">
        <p className="muted small pf-intro">
          {intro} <span className="pf-freq">{freq}.</span>
        </p>
        {right}
      </div>
      {children}
    </section>
  );
}

function ProfileEditor({
  profile,
  labels,
  labelCounts,
  labelsConnected,
  offTag,
  onSaved,
  onDeleted,
  onNeedEngine,
  onAskAgent,
  picker,
  onAdd,
  onCopy,
}: {
  profile?: Profile;
  labels: string[];
  labelCounts: Record<string, number>;
  labelsConnected: boolean;
  offTag: string;
  onSaved: (id: number) => void;
  onDeleted?: () => void;
  onNeedEngine: () => void;
  onAskAgent?: (text: string) => void;
  picker: ReactNode;
  onAdd: () => void;
  onCopy?: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(profile ? toDraft(profile) : EMPTY);
  const [saved, setSaved] = useState<Draft>(profile ? toDraft(profile) : EMPTY);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [side, setSide] = useState<"test" | "optimize">("test");
  const [preview, setPreview] = useState<{ system: string } | null>(null);
  const [frame, setFrame] = useState("");
  const [tab, setTab] = useState<PTab>(profile ? "identity" : "settings");
  const promptFileRef = useRef<HTMLInputElement>(null);
  const dirty = !same(draft, saved);
  const set = (patch: Partial<Settings>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setMessage("");
  };
  const setField = (key: keyof Identity, value: string) => {
    setDraft((d) => ({ ...d, identity: { ...d.identity, [key]: value } }));
    setMessage("");
  };

  const save = async () => {
    setBusy("save");
    try {
      if (profile) {
        await api(`/api/profiles/${profile.id}`, { method: "PUT", body: draft });
        setSaved(draft);
        setMessage("Đã lưu.");
        onSaved(profile.id);
      } else {
        const r = await api<{ profile: Profile }>("/api/profiles", { body: draft });
        onSaved(r.profile.id);
      }
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy("");
    }
  };

  const remove = async () => {
    if (!profile || !(await ask({ title: `Xoá tính cách “${profile.name}”?`, message: "Xoá luôn tài liệu, hỏi đáp và ghi chú của nó. Không khôi phục được.", confirm: "Xoá tính cách", danger: true }))) return;
    await api(`/api/profiles/${profile.id}`, { method: "DELETE" });
    onDeleted?.();
  };

  const loadPromptFromFile = async (file?: File) => {
    if (!file) return;
    setBusy("file");
    try {
      const r = await api<{ text: string }>("/api/extract-text", { body: { name: file.name, dataBase64: await readAsBase64(file) } });
      setField("notes", draft.identity.notes ? `${draft.identity.notes}\n\n${r.text}` : r.text);
      setMessage(`Đã nạp "${file.name}" vào ô "Ghi chú thêm". Có thể nhờ "Tối ưu với AI" tách vào đúng ô, rồi bấm Lưu.`);
    } catch (err) {
      setMessage(`${file.name}: ${(err as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  const showPreview = async () => {
    if (!profile) return;
    setPreview(await api<{ system: string }>(`/api/profiles/${profile.id}/preview`, { body: { identity: draft.identity } }));
  };
  const loadFrame = async () => {
    if (!profile || frame) return;
    const r = await api<{ frame: string }>(`/api/profiles/${profile.id}/preview`, { body: {} });
    setFrame(r.frame);
  };

  const tagCount = labelCounts[draft.tag.trim().toLocaleLowerCase("vi")] ?? 0;
  const today = todayVN();
  const expired = profile ? profile.notes.filter((n) => n.expiresOn && n.expiresOn < today).length : 0;
  const tabs: [PTab, ReactNode][] = profile
    ? [
        ["settings", "Cài đặt"],
        ["identity", "Danh tính"],
        ["knowledge", `Kiến thức · ${profile.files.length} tài liệu`],
        [
          "timely",
          <>
            Thời điểm
            {expired > 0 && (
              <span className="badge" data-level="mid">
                {expired} hết hạn
              </span>
            )}
          </>,
        ],
        ["care", "Chăm sóc"],
        ["safety", "Luật an toàn"],
      ]
    : [
        ["settings", "Cài đặt"],
        ["identity", "Danh tính"],
      ];
  const pickTab = (k: PTab) => {
    setTab(k);
    if (k === "safety") void loadFrame();
  };
  const savable = tab === "settings" || tab === "identity" || !profile;

  return (
    <div className="pf-layout">
      <div className="pf-main">
        <div className="pf-picker-row">
          {picker}
          <button type="button" className="small-btn" onClick={onAdd}>
            <Plus aria-hidden="true" /> Thêm
          </button>
          {profile && (
            <span className="push">
              <button type="button" className="small-btn" onClick={showPreview}>
                <Eye aria-hidden="true" /> Xem hướng dẫn AI nhận được
              </button>
              <Popover
                align="end"
                trigger={({ toggle }) => (
                  <button type="button" className="icon-only ghost" aria-label="Thao tác khác" onClick={toggle}>
                    <Ellipsis aria-hidden="true" />
                  </button>
                )}
              >
                {(close) => (
                  <>
                    {onCopy && (
                      <button type="button" role="menuitem" className="menu-item" onClick={() => (close(), onCopy())}>
                        <Copy aria-hidden="true" /> Sao chép sang nick khác
                      </button>
                    )}
                    {onCopy && <hr className="menu-sep" />}
                    <button type="button" role="menuitem" className="menu-item danger" onClick={() => (close(), void remove())}>
                      <Trash2 aria-hidden="true" /> Xoá tính cách
                    </button>
                  </>
                )}
              </Popover>
            </span>
          )}
        </div>

        {profile && (
          <section className="card pf-sum">
            <div>
              <span className="k">Nhãn Zalo</span>
              <span className="v">
                {profile.tag ? (
                  <span className="zalo-tag">
                    <Tag aria-hidden="true" />
                    {profile.tag}
                  </span>
                ) : (
                  <span className="muted">Chưa gắn nhãn</span>
                )}
              </span>
            </div>
            <div>
              <span className="k">Đang gắn cho</span>
              <span className="v">{profile.tag ? `${(labelCounts[profile.tag.trim().toLocaleLowerCase("vi")] ?? 0).toLocaleString("vi-VN")} hội thoại` : "—"}</span>
            </div>
            <div>
              <span className="k">Cách gửi</span>
              <span className="v">{profile.sendMode === "auto" ? "Tự gửi" : "Soạn nháp, chờ duyệt"}</span>
            </div>
            <div>
              <span className="k">Áp dụng cho</span>
              <span className="v">{profile.applies === "both" ? "Chat riêng và nhóm" : profile.applies === "user" ? "Chỉ chat riêng" : "Chỉ nhóm"}</span>
            </div>
          </section>
        )}

        <div className="utabs" role="tablist" aria-label="Phần của tính cách">
          {tabs.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => pickTab(k)}>
              {label}
            </button>
          ))}
        </div>

        {tab === "settings" && (
          <section className="card stack">
            <p className="muted small pf-intro">
              Gắn nhãn này cho người hay nhóm nào (trên điện thoại, máy tính hay ở Hộp thư), trợ lý trả lời họ bằng tính cách này. Nhãn <b>{offTag}</b> tắt trợ lý.
            </p>
            <div className="grid-2">
              <label>
                Tên tính cách
                <input value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="VD: Chăm sóc khách hàng" />
              </label>
              <TagPicker value={draft.tag} labels={labels.filter((l) => l !== offTag)} connected={labelsConnected} onChange={(tag) => set({ tag })} />
              <label>
                Áp dụng cho
                <select value={draft.applies} onChange={(e) => set({ applies: e.target.value as Draft["applies"] })}>
                  <option value="both">Chat riêng và nhóm</option>
                  <option value="user">Chỉ chat riêng</option>
                  <option value="group">Chỉ nhóm</option>
                </select>
              </label>
              <label>
                Cách gửi
                <select value={draft.sendMode} onChange={(e) => set({ sendMode: e.target.value as Draft["sendMode"] })}>
                  <option value="draft">Soạn nháp, chờ tôi duyệt</option>
                  <option value="auto">Tự gửi</option>
                </select>
              </label>
              <label>
                Ưu tiên <span className="muted small">(số nhỏ thắng khi một hội thoại có nhiều nhãn)</span>
                <input type="number" min={1} max={999} value={draft.priority} onChange={(e) => set({ priority: Number(e.target.value) })} />
              </label>
            </div>
            {draft.tag && tagCount > 0 && (
              <div className={tagCount > 20 ? "notice warn small" : "muted small"}>
                Nhãn "{draft.tag}" đang gắn cho <b>{tagCount}</b> hội thoại trong Zalo, trợ lý sẽ {draft.sendMode === "auto" ? "tự trả lời" : "soạn nháp cho"} tất cả họ khi họ nhắn tới.
                {tagCount > 20 && ' Nên dùng một nhãn riêng cho trợ lý (VD "Bot CSKH") và gắn dần cho từng khách.'}
              </div>
            )}
            {draft.tag && labelsConnected && !labels.some((l) => l.toLocaleLowerCase("vi") === draft.tag.trim().toLocaleLowerCase("vi")) && (
              <div className="notice warn small">Zalo chưa có nhãn "{draft.tag}". Nhãn sẽ được tạo trong Zalo ở lần đầu bạn gắn nó cho một hội thoại tại Hộp thư.</div>
            )}
          </section>
        )}

        {tab === "identity" && (
          <Layer
            n={1}
            title="Danh tính"
            freq="Ít đổi, vài tháng một lần"
            intro="Điều bền vững về trợ lý: là ai, mục tiêu, giọng, được và không được làm. Không ghi giá hay khuyến mãi ở đây."
            right={
              <button type="button" className="link small" onClick={() => promptFileRef.current?.click()} disabled={busy !== ""}>
                Nạp từ file…
              </button>
            }
          >
            <input ref={promptFileRef} type="file" accept={ACCEPT} hidden onChange={(e) => (loadPromptFromFile(e.target.files?.[0]), (e.target.value = ""))} />
            <div className="pf-fields">
              {IDENTITY_FIELDS.map((f) => (
                <label key={f.key}>
                  <span>
                    {f.title} <span className="muted small">{f.hint}</span>
                  </span>
                  <textarea rows={f.rows} value={draft.identity[f.key]} placeholder={f.example} onChange={(e) => setField(f.key, e.target.value)} />
                </label>
              ))}
            </div>
          </Layer>
        )}

        {profile && tab === "knowledge" && <KnowledgeLayer profile={profile} onChanged={() => onSaved(profile.id)} />}
        {profile && tab === "timely" && <TimelyLayer profile={profile} onChanged={() => onSaved(profile.id)} />}
        {profile && tab === "care" && <CareSettingsCard key={`care-${profile.id}`} profile={profile} tagCount={tagCount} />}
        {profile && tab === "safety" && (
          <section className="card stack">
            <p className="muted small pf-intro">
              App luôn đặt các luật này lên đầu, cho mọi tính cách: không bịa giá, không xác nhận đã nhận tiền, không lộ thông tin khách khác, khi nào chuyển người thật, khi nào im lặng. Bạn không cần (và
              không thể) viết lại, chỉ bổ sung ở thẻ Danh tính.
            </p>
            {frame ? <pre className="doc-text">{frame}</pre> : <p className="muted small">Đang tải…</p>}
          </section>
        )}

        {savable && (
          <div className="pf-savebar">
            {!profile ? (
              <span className="small muted">Điền tên và nhãn ở Cài đặt, danh tính ở thẻ bên cạnh, rồi bấm Tạo.</span>
            ) : dirty ? (
              <>
                <span className="small pf-dirty">
                  <CircleDot aria-hidden="true" /> Chưa lưu, chat thử đang dùng bản này
                </span>
                <button type="button" className="link small" onClick={() => setDraft(saved)}>
                  Hoàn tác
                </button>
              </>
            ) : (
              <span className="small muted">{message || "Đã lưu hết."}</span>
            )}
            <span className="push">
              <span className="muted small">{identityLength(draft.identity).toLocaleString("vi-VN")} ký tự</span>
              <button type="button" className="primary" onClick={save} disabled={(!dirty && !!profile) || busy !== ""}>
                {busy === "save" ? "Đang lưu…" : profile ? "Lưu" : "Tạo tính cách"}
              </button>
            </span>
            {message && dirty && <span className="small muted pf-msg">{message}</span>}
          </div>
        )}
      </div>

      <aside className="card pf-chat">
        {profile ? (
          <>
            {onAskAgent ? (
              <div className="sec-head">
                <strong>Thử làm khách</strong>
                <button
                  type="button"
                  className="small-btn"
                  onClick={() => onAskAgent(`Em xem tính cách "${profile.name}" (mã ${profile.id}) giúp chị: còn thiếu gì, chỗ nào chưa ổn, đề xuất sửa theo từng tầng.`)}
                >
                  <Sparkles aria-hidden="true" /> Nhờ trợ lý sửa
                </button>
              </div>
            ) : (
              <div className="seg">
                <button className={side === "test" ? "active" : ""} onClick={() => setSide("test")}>
                  Chat thử
                </button>
                <button className={side === "optimize" ? "active" : ""} onClick={() => setSide("optimize")}>
                  <Sparkles aria-hidden="true" /> Tối ưu với AI
                </button>
              </div>
            )}
            <p className="muted small">Chat thử dùng bản đang sửa, chưa cần lưu. Khách thật không thấy.</p>
            <div hidden={side !== "test"}>
              <TestChat profileId={profile.id} identity={draft.identity} onNeedEngine={onNeedEngine} />
            </div>
            <div hidden={side !== "optimize" || Boolean(onAskAgent)}>
              <OptimizeChat
                profileId={profile.id}
                identity={draft.identity}
                onApply={(identity) => {
                  setDraft((d) => ({ ...d, identity }));
                  setSide("test");
                  setTab("identity");
                  setMessage("Đã áp dụng phần danh tính AI đề xuất. Chat thử rồi bấm Lưu nếu ưng.");
                }}
                onAdded={() => onSaved(profile.id)}
                onNeedEngine={onNeedEngine}
              />
            </div>
          </>
        ) : (
          <p className="muted small">Tạo tính cách xong là chat thử và tối ưu được ở đây.</p>
        )}
      </aside>

      {preview && (
        <Modal title="Hướng dẫn AI nhận được (tầng 0 → 3)" onClose={() => setPreview(null)}>
          <p className="muted small">Đây là toàn bộ văn bản AI đọc trước mỗi câu trả lời trong chat riêng (danh tính lấy bản đang soạn). Phía sau là lịch sử hội thoại với khách.</p>
          <pre className="doc-text">{preview.system}</pre>
        </Modal>
      )}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal" onClick={onClose}>
      <div className="card modal-body" onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <strong>{title}</strong>
          <button className="link" onClick={onClose}>
            Đóng
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------- Tầng 2: tài liệu + hỏi đáp ---------- */
function KnowledgeLayer({ profile, onChanged }: { profile: Profile; onChanged: () => void }) {
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [viewing, setViewing] = useState<{ name: string; text: string } | null>(null);
  const [newFaq, setNewFaq] = useState<Faq>({ question: "", answer: "" });
  const [editing, setEditing] = useState<Faq | null>(null);
  const docRef = useRef<HTMLInputElement>(null);

  const uploadDocs = async (list: FileList | null) => {
    if (!list?.length) return;
    for (const f of Array.from(list)) {
      setBusy(`Đang đọc ${f.name}…`);
      try {
        await api(`/api/profiles/${profile.id}/files`, { body: { name: f.name, dataBase64: await readAsBase64(f) } });
      } catch (err) {
        setMessage(`${f.name}: ${(err as Error).message}`);
      }
    }
    setBusy("");
    onChanged();
  };
  const saveFaq = async (faq: Faq) => {
    try {
      if (faq.id) await api(`/api/profiles/${profile.id}/faqs/${faq.id}`, { method: "PUT", body: faq });
      else await api(`/api/profiles/${profile.id}/faqs`, { body: faq });
      setNewFaq({ question: "", answer: "" });
      setEditing(null);
      setMessage("");
      onChanged();
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  return (
    <Layer
      n={2}
      title="Kiến thức sản phẩm"
      freq="Thỉnh thoảng · khi đổi sản phẩm, giá, chính sách"
      intro="Bảng giá, mô tả sản phẩm, chính sách, quy trình — trợ lý chỉ trả lời theo những gì có ở đây. Câu hỏi khách hay hỏi thì ghi thẳng vào phần hỏi đáp."
      right={
        <button className="small-btn" onClick={() => docRef.current?.click()} disabled={busy !== ""}>
          {busy || "+ Tải tài liệu"}
        </button>
      }
    >
      <input ref={docRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => (uploadDocs(e.target.files), (e.target.value = ""))} />
      <strong className="small">Tài liệu (.txt, .md, .docx, .pdf có chữ)</strong>
      {profile.files.length === 0 ? (
        <p className="muted small">Chưa có tài liệu nào.</p>
      ) : (
        <ul className="files">
          {profile.files.map((f) => (
            <li key={f.id}>
              <FileText className="ic-inl" aria-hidden />
              <span className="file-name">{f.name}</span>
              <span className="muted small">
                {f.chars.toLocaleString("vi-VN")} ký tự · cập nhật {fmtDate(f.created_at)}
              </span>
              <button className="link" onClick={async () => setViewing(await api(`/api/profile-files/${f.id}`))}>
                Xem
              </button>
              <button
                className="link danger"
                onClick={async () => {
                  if (!(await ask({ title: `Xoá tài liệu “${f.name}”?`, message: "Trợ lý sẽ không dùng tài liệu này để trả lời nữa.", confirm: "Xoá tài liệu", danger: true }))) return;
                  await api(`/api/profile-files/${f.id}`, { method: "DELETE" });
                  onChanged();
                }}
              >
                Xoá
              </button>
            </li>
          ))}
        </ul>
      )}

      {profile.applies !== "group" && <LearnedFaqs profileId={profile.id} onChanged={onChanged} />}
      <strong className="small">Câu hỏi thường gặp ({profile.faqs.length})</strong>
      <ul className="faqs">
        {profile.faqs.map((f) =>
          editing?.id === f.id ? (
            <li key={f.id}>
              <FaqForm value={editing!} onChange={setEditing} onSave={() => saveFaq(editing!)} onCancel={() => setEditing(null)} />
            </li>
          ) : (
            <li key={f.id}>
              <div>
                <b>Hỏi:</b> {f.question}
              </div>
              <div>
                <b>Đáp:</b> {f.answer}
              </div>
              <div className="row small">
                <span className="muted">cập nhật {f.updatedAt ? fmtDate(f.updatedAt) : ""}</span>
                <button className="link small" onClick={() => setEditing(f)}>
                  Sửa
                </button>
                <button
                  className="link small danger"
                  onClick={async () => {
                    await api(`/api/profiles/${profile.id}/faqs/${f.id}`, { method: "DELETE" });
                    onChanged();
                  }}
                >
                  Xoá
                </button>
              </div>
            </li>
          ),
        )}
      </ul>
      <FaqForm value={newFaq} onChange={setNewFaq} onSave={() => saveFaq(newFaq)} />
      {message && <p className="muted small">{message}</p>}
      {viewing && (
        <Modal title={viewing.name} onClose={() => setViewing(null)}>
          <pre className="doc-text">{viewing.text}</pre>
        </Modal>
      )}
    </Layer>
  );
}

type Suggestion = { id: number; question: string; answer: string; evidence: string; createdAt: number };
type LearnView = { suggestions: Suggestion[]; learnedAt: number; drafts: { sentAsIs: number; edited: number; discarded: number }; added?: number };

/**
 * Gợi ý hỏi đáp rút từ cách chủ trả lời khách (tự gõ, hoặc sửa nháp trợ lý rồi gửi). App tự tìm mỗi ngày khi có
 * đủ lượt trả lời mới; bấm "Tìm gợi ý" để tìm ngay. Duyệt (sửa được) thì thành hỏi đáp ở dưới.
 */
function LearnedFaqs({ profileId, onChanged }: { profileId: number; onChanged: () => void }) {
  const [view, setView] = useState<LearnView | null>(null);
  const [edits, setEdits] = useState<Record<number, { question: string; answer: string }>>({});
  const [busy, setBusy] = useState<number | "find" | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    api<LearnView>(`/api/profiles/${profileId}/learn`)
      .then(setView)
      .catch(() => undefined);
  }, [profileId]);
  const find = async () => {
    setBusy("find");
    setMessage("");
    try {
      const r = await api<LearnView>(`/api/profiles/${profileId}/learn`, { method: "POST" });
      setView(r);
      setMessage(r.added ? `Tìm được ${r.added} gợi ý mới.` : "Chưa thấy gì mới để học. Khi bạn trả lời khách thêm, app sẽ tự tìm lại.");
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const decide = async (s: Suggestion, accept: boolean) => {
    setBusy(s.id);
    setMessage("");
    try {
      const e = edits[s.id];
      setView(await api<LearnView>(`/api/profiles/${profileId}/learn/${s.id}`, { body: { accept, question: e?.question, answer: e?.answer } }));
      if (accept) onChanged();
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  if (!view) return null;
  const d = view.drafts;
  const total = d.sentAsIs + d.edited + d.discarded;
  return (
    <div className="learn-box">
      <div className="learn-head">
        <div>
          <strong className="small">Gợi ý từ cách bạn trả lời ({view.suggestions.length})</strong>
          <p className="muted small">
            App đọc những lần bạn tự trả lời khách hoặc sửa nháp trợ lý, rút thành hỏi đáp để trợ lý trả lời giống bạn.
            {view.learnedAt ? ` Lần tìm gần nhất: ${fmtDate(view.learnedAt)}.` : " Tự tìm mỗi ngày khi có đủ lượt trả lời mới."}
          </p>
          {total > 0 && (
            <p className="muted small">
              Nháp trợ lý 30 ngày qua: {d.sentAsIs} gửi nguyên văn, {d.edited} bạn sửa rồi gửi, {d.discarded} bỏ.
            </p>
          )}
        </div>
        <button className="small-btn" onClick={find} disabled={busy !== null}>
          {busy === "find" ? "Đang đọc hội thoại…" : "Tìm gợi ý"}
        </button>
      </div>
      {view.suggestions.length > 0 && (
        <ul className="faqs">
          {view.suggestions.map((s) => {
            const e = edits[s.id] ?? { question: s.question, answer: s.answer };
            const set = (patch: Partial<typeof e>) => setEdits((m) => ({ ...m, [s.id]: { ...e, ...patch } }));
            return (
              <li key={s.id} className="learn-item">
                <label className="learn-field">
                  <span>Hỏi</span>
                  <input value={e.question} onChange={(ev) => set({ question: ev.target.value })} />
                </label>
                <label className="learn-field">
                  <span>Đáp</span>
                  <textarea rows={3} value={e.answer} onChange={(ev) => set({ answer: ev.target.value })} />
                </label>
                {s.evidence && <p className="muted small">Rút từ: {s.evidence}</p>}
                <div className="row small">
                  <button className="small-btn" disabled={busy !== null} onClick={() => decide(s, true)}>
                    {busy === s.id ? "Đang lưu…" : "Thêm vào hỏi đáp"}
                  </button>
                  <button className="link small" disabled={busy !== null} onClick={() => decide(s, false)}>
                    Bỏ
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {message && <p className="muted small">{message}</p>}
    </div>
  );
}

function FaqForm({ value, onChange, onSave, onCancel }: { value: Faq; onChange: (f: Faq) => void; onSave: () => void; onCancel?: () => void }) {
  return (
    <div className="faq-form">
      <input value={value.question} onChange={(e) => onChange({ ...value, question: e.target.value })} placeholder="Câu hỏi — VD: Khoá học có học online không?" />
      <textarea rows={2} value={value.answer} onChange={(e) => onChange({ ...value, answer: e.target.value })} placeholder="Câu trả lời — VD: Dạ khoá học trực tuyến qua Zoom, có ghi hình xem lại ạ." />
      <div className="row">
        <button className="small-btn" onClick={onSave} disabled={!value.question.trim() || !value.answer.trim()}>
          {value.id ? "Lưu câu hỏi" : "+ Thêm câu hỏi"}
        </button>
        {onCancel && (
          <button className="link small" onClick={onCancel}>
            Huỷ
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------- Tầng 3: thông tin thời điểm ---------- */
function TimelyLayer({ profile, onChanged }: { profile: Profile; onChanged: () => void }) {
  const [form, setForm] = useState<TimelyNote>({ text: "", expiresOn: null });
  const [editing, setEditing] = useState<TimelyNote | null>(null);
  const [message, setMessage] = useState("");
  const today = todayVN();
  const lastUpdate = profile.notes.reduce((m, n) => Math.max(m, n.updatedAt ?? 0), 0);
  const stale = profile.tag && (!lastUpdate || daysAgo(lastUpdate) > 7);

  const save = async (n: TimelyNote) => {
    try {
      if (n.id) await api(`/api/profiles/${profile.id}/notes/${n.id}`, { method: "PUT", body: n });
      else await api(`/api/profiles/${profile.id}/notes`, { body: n });
      setForm({ text: "", expiresOn: null });
      setEditing(null);
      setMessage("");
      onChanged();
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  return (
    <Layer
      n={3}
      title="Thông tin thời điểm"
      freq="Thường xuyên · hằng tuần, hằng ngày"
      intro="Khuyến mãi đang chạy, lịch khai giảng, số chỗ còn, lịch nghỉ… Mỗi dòng nên có ngày hết hạn: hết hạn là tự rời khỏi hướng dẫn, chuông nhắc trước 2 ngày. Thông tin ở đây được ưu tiên hơn tài liệu tầng 2."
      right={
        <span className={stale ? "freq warn" : "muted small"}>
          {lastUpdate ? `Cập nhật ${daysAgo(lastUpdate) === 0 ? "hôm nay" : `${daysAgo(lastUpdate)} ngày trước`}` : "Chưa có"}
        </span>
      }
    >
      {stale && <div className="notice warn small">Tầng 3 đã lâu chưa cập nhật — kiểm tra khuyến mãi, lịch, số chỗ còn có còn đúng không.</div>}
      <ul className="notes">
        {profile.notes.map((n) => {
          const expired = Boolean(n.expiresOn && n.expiresOn < today);
          return editing?.id === n.id ? (
            <li key={n.id}>
              <NoteForm value={editing!} onChange={setEditing} onSave={() => save(editing!)} onCancel={() => setEditing(null)} />
            </li>
          ) : (
            <li key={n.id} className={expired ? "expired" : ""}>
              <span className="note-text">{n.text}</span>
              <span className={`status-pill ${expired ? "cancelled" : n.expiresOn ? "active" : "done"}`}>
                {expired ? `Hết hạn ${fmtDay(n.expiresOn!)}` : n.expiresOn ? `Đến hết ${fmtDay(n.expiresOn)}` : "Không hạn"}
              </span>
              <button className="link small" onClick={() => setEditing(n)}>
                {expired ? "Gia hạn" : "Sửa"}
              </button>
              <button
                className="link small danger"
                onClick={async () => {
                  await api(`/api/profiles/${profile.id}/notes/${n.id}`, { method: "DELETE" });
                  onChanged();
                }}
              >
                Xoá
              </button>
            </li>
          );
        })}
      </ul>
      <NoteForm value={form} onChange={setForm} onSave={() => save(form)} />
      {message && <p className="muted small">{message}</p>}
    </Layer>
  );
}

function NoteForm({ value, onChange, onSave, onCancel }: { value: TimelyNote; onChange: (n: TimelyNote) => void; onSave: () => void; onCancel?: () => void }) {
  return (
    <div className="note-form">
      <input className="grow" value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} placeholder="VD: Giảm 20% khoá Sales Bứt Phá cho 30 người đăng ký đầu" />
      <label className="inline">
        Hết hạn
        <input type="date" value={value.expiresOn ?? ""} onChange={(e) => onChange({ ...value, expiresOn: e.target.value || null })} />
      </label>
      <button className="small-btn" onClick={onSave} disabled={!value.text.trim()}>
        {value.id ? "Lưu" : "+ Thêm"}
      </button>
      {onCancel && (
        <button className="link small" onClick={onCancel}>
          Huỷ
        </button>
      )}
    </div>
  );
}

/* ---------- Chat thử & tối ưu ---------- */
type Msg = { role: "user" | "assistant"; content: string; proposal?: Identity | null; notes?: TimelyNote[]; faqs?: Faq[] };

function useChat(endpoint: string, identity: Identity, onNeedEngine: () => void) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; hint?: string; noEngine?: boolean } | null>(null);
  const send = async (text: string) => {
    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setError(null);
    setBusy(true);
    try {
      const r = await api<{ reply?: string; message?: string; proposal?: Identity | null; notes?: TimelyNote[]; faqs?: Faq[] }>(endpoint, {
        body: { messages: next.map(({ role, content }) => ({ role, content })), identity },
      });
      setMessages([...next, { role: "assistant", content: r.reply ?? r.message ?? "", proposal: r.proposal ?? null, notes: r.notes, faqs: r.faqs }]);
    } catch (err) {
      const e = err as ApiError;
      setError({ text: e.message, hint: e.hint, noEngine: /mô hình/.test(e.message) });
    } finally {
      setBusy(false);
    }
  };
  return { messages, setMessages, busy, error, send, onNeedEngine };
}

function ChatBox({ chat, placeholder, empty, renderExtra }: { chat: ReturnType<typeof useChat>; placeholder: string; empty: string; renderExtra?: (m: Msg) => ReactNode }) {
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chat.messages, chat.busy]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim() || chat.busy) return;
    chat.send(input.trim());
    setInput("");
  };
  return (
    <div className="chat">
      <div className="row between">
        <span className="muted small">{chat.messages.length ? "" : empty}</span>
        {chat.messages.length > 0 && (
          <button className="link small" onClick={() => chat.setMessages([])}>
            Làm lại từ đầu
          </button>
        )}
      </div>
      <div className="messages">
        {chat.messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            {m.content}
            {renderExtra?.(m)}
          </div>
        ))}
        {chat.busy && <div className="bubble assistant muted">Đang soạn…</div>}
        <div ref={endRef} />
      </div>
      {chat.error && (
        <div className="notice bad">
          {chat.error.text}
          {chat.error.hint && <div className="small">{chat.error.hint}</div>}
          {chat.error.noEngine && (
            <button className="link" onClick={chat.onNeedEngine}>
              Đi tới Mô hình AI
            </button>
          )}
        </div>
      )}
      <form className="composer" onSubmit={submit}>
        <textarea
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) submit(e);
          }}
          placeholder={placeholder}
        />
        <button className="primary" disabled={chat.busy || !input.trim()}>
          Gửi
        </button>
      </form>
    </div>
  );
}

export function TestChat({ profileId, identity, onNeedEngine }: { profileId: number; identity: Identity; onNeedEngine: () => void }) {
  const chat = useChat(`/api/profiles/${profileId}/chat`, identity, onNeedEngine);
  return (
    <ChatBox
      chat={chat}
      placeholder="Nhắn như một khách hàng…"
      empty="Nhắn thử như khách. Trợ lý dùng đúng hướng dẫn thật (tầng 0–3), tầng 1 lấy bản đang soạn."
    />
  );
}

function OptimizeChat({
  profileId,
  identity,
  onApply,
  onAdded,
  onNeedEngine,
}: {
  profileId: number;
  identity: Identity;
  onApply: (i: Identity) => void;
  onAdded: () => void;
  onNeedEngine: () => void;
}) {
  const chat = useChat(`/api/profiles/${profileId}/optimize`, identity, onNeedEngine);
  const [shown, setShown] = useState<number | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const add = async (key: string, path: string, body: object) => {
    await api(path, { body });
    setAdded((s) => new Set(s).add(key));
    onAdded();
  };
  return (
    <ChatBox
      chat={chat}
      placeholder='VD: "Trợ lý trả lời cụt quá", "khuyến mãi tháng 12 giảm 15%", hoặc dán đoạn chat bị trả lời sai…'
      empty="Kể cho AI điều bạn chưa ưng hoặc thông tin mới. AI sẽ đặt vào đúng tầng: tầng 1 (danh tính), tầng 2 (hỏi đáp) hay tầng 3 (thời điểm)."
      renderExtra={(m) => {
        const idx = chat.messages.indexOf(m);
        if (!m.proposal && !m.notes?.length && !m.faqs?.length) return null;
        return (
          <div className="proposal">
            {m.proposal && (
              <>
                <div className="row">
                  <i className="lay lay1">1</i>
                  <button className="primary small-btn" onClick={() => onApply(m.proposal!)}>
                    Áp dụng vào tầng 1
                  </button>
                  <button className="link small" onClick={() => setShown(shown === idx ? null : idx)}>
                    {shown === idx ? "Ẩn" : "Xem các ô"}
                  </button>
                </div>
                {shown === idx && (
                  <div className="doc-text">
                    {IDENTITY_FIELDS.filter((f) => m.proposal![f.key]).map((f) => (
                      <div key={f.key}>
                        <b>{f.title}</b>
                        <div style={{ whiteSpace: "pre-wrap" }}>{m.proposal![f.key]}</div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            {m.notes?.map((n, i) => {
              const key = `${idx}-n${i}`;
              return (
                <div key={key} className="suggest">
                  <i className="lay lay3">3</i>
                  <span>
                    {n.text}
                    {n.expiresOn && <span className="muted"> · đến hết {fmtDay(n.expiresOn)}</span>}
                  </span>
                  <button className="small-btn" disabled={added.has(key)} onClick={() => add(key, `/api/profiles/${profileId}/notes`, n)}>
                    {added.has(key) ? "Đã thêm" : "Thêm vào tầng 3"}
                  </button>
                </div>
              );
            })}
            {m.faqs?.map((f, i) => {
              const key = `${idx}-f${i}`;
              return (
                <div key={key} className="suggest">
                  <i className="lay lay2">2</i>
                  <span>
                    <b>Hỏi:</b> {f.question}
                    <br />
                    <b>Đáp:</b> {f.answer}
                  </span>
                  <button className="small-btn" disabled={added.has(key)} onClick={() => add(key, `/api/profiles/${profileId}/faqs`, f)}>
                    {added.has(key) ? "Đã thêm" : "Thêm vào tầng 2"}
                  </button>
                </div>
              );
            })}
          </div>
        );
      }}
    />
  );
}

function CopyDialog({ profiles, accounts, onClose }: { profiles: Profile[]; accounts: Account[]; onClose: () => void }) {
  const [ids, setIds] = useState<number[]>(profiles.map((p) => p.id));
  const [to, setTo] = useState<number>(accounts[0]?.id ?? 0);
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await api<{ created: number; updated: number }>("/api/profiles/copy", { body: { profileIds: ids, toAccountId: to } });
      setResult(`Xong: tạo mới ${r.created}, cập nhật ${r.updated} tính cách (kèm đủ 3 tầng).`);
    } catch (err) {
      setResult((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Sao chép tính cách sang tài khoản khác" onClose={onClose}>
      <p className="muted small">
        Sao chép cài đặt, nhãn, tầng 1 (danh tính), tầng 2 (tài liệu, hỏi đáp) và tầng 3 (thông tin thời điểm). Ở tài khoản nhận, tính cách cùng nhãn sẽ
        được ghi đè; còn lại tạo mới.
      </p>
      <div className="stack-sm">
        {profiles.map((p) => (
          <label key={p.id} className="check">
            <input type="checkbox" checked={ids.includes(p.id)} onChange={(e) => setIds((l) => (e.target.checked ? [...l, p.id] : l.filter((x) => x !== p.id)))} />
            {p.name} {p.tag && <span className="muted small"><Tag className="ic-inl" aria-hidden /> {p.tag}</span>}
          </label>
        ))}
      </div>
      <label>
        Sang tài khoản
        <select value={to} onChange={(e) => setTo(Number(e.target.value))}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <button className="primary" onClick={run} disabled={busy || !ids.length || !to}>
          {busy ? "Đang sao chép…" : `Sao chép ${ids.length} tính cách`}
        </button>
        {result && <span className="small">{result}</span>}
      </div>
    </Modal>
  );
}

/** Chọn nhãn Zalo có sẵn, hoặc gõ tên nhãn mới (được tạo trong Zalo khi gắn lần đầu). */
function TagPicker({ value, labels, connected, onChange }: { value: string; labels: string[]; connected: boolean; onChange: (v: string) => void }) {
  const known = labels.some((l) => l.toLocaleLowerCase("vi") === value.trim().toLocaleLowerCase("vi"));
  const [custom, setCustom] = useState(!connected || (Boolean(value) && !known));
  return (
    <label>
      Nhãn Zalo kích hoạt
      {custom ? (
        <span className="row">
          <input className="grow" value={value} onChange={(e) => onChange(e.target.value)} placeholder="VD: Bot CSKH" />
          {connected && labels.length > 0 && (
            <button type="button" className="link small" onClick={() => setCustom(false)}>
              Chọn nhãn có sẵn
            </button>
          )}
        </span>
      ) : (
        <select
          value={known ? labels.find((l) => l.toLocaleLowerCase("vi") === value.trim().toLocaleLowerCase("vi")) : ""}
          onChange={(e) => {
            if (e.target.value === "__new") {
              setCustom(true);
              onChange("");
            } else onChange(e.target.value);
          }}
        >
          <option value="">— Chọn nhãn trong Zalo —</option>
          {labels.map((l) => (
            <option key={l} value={l}>
              <Tag className="ic-inl" aria-hidden /> {l}
            </option>
          ))}
          <option value="__new">+ Tạo nhãn mới…</option>
        </select>
      )}
      {!connected && <span className="muted small">Zalo chưa kết nối nên chưa đọc được danh sách nhãn — gõ đúng tên nhãn.</span>}
    </label>
  );
}

const CARE_RULES_HINT = `VD:
- Khách mới hỏi, đang tìm hiểu: 2–3 ngày hỏi thăm một lần, gửi thêm thông tin đúng điều khách quan tâm
- Khách hẹn trả lời / đang cân nhắc: nhắn đúng ngày hẹn, nhắc ưu đãi còn hạn
- Khách đã đăng ký, đã mua: hỏi thăm sau 3 ngày, rồi 7 ngày, rồi mỗi tháng
- Không nhắn quá 3 lần liền mà khách không trả lời`;

/** Thẻ "Chăm sóc chủ động" của một tính cách: bật / tắt, cách chăm sóc, giới hạn mỗi ngày. */
function CareSettingsCard({ profile, tagCount }: { profile: Profile; tagCount: number }) {
  const init = profile.care ?? { enabled: false, rules: "", maxPerDay: 20 };
  const [care, setCare] = useState<CareSettings>(init);
  const [saved, setSaved] = useState<CareSettings>(init);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = JSON.stringify(care) !== JSON.stringify(saved);
  const save = async (next = care) => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await api<{ care: CareSettings }>(`/api/profiles/${profile.id}/care`, { method: "PUT", body: next });
      setCare(r.care);
      setSaved(r.care);
      setNotice({
        ok: true,
        text: r.care.enabled
          ? `Đã bật. Trợ lý sẽ lần lượt đọc lại hội thoại của ${tagCount || "các"} khách gắn nhãn này và lập kế hoạch (khoảng 1 khách mỗi 30 giây).`
          : "Đã tắt chăm sóc chủ động cho tính cách này.",
      });
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack care-settings">
      <div className="row between">
        <div className="grow">
          <strong>Chăm sóc chủ động</strong>
          <p className="muted small">
            Với mỗi khách chat riêng gắn nhãn tính cách này, trợ lý ghi hồ sơ, tóm tắt những gì đã trao đổi và đặt lịch chăm sóc tiếp theo. Tới
            lịch, trợ lý soạn sẵn tin vào mục Cần xử lý để bạn duyệt, không tự gửi.
          </p>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={care.enabled}
            disabled={busy}
            onChange={(e) => {
              const next = { ...care, enabled: e.target.checked };
              setCare(next);
              void save(next);
            }}
          />
          {care.enabled ? "Đang bật" : "Đang tắt"}
        </label>
      </div>
      <label className="field">
        <span>Cách chăm sóc của tính cách này</span>
        <textarea rows={5} value={care.rules} placeholder={CARE_RULES_HINT} onChange={(e) => setCare({ ...care, rules: e.target.value })} />
      </label>
      <label className="inline">
        Tối đa tin chăm sóc soạn mỗi ngày
        <input type="number" min={1} max={200} value={care.maxPerDay} style={{ width: 90 }} onChange={(e) => setCare({ ...care, maxPerDay: Number(e.target.value) })} />
      </label>
      {notice && <div className={`notice small ${notice.ok ? "ok" : "bad"}`}>{notice.text}</div>}
      {dirty && (
        <div className="row">
          <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
            {busy ? "Đang lưu…" : "Lưu cách chăm sóc"}
          </button>
          <button type="button" className="ghost" disabled={busy} onClick={() => setCare(saved)}>
            Huỷ
          </button>
        </div>
      )}
    </div>
  );
}
