import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Ban,
  CalendarClock,
  Check,
  CheckCheck,
  ChevronDown,
  Clock,
  FileText,
  Hand,
  HeartHandshake,
  Info,
  ListFilter,
  PencilLine,
  Search,
  Sparkles,
  Tag,
  TriangleAlert,
  UserRound,
  WifiOff,
  X,
} from "lucide-react";
import { type Account, type BotState, type Draft, type Profile, api, getCurrentAccount } from "../api";
import { ScheduleForm } from "../schedules/ScheduleForm";
import { CareSection } from "../care/CareSection";
import { CrmSection } from "../crm/CrmSection";
import { type LeadLevel, LEVEL_LABEL, LEVEL_ORDER, LeadBadge, LeadSection } from "../lead/Lead";
import { CareList } from "./CarePage";
import { ScheduleSidebar } from "../schedules/SchedulePanels";
import { Avatar, Popover, fullDate, shortTime, shortcutAllowed, timeAndDay, waitLevel, waitText } from "../ui";

interface Conversation {
  thread_id: string;
  thread_type: "user" | "group";
  name: string;
  last_text: string;
  last_message_at: number;
  unread: number;
  bot: BotState;
  pendingDrafts: number;
  draftSince: number;
  firstMessageAt: number;
  waitingHuman: boolean;
  /** Trợ lý đang nhường vì bạn vừa nhắn tay, tới mốc này (0 = không nhường). */
  ownerUntil: number;
  handoff_reason: string;
  handoff_until: number;
  no_proactive: number;
  /** Nhóm: 1 = trợ lý tự trả lời câu hỏi, không cần ai tag. */
  group_auto?: number;
  /** Chỉ chat riêng: "nam" | "nu" | "" và nguồn ("zalo" theo hồ sơ, "chu" bạn sửa tay). */
  gender: "nam" | "nu" | "";
  genderSource: "zalo" | "chu" | "";
  /** Khách nhắn mà chưa ai trả lời quá 30 phút: mốc khách bắt đầu chờ (0 = không chờ). */
  waitingReplySince: number;
  /** Trợ lý gợi ý gắn nhãn tính cách (chỉ khi chưa có nhãn). */
  suggestion: { profileId: number; reason: string } | null;
  /** Mức tiềm năng (chỉ chat riêng). */
  lead: { level: LeadLevel; score: number } | null;
}
interface Message {
  id: number;
  direction: "in" | "out";
  source: "zalo" | "owner" | "ai";
  sender_name: string;
  text: string | null;
  kind: string;
  created_at: number;
  /** Nhân viên gửi tin (đăng nhập bằng email công ty); "" = chủ máy. */
  actor?: string;
  /** Tin cũ được trích dẫn lại trong tin này. */
  quote?: { text: string; from: string };
  /** Ảnh / file khách gửi đã tải về máy. */
  attachment?: { kind: "image" | "file"; name: string; size: number; hasFile: boolean; hasText: boolean; error: string };
}
type LabelValue = number | "off" | null;
type BotFilter = "all" | "none" | "off" | number;
type GenderFilter = "all" | "nam" | "nu" | "";
const CALL: Record<string, string> = { nam: "anh", nu: "chị", "": "bạn" };

function usePolling(fn: () => void, ms: number) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    ref.current();
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [ms]);
}

/** Tin không phải chữ: đổi mã loại của Zalo sang chữ dễ đọc. */
const KIND_LABEL: Record<string, string> = {
  "chat.photo": "Ảnh",
  "chat.video.msg": "Video",
  "chat.sticker": "Nhãn dán",
  "chat.voice": "Tin nhắn thoại",
  "chat.gif": "Ảnh động",
  "share.file": "Tệp",
  "chat.recommended": "Danh thiếp / liên kết",
  "chat.link": "Liên kết",
  "chat.location.new": "Vị trí",
};
const kindText = (kind: string) => `[${KIND_LABEL[kind] ?? "Tin đặc biệt"}]`;

const needsAction = (c: Conversation) => c.pendingDrafts > 0 || c.waitingHuman || c.waitingReplySince > 0;
const displayName = (c: Conversation) => c.name || `${c.thread_type === "group" ? "Nhóm" : "Người dùng"} ${c.thread_id.slice(-4)}`;

/** Huy hiệu việc: nháp chờ duyệt hoặc chờ người thật, kèm đã chờ bao lâu. */
function TaskBadge({ c, now }: { c: Conversation; now: number }) {
  if (c.waitingHuman) {
    return (
      <span className="badge" data-level="high">
        <Hand aria-hidden />
        Chờ người thật · {waitText(now - c.last_message_at)}
      </span>
    );
  }
  if (c.pendingDrafts > 0) {
    const waited = now - (c.draftSince || c.last_message_at);
    const level = waitLevel(waited);
    return (
      <span className={level ? "badge" : "badge task"} data-level={level || undefined}>
        <PencilLine aria-hidden />
        Nháp chờ duyệt · {waitText(waited)}
      </span>
    );
  }
  if (c.waitingReplySince > 0) {
    const waited = now - c.waitingReplySince;
    return (
      <span className="badge" data-level={waitLevel(waited) || undefined}>
        <Clock aria-hidden />
        Khách chờ · {waitText(waited)}
      </span>
    );
  }
  return null;
}

function TagBadge({ bot, profiles, offTag }: { bot: BotState; profiles: Profile[]; offTag: string }) {
  if (bot.kind === "none") return null;
  if (bot.kind === "off") return <span className="badge tag" title="Nhãn Zalo tắt bot"><Ban aria-hidden /><span className="bt">{offTag}</span></span>;
  const p = profiles.find((x) => x.id === bot.profileId);
  return (
    <span className="badge tag" title={bot.conflict.length ? `Còn nhãn: ${bot.conflict.join(", ")} — nên gỡ bớt` : `Tính cách: ${bot.name}`}>
      <Tag aria-hidden />
      <span className="bt">{p?.tag || bot.name}</span>
      {bot.conflict.length > 0 && <TriangleAlert aria-label="Còn nhãn trùng" />}
    </span>
  );
}

export type InboxMode = "can" | "care" | "all";

export function InboxPage({
  account,
  mode,
  onModeChange,
  onGoAccounts,
  initialThread,
  careDue,
}: {
  account?: Account;
  initialThread?: string | null;
  mode: InboxMode;
  onModeChange: (m: InboxMode) => void;
  careDue?: number;
  onGoAccounts: () => void;
}) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [labelsAvailable, setLabelsAvailable] = useState(true);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [selected, setSelected] = useState<string | null>(initialThread ?? null);
  const [showUser, setShowUser] = useState(true);
  const [showGroup, setShowGroup] = useState(true);
  const [botFilter, setBotFilter] = useState<BotFilter>("all");
  const [genderFilter, setGenderFilter] = useState<GenderFilter>("all");
  const [leadFilter, setLeadFilter] = useState<LeadLevel | "all">("all");
  const [search, setSearch] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkSchedule, setBulkSchedule] = useState(false);
  const [notice, setNotice] = useState("");
  const [assignError, setAssignError] = useState("");
  const [infoOpen, setInfoOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const offTag = account?.offTag || "Không bot";
  // Chỉ được xem nick này (nhân viên công ty): không nhắn, không duyệt nháp, không gắn nhãn.
  const readOnly = account?.level === "xem";
  const canSend = account?.state === "connected" && !readOnly;

  const load = useCallback(() => {
    api<{ conversations: Conversation[]; labelsAvailable: boolean }>("/api/zalo/conversations")
      .then((r) => {
        setConversations(r.conversations);
        setLabelsAvailable(r.labelsAvailable);
        setLoaded(true);
        setLoadError(false);
        setNow(Date.now());
      })
      .catch(() => setLoadError(true));
  }, []);
  usePolling(load, 4000);
  useEffect(() => {
    api<{ profiles: Profile[] }>("/api/profiles")
      .then((r) => setProfiles(r.profiles))
      .catch(() => undefined);
  }, []);

  const visible = useMemo(() => {
    const q = search.trim().toLocaleLowerCase("vi");
    return conversations.filter((c) => {
      if (mode === "can" && !needsAction(c)) return false;
      if (c.thread_type === "user" && !showUser) return false;
      if (c.thread_type === "group" && !showGroup) return false;
      if (q && !displayName(c).toLocaleLowerCase("vi").includes(q)) return false;
      // Lọc giới tính chỉ áp cho chat riêng: chọn Nam / Nữ / Chưa rõ thì ẩn nhóm.
      if (genderFilter !== "all" && (c.thread_type !== "user" || c.gender !== genderFilter)) return false;
      // Lọc mức tiềm năng chỉ áp cho chat riêng.
      if (leadFilter !== "all" && c.lead?.level !== leadFilter) return false;
      if (botFilter === "none") return c.bot.kind === "none";
      if (botFilter === "off") return c.bot.kind === "off";
      if (typeof botFilter === "number") return c.bot.kind === "profile" && c.bot.profileId === botFilter;
      return true;
    });
  }, [conversations, mode, showUser, showGroup, botFilter, genderFilter, leadFilter, search]);
  const actionCount = conversations.filter(needsAction).length;

  // Màn rộng: mở sẵn hội thoại đầu danh sách, như wireframe.
  useEffect(() => {
    const shown = selected && visible.some((c) => c.thread_id === selected);
    if (mode === "care") return;
    if (!shown && visible.length && window.matchMedia("(min-width: 1024px)").matches) setSelected(visible[0]!.thread_id);
  }, [selected, visible, mode]);

  // Phím tắt Hộp thư: J / K chuyển hội thoại dưới / trên, "/" tới ô tìm.
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (mode === "care") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || !shortcutAllowed(e)) return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      const step = e.key === "j" || e.key === "J" ? 1 : e.key === "k" || e.key === "K" ? -1 : 0;
      if (!step || !visible.length) return;
      e.preventDefault();
      const i = visible.findIndex((c) => c.thread_id === selected);
      const next = visible[Math.min(visible.length - 1, Math.max(0, i < 0 ? 0 : i + step))]!;
      setSelected(next.thread_id);
      setInfoOpen(false);
      document.querySelector(`.ib-row[data-thread="${CSS.escape(next.thread_id)}"]`)?.scrollIntoView({ block: "nearest" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, visible, selected]);

  const toggle = (id: string) =>
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const assign = async (ids: string[], value: LabelValue) => {
    if (!ids.length) return;
    setAssignError("");
    setNotice("Đang ghi nhãn lên Zalo…");
    try {
      const r = await api<{ count: number; failed: string[]; created: string[] }>("/api/zalo/conversations/assign", {
        body: { threadIds: ids, value },
      });
      const what =
        value === null ? "gỡ nhãn trợ lý" : value === "off" ? `gắn nhãn ${offTag}` : `gắn nhãn "${profiles.find((p) => p.id === value)?.tag}"`;
      setNotice(
        `Đã ${what} cho ${r.count} hội thoại trên Zalo.` +
          (r.created.length ? ` Đã tạo nhãn mới trong Zalo: ${r.created.join(", ")}.` : "") +
          (r.failed.length ? ` Lỗi: ${r.failed.join("; ")}` : ""),
      );
      load();
    } catch (err) {
      setNotice("");
      setAssignError((err as Error).message);
    }
  };

  const current = (mode === "care" ? conversations : visible).find((c) => c.thread_id === selected);
  const checkedList = conversations.filter((c) => checked.has(c.thread_id));
  const filterCount = (showUser && showGroup ? 0 : 1) + (botFilter === "all" ? 0 : 1) + (genderFilter === "all" ? 0 : 1) + (leadFilter === "all" ? 0 : 1);

  let body: React.ReactNode;
  if (!loaded && !loadError) {
    body = Array.from({ length: 6 }, (_, i) => (
      <li key={i} className="ib-row" aria-hidden>
        <span className="skel avatar" />
        <span className="ib-row-main">
          <span className="skel" style={{ height: 14, width: "66%" }} />
          <span className="skel" style={{ height: 12, width: "92%" }} />
        </span>
      </li>
    ));
  } else if (loadError && !loaded) {
    body = (
      <li className="ib-empty">
        <span className="ic bad">
          <WifiOff aria-hidden />
        </span>
        <div className="t">Không tải được hộp thư</div>
        <p>Mất kết nối tới máy chạy trợ lý.</p>
        <button type="button" onClick={load}>
          Thử lại
        </button>
      </li>
    );
  } else if (conversations.length === 0) {
    body = (
      <li className="ib-empty">
        <div className="t">Chưa có tin nhắn nào</div>
        <p>Kết nối Zalo xong, hội thoại mới sẽ hiện ở đây.</p>
        {!canSend && (
          <button type="button" className="primary" onClick={onGoAccounts}>
            Kết nối Zalo
          </button>
        )}
      </li>
    );
  } else if (visible.length === 0 && mode === "can" && !search && filterCount === 0) {
    body = (
      <li className="ib-empty">
        <span className="ic">
          <CheckCheck aria-hidden />
        </span>
        <div className="t">Không còn việc nào cần bạn</div>
        <p>Nháp mới và khách cần người thật sẽ hiện ở đây.</p>
        <button type="button" onClick={() => onModeChange("all")}>
          Xem tất cả hội thoại
        </button>
      </li>
    );
  } else if (visible.length === 0) {
    body = (
      <li className="ib-empty">
        <div className="t">Không có hội thoại nào khớp</div>
        <button
          type="button"
          onClick={() => {
            setSearch("");
            setShowUser(true);
            setShowGroup(true);
            setBotFilter("all");
            setGenderFilter("all");
            setLeadFilter("all");
          }}
        >
          Xoá tìm kiếm và bộ lọc
        </button>
      </li>
    );
  } else {
    body = visible.map((c) => (
      <li
        key={c.thread_id}
        className="ib-row"
        data-thread={c.thread_id}
        aria-current={c.thread_id === selected ? "true" : undefined}
        onClick={() => {
          setSelected(c.thread_id);
          setInfoOpen(false);
        }}
      >
        <Avatar name={displayName(c)} group={c.thread_type === "group"}>
          <span className="pick" onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={checked.has(c.thread_id)} onChange={() => toggle(c.thread_id)} aria-label={`Chọn ${displayName(c)}`} />
          </span>
        </Avatar>
        <div className="ib-row-main">
          <div className="ib-row-top">
            <span className="ib-row-name">{displayName(c)}</span>
            <span className="ib-row-time">{shortTime(c.last_message_at)}</span>
          </div>
          <div className="ib-row-last">{c.last_text}</div>
          <div className="ib-badges">
            <TaskBadge c={c} now={now} />
            {c.lead && <LeadBadge level={c.lead.level} score={c.lead.score} />}
            <TagBadge bot={c.bot} profiles={profiles} offTag={offTag} />
          </div>
        </div>
      </li>
    ));
  }

  return (
    <div className={current ? "inbox has-thread" : "inbox"}>
      {/* Cột danh sách */}
      <div className="ib-list surface">
        <div className="ib-tools">
          <div className="ib-seg" role="tablist">
            <button type="button" role="tab" aria-selected={mode === "can"} onClick={() => onModeChange("can")}>
              Cần xử lý {actionCount > 0 && <span className="num">{actionCount}</span>}
            </button>
            <button type="button" role="tab" aria-selected={mode === "care"} onClick={() => onModeChange("care")}>
              Chăm sóc {careDue ? <span className="num">{careDue}</span> : null}
            </button>
            <button type="button" role="tab" aria-selected={mode === "all"} onClick={() => onModeChange("all")}>
              Tất cả
            </button>
          </div>
          {mode !== "care" && (
          <div className="ib-search-row">
            <label className="ib-search">
              <Search aria-hidden />
              <input ref={searchRef} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm tên khách, nhóm" aria-label="Tìm hội thoại" aria-keyshortcuts="/" />
            </label>
            <Popover
              align="end"
              trigger={({ toggle: t }) => (
                <button type="button" className="filter-btn" onClick={t}>
                  <ListFilter aria-hidden />
                  Lọc{filterCount > 0 ? ` (${filterCount})` : ""}
                </button>
              )}
            >
              {() => (
                <>
                  <div className="menu-title">Loại hội thoại</div>
                  {(
                    [
                      ["Cá nhân", showUser, setShowUser],
                      ["Nhóm", showGroup, setShowGroup],
                    ] as const
                  ).map(([label, on, set]) => (
                    <button key={label} type="button" role="menuitemcheckbox" aria-checked={on} className="menu-item" onClick={() => set(!on)}>
                      <span className="menu-text">{label}</span>
                      {on && <Check className="check" aria-hidden />}
                    </button>
                  ))}
                  <div className="menu-sep" />
                  <div className="menu-title">Giới tính (chat riêng)</div>
                  {(
                    [
                      ["all", "Tất cả"],
                      ["nam", "Nam · gọi là anh"],
                      ["nu", "Nữ · gọi là chị"],
                      ["", "Chưa rõ · gọi là bạn"],
                    ] as const
                  ).map(([v, label]) => (
                    <button
                      key={v || "chua-ro"}
                      type="button"
                      role="menuitemradio"
                      aria-checked={genderFilter === v}
                      className="menu-item"
                      onClick={() => setGenderFilter(v)}
                    >
                      <span className="menu-text">{label}</span>
                      {genderFilter === v && <Check className="check" aria-hidden />}
                    </button>
                  ))}
                  <div className="menu-sep" />
                  <div className="menu-title">Mức tiềm năng (chat riêng)</div>
                  {(["all", ...LEVEL_ORDER] as const).map((v) => {
                    const n = v === "all" ? 0 : conversations.filter((c) => c.lead?.level === v).length;
                    return (
                      <button key={v} type="button" role="menuitemradio" aria-checked={leadFilter === v} className="menu-item" onClick={() => setLeadFilter(v)}>
                        <span className="menu-text menu-lead">
                          {v !== "all" && <span className={`lead-dot lead-${v}`} aria-hidden />}
                          <span>{v === "all" ? "Mọi mức" : LEVEL_LABEL[v]}</span>
                          {v !== "all" && n > 0 && <span className="muted">· {n}</span>}
                        </span>
                        {leadFilter === v && <Check className="check" aria-hidden />}
                      </button>
                    );
                  })}
                  <div className="menu-sep" />
                  <div className="menu-title">Nhãn trợ lý</div>
                  {(
                    [
                      ["all", "Mọi nhãn"],
                      ...profiles.map((p) => [p.id, <><Tag className="ic-inl" aria-hidden /> {p.tag || "(chưa đặt nhãn)"} — {p.name}</>] as const),
                      ["none", "Chưa gắn nhãn"],
                      ["off", <><Ban className="ic-inl" aria-hidden /> {offTag}</>],
                    ] as const
                  ).map(([v, label]) => (
                    <button
                      key={String(v)}
                      type="button"
                      role="menuitemradio"
                      aria-checked={botFilter === v}
                      className="menu-item"
                      onClick={() => setBotFilter(v)}
                    >
                      <span className="menu-text">{label}</span>
                      {botFilter === v && <Check className="check" aria-hidden />}
                    </button>
                  ))}
                </>
              )}
            </Popover>
          </div>
          )}
        </div>
        {mode === "care" ? (
          <CareList
            selected={selected}
            onOpen={(id) => {
              setSelected(id);
              setInfoOpen(false);
            }}
          />
        ) : (
          <>
        {!labelsAvailable && <div className="notice warn ib-msg">Chưa đọc được nhãn Zalo (Zalo chưa kết nối).</div>}
        {notice && <div className="notice ok ib-msg">{notice}</div>}
        {assignError && <div className="notice bad ib-msg">{assignError}</div>}
        {checked.size > 0 && (
          <div className="ib-bulk">
            <strong>Đã chọn {checked.size}</strong>
            <LabelMenu profiles={profiles} offTag={offTag} onPick={(v) => assign([...checked], v)} label="Gắn nhãn" allowClear />
            <button type="button" className="small-btn" onClick={() => setBulkSchedule(true)}>
              Lên lịch
            </button>
            <button
              type="button"
              className="link small"
              onClick={() => setChecked((s) => new Set([...s, ...visible.map((c) => c.thread_id)]))}
            >
              Chọn cả {visible.length}
            </button>
            <button type="button" className="link small" onClick={() => setChecked(new Set())}>
              Bỏ chọn
            </button>
          </div>
        )}
        <ul className={checked.size ? "ib-rows picking" : "ib-rows"}>{body}</ul>
          </>
        )}
      </div>

      {/* Cột hội thoại + cột thông tin */}
      {current ? (
        <>
          <Thread
            key={current.thread_id}
            conversation={current}
            profiles={profiles}
            offTag={offTag}
            canSend={canSend}
            now={now}
            onChanged={load}
            onBack={() => setSelected(null)}
            onInfo={() => setInfoOpen(true)}
            onAssign={(v) => assign([current.thread_id], v)}
          />
          <div className={infoOpen ? "scrim open ib-scrim" : "scrim ib-scrim"} onClick={() => setInfoOpen(false)} />
          <aside className={infoOpen ? "ib-info open" : "ib-info"} aria-label="Thông tin hội thoại">
            <button type="button" className="icon-only ib-info-close" onClick={() => setInfoOpen(false)} aria-label="Đóng">
              <X aria-hidden />
            </button>
            <div className="info-sec">
              <div className="info-title">Nhãn trợ lý (trong Zalo)</div>
              <LabelMenu
                profiles={profiles}
                offTag={offTag}
                bot={current.bot}
                onPick={(v) => assign([current.thread_id], v)}
                allowClear
                block
              />
              <p className="info-hint">Đổi ở đây hay trên điện thoại đều được, hai bên luôn khớp.</p>
              {current.thread_type === "group" && (
                <GroupAuto
                  key={`ga-${current.thread_id}`}
                  threadId={current.thread_id}
                  on={Boolean(current.group_auto)}
                  hasBot={current.bot.kind === "profile"}
                  onChanged={(v) => setConversations((list) => list.map((c) => (c.thread_id === current.thread_id ? { ...c, group_auto: v ? 1 : 0 } : c)))}
                />
              )}
              {current.bot.kind === "none" && current.suggestion && (
                <LabelSuggestion conversation={current} profiles={profiles} onAssign={(v) => assign([current.thread_id], v)} onChanged={load} />
              )}
            </div>
            {current.thread_type === "user" && (
              <CallAs
                key={current.thread_id}
                conversation={current}
                onChanged={(gender, genderSource) =>
                  setConversations((list) => list.map((c) => (c.thread_id === current.thread_id ? { ...c, gender, genderSource } : c)))
                }
              />
            )}
            {current.thread_type === "user" && <LeadSection key={`lead-${current.thread_id}`} threadId={current.thread_id} readOnly={readOnly} onChanged={load} />}
            {current.thread_type === "user" && <CareSection key={`care-${current.thread_id}`} threadId={current.thread_id} />}
            {current.thread_type === "user" && <CrmSection key={`crm-${current.thread_id}`} threadId={current.thread_id} />}
            <ScheduleSidebar
              key={`s-${current.thread_id}`}
              target={{ threadId: current.thread_id, threadType: current.thread_type, name: current.name }}
            />
            <details className="info-sec info-more">
              <summary className="info-title">Chi tiết hội thoại</summary>
              <dl className="info-dl">
                <dt>Loại</dt>
                <dd>{current.thread_type === "group" ? "Nhóm" : "Chat riêng"}</dd>
                <dt>Nhắn lần đầu</dt>
                <dd>{fullDate(current.firstMessageAt)}</dd>
                <dt>Nhận tin chủ động</dt>
                <dd>{current.no_proactive ? "Không" : "Có"}</dd>
              </dl>
            </details>
          </aside>
        </>
      ) : (
        <div className="ib-thread" />
      )}

      {bulkSchedule && (
        <ScheduleForm
          defaultTargets={checkedList.map((c) => ({ threadId: c.thread_id, threadType: c.thread_type, name: c.name }))}
          onClose={() => setBulkSchedule(false)}
          onSaved={() => {
            setBulkSchedule(false);
            setNotice(`Đã lên lịch cho ${checkedList.length} hội thoại. Xem ở mục Lịch gửi.`);
          }}
        />
      )}
    </div>
  );
}

/** Chọn nhãn trợ lý — ghi thẳng nhãn thật trong Zalo. */
function LabelMenu({
  profiles,
  offTag,
  bot,
  onPick,
  label,
  allowClear,
  block,
}: {
  profiles: Profile[];
  offTag: string;
  bot?: BotState;
  onPick: (v: LabelValue) => void;
  label?: string;
  allowClear?: boolean;
  block?: boolean;
}) {
  const currentText = !bot
    ? label
    : bot.kind === "off"
      ? <><Ban className="ic-inl" aria-hidden /> {offTag}</>
      : bot.kind === "profile"
        ? `${profiles.find((p) => p.id === bot.profileId)?.tag || bot.name} — ${bot.name}`
        : "Chưa gắn (trợ lý im)";
  return (
    <Popover
      align={block ? "start" : "end"}
      trigger={({ toggle }) => (
        <button type="button" className={block ? "label-btn" : "small-btn"} onClick={toggle}>
          {block && <Tag aria-hidden />}
          <span className={block ? "t" : ""}>{currentText}</span>
          <ChevronDown aria-hidden />
        </button>
      )}
    >
      {(close) => {
        const pick = (v: LabelValue) => {
          close();
          onPick(v);
        };
        return (
          <>
            {profiles.map((p) => (
              <button key={p.id} type="button" className="menu-item" disabled={!p.tag} onClick={() => pick(p.id)}>
                <span className="menu-text">
                  <span><Tag className="ic-inl" aria-hidden /> {p.tag || "(chưa đặt nhãn)"}</span>
                  <span className="menu-sub">
                    {p.name} · {p.sendMode === "auto" ? "Tự gửi" : "Soạn nháp"}
                  </span>
                </span>
              </button>
            ))}
            <button type="button" className="menu-item" onClick={() => pick("off")}>
              <span className="menu-text">
                <span><Ban className="ic-inl" aria-hidden /> {offTag}</span>
                <span className="menu-sub">Trợ lý không trả lời hội thoại này</span>
              </span>
            </button>
            {allowClear && (
              <>
                <div className="menu-sep" />
                <button type="button" className="menu-item" onClick={() => pick(null)}>
                  <span className="menu-text">Gỡ nhãn trợ lý</span>
                </button>
              </>
            )}
          </>
        );
      }}
    </Popover>
  );
}

function Thread({
  conversation,
  profiles,
  offTag,
  canSend,
  now,
  onChanged,
  onBack,
  onInfo,
  onAssign,
}: {
  conversation: Conversation;
  profiles: Profile[];
  offTag: string;
  canSend: boolean;
  now: number;
  onChanged: () => void;
  onBack: () => void;
  onInfo: () => void;
  onAssign: (v: LabelValue) => Promise<void>;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const id = conversation.thread_id;
  const bot = conversation.bot;

  const load = useCallback(() => {
    api<{ messages: Message[] }>(`/api/zalo/conversations/${encodeURIComponent(id)}/messages`)
      .then((r) => setMessages(r.messages))
      .catch(() => undefined);
  }, [id]);
  usePolling(load, 3000);

  const count = messages.length;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [count]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/zalo/conversations/${encodeURIComponent(id)}/send`, { body: { text } });
      setText("");
      load();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const profile = bot.kind === "profile" ? profiles.find((p) => p.id === bot.profileId) : undefined;
  const sub =
    bot.kind === "profile"
      ? <><Tag className="ic-inl" aria-hidden /> {profile?.tag || bot.name} · {bot.name} · {profile?.sendMode === "auto" ? "Tự gửi" : "Soạn nháp"}</>
      : bot.kind === "off"
        ? <><Ban className="ic-inl" aria-hidden /> {offTag} · trợ lý không trả lời</>
        : "Chưa gắn nhãn · trợ lý im";
  const callAs = conversation.thread_type === "user" ? ` · gọi là ${CALL[conversation.gender] ?? "bạn"}` : "";

  return (
    <div className="ib-thread">
      <div className="ib-thread-head">
        <button type="button" className="ghost ib-back" onClick={onBack} aria-label="Về danh sách">
          <ArrowLeft aria-hidden />
        </button>
        <Avatar name={displayName(conversation)} group={conversation.thread_type === "group"} small />
        <div className="ib-thread-title">
          <div className="n">{displayName(conversation)}</div>
          <div className="s">{sub}{callAs}</div>
        </div>
        <button type="button" className="icon-only ib-info-btn" onClick={onInfo} aria-label="Nhãn, lịch gửi, thông tin khách" title="Nhãn, lịch gửi, thông tin khách">
          <Info aria-hidden />
        </button>
      </div>
      <div className="ib-messages page-bg">
        {messages.map((m) => (
          <div key={m.id} className={m.direction === "out" ? "msg me" : "msg"}>
            <div className="msg-bubble">
              {conversation.thread_type === "group" && m.direction === "in" && m.sender_name && <div className="msg-sender">{m.sender_name}</div>}
              {m.quote && (
                <div className="msg-quote">
                  {m.quote.from && <strong>{m.quote.from}</strong>}
                  <span>{m.quote.text}</span>
                </div>
              )}
              {m.attachment ? <AttachmentView id={m.id} a={m.attachment} /> : (m.text ?? <em title={m.kind}>{kindText(m.kind)}</em>)}
              <div className="msg-meta">
                {m.kind === "scheduled" ? "Lịch hẹn · " : m.source === "ai" ? "Trợ lý · " : m.source === "owner" ? `${m.actor || "Bạn"} · ` : m.actor ? `Trợ lý, ${m.actor} duyệt · ` : ""}
                {shortTime(m.created_at)}
              </div>
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="ib-compose surface">
        {conversation.waitingHuman && (
          <div className="task-card">
            <div className="task-head">
              <Hand aria-hidden />
              Chờ người thật ·{" "}
              <span className="badge" data-level="high">
                chờ {waitText(now - conversation.last_message_at)}
              </span>
              {conversation.handoff_reason && <span className="push">{conversation.handoff_reason}</span>}
            </div>
            <p className="small muted">
              Trợ lý không trả lời hội thoại này tới {timeAndDay(conversation.handoff_until)}. Bạn trả lời khách ở ô bên dưới, hoặc bấm nút để trợ lý trả lời luôn tin
              khách vừa nhắn (bỏ qua tin thoại, video trợ lý chưa nghe được).
            </p>
            <div className="task-actions">
              <button
                type="button"
                onClick={() => api(`/api/zalo/conversations/${encodeURIComponent(id)}/resume`, { body: { answerNow: true } }).then(onChanged)}
              >
                Cho trợ lý trả lời tiếp
              </button>
            </div>
          </div>
        )}
        {conversation.ownerUntil > now && !conversation.waitingHuman && conversation.bot.kind === "profile" && (
          <OwnerTakeoverCard threadId={id} until={conversation.ownerUntil} isGroup={conversation.thread_type === "group"} onChanged={() => (load(), onChanged())} />
        )}
        {conversation.waitingReplySince > 0 && conversation.pendingDrafts === 0 && !conversation.waitingHuman && (
          <WaitingCard conversation={conversation} profiles={profiles} now={now} onChanged={() => (load(), onChanged())} onAssign={onAssign} />
        )}
        <DraftList threadId={id} canSend={canSend} now={now} onSent={() => (load(), onChanged())} pollKey={count} />
        {error && <div className="notice bad small">{error}</div>}
        <form className="compose-row" onSubmit={send}>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={canSend ? "Nhắn với tư cách chủ tài khoản…" : "Không nhắn được: Zalo chưa kết nối, hoặc bạn chỉ được xem nick này"}
            disabled={!canSend}
            aria-label="Tin nhắn"
          />
          <button type="submit" disabled={!canSend || busy || !text.trim()}>
            {busy ? "Đang gửi…" : "Gửi"}
          </button>
        </form>
      </div>
    </div>
  );
}

const fileSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Ảnh / file khách gửi trong bong bóng tin: ảnh hiện nhỏ (bấm mở to), file hiện tên + cỡ + trợ lý đã đọc được chưa. */
function AttachmentView({ id, a }: { id: number; a: NonNullable<Message["attachment"]> }) {
  const url = `/api/zalo/messages/${id}/file?account=${getCurrentAccount() ?? ""}`;
  if (a.kind === "image") {
    if (!a.hasFile) return <em className="msg-att-note">[Ảnh] {a.error ? `· trợ lý không xem được: ${a.error}` : ""}</em>;
    return (
      <a href={url} target="_blank" rel="noreferrer" className="msg-img" title="Mở ảnh cỡ lớn">
        <img src={url} alt="Ảnh khách gửi" loading="lazy" />
      </a>
    );
  }
  return (
    <span className="msg-file">
      <FileText aria-hidden />
      <span className="msg-file-main">
        {a.hasFile ? (
          <a href={url} className="msg-file-name">
            {a.name || "Tệp"}
          </a>
        ) : (
          <span className="msg-file-name">{a.name || "Tệp"}</span>
        )}
        <span className="msg-att-note">
          {a.size ? `${fileSize(a.size)} · ` : ""}
          {a.hasText ? "trợ lý đã đọc nội dung" : a.error ? `trợ lý chưa đọc được: ${a.error}` : "trợ lý chưa đọc được"}
        </span>
      </span>
    </span>
  );
}

/** Tính cách dùng được cho chat riêng (có nhãn Zalo). */
const privateProfiles = (profiles: Profile[]) => profiles.filter((p) => p.tag && p.applies !== "group");

/**
 * Khách nhắn mà chưa ai trả lời quá 30 phút: nhờ trợ lý soạn nháp (chọn tính cách nếu khách chưa có nhãn),
 * gắn nhãn trợ lý gợi ý, hoặc đánh dấu không cần trả lời.
 */
function WaitingCard({
  conversation,
  profiles,
  now,
  onChanged,
  onAssign,
}: {
  conversation: Conversation;
  profiles: Profile[];
  now: number;
  onChanged: () => void;
  onAssign: (v: LabelValue) => Promise<void>;
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const id = encodeURIComponent(conversation.thread_id);
  const waited = now - conversation.waitingReplySince;
  const bot = conversation.bot;
  const sug = conversation.suggestion ? profiles.find((p) => p.id === conversation.suggestion!.profileId) : undefined;
  const usable = privateProfiles(profiles);
  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what);
    setError("");
    try {
      await fn();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  };
  const draft = (profileId: number) => run("draft", () => api(`/api/zalo/conversations/${id}/ai-draft`, { body: { profileId } }));
  const labelAndDraft = (profileId: number) =>
    run("label", async () => {
      await onAssign(profileId);
      await api(`/api/zalo/conversations/${id}/ai-draft`, { body: { profileId } });
    });
  return (
    <div className="task-card wait-card">
      <div className="task-head">
        <Clock aria-hidden />
        Khách đang chờ trả lời ·{" "}
        <span className="badge" data-level={waitLevel(waited) || undefined}>
          chờ {waitText(waited)}
        </span>
      </div>
      <p className="small">
        {bot.kind === "profile" ? (
          `Trợ lý ${bot.name} chưa trả lời tin này (AI lỗi, hoặc thấy nên để bạn). Nhờ trợ lý soạn lại, hoặc bạn tự trả lời bên dưới.`
        ) : sug ? (
          <>
            Trợ lý gợi ý gắn nhãn <b><Tag className="ic-inl" aria-hidden /> {sug.tag}</b> ({sug.name})
            {conversation.suggestion!.reason ? `: ${conversation.suggestion!.reason}` : ""}. Gắn rồi thì trợ lý lo luôn các tin sau.
          </>
        ) : (
          "Khách chưa có nhãn trợ lý nên trợ lý chưa trả lời. Nhờ trợ lý soạn một lần, hoặc gắn nhãn để trợ lý lo luôn."
        )}
      </p>
      <div className="task-actions">
        {bot.kind === "profile" ? (
          <button type="button" className="primary" disabled={!!busy} onClick={() => draft(bot.profileId)}>
            {busy === "draft" ? "Đang soạn…" : "Nhờ trợ lý soạn"}
          </button>
        ) : sug ? (
          <>
            <button type="button" className="primary" disabled={!!busy} onClick={() => labelAndDraft(sug.id)}>
              {busy === "label" ? "Đang gắn nhãn, soạn…" : <>Gắn <Tag className="ic-inl" aria-hidden /> {sug.tag} và soạn</>}
            </button>
            <button type="button" disabled={!!busy} onClick={() => draft(sug.id)}>
              {busy === "draft" ? "Đang soạn…" : "Chỉ soạn lần này"}
            </button>
          </>
        ) : usable.length ? (
          <Popover
            trigger={({ toggle }) => (
              <button type="button" className="primary" disabled={!!busy} onClick={toggle}>
                {busy === "draft" ? "Đang soạn…" : "Nhờ trợ lý soạn"}
                <ChevronDown aria-hidden />
              </button>
            )}
          >
            {(close) => (
              <>
                <div className="menu-title">Soạn theo tính cách</div>
                {usable.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      close();
                      void draft(p.id);
                    }}
                  >
                    <span className="menu-text">
                      <span>{p.name}</span>
                      <span className="menu-sub">Chỉ soạn nháp lần này, chưa gắn nhãn <Tag className="ic-inl" aria-hidden /> {p.tag}</span>
                    </span>
                  </button>
                ))}
              </>
            )}
          </Popover>
        ) : (
          <span className="muted small">Chưa có tính cách nào có nhãn Zalo để trợ lý soạn.</span>
        )}
        <button type="button" className="ghost" disabled={!!busy} onClick={() => run("ok", () => api(`/api/zalo/conversations/${id}/no-reply`, { method: "POST" }))}>
          Không cần trả lời
        </button>
      </div>
      {error && <div className="notice bad small">{error}</div>}
    </div>
  );
}

/** Cột thông tin: trợ lý gợi ý gắn nhãn cho khách chưa có nhãn. */
function LabelSuggestion({
  conversation,
  profiles,
  onAssign,
  onChanged,
}: {
  conversation: Conversation;
  profiles: Profile[];
  onAssign: (v: LabelValue) => Promise<void>;
  onChanged: () => void;
}) {
  const sug = conversation.suggestion!;
  const p = profiles.find((x) => x.id === sug.profileId);
  if (!p) return null;
  const id = encodeURIComponent(conversation.thread_id);
  return (
    <div className="sug-box">
      <div className="sug-head">
        <Sparkles aria-hidden />
        <span>
          Gợi ý: <b><Tag className="ic-inl" aria-hidden /> {p.tag}</b> ({p.name})
        </span>
      </div>
      {sug.reason && <p className="info-hint">{sug.reason}</p>}
      <div className="sug-actions">
        <button type="button" className="small-btn" onClick={() => void onAssign(p.id)}>
          Gắn nhãn
        </button>
        <button type="button" className="small-btn ghost" onClick={() => api(`/api/zalo/conversations/${id}/suggestion/dismiss`, { method: "POST" }).then(onChanged)}>
          Bỏ qua
        </button>
      </div>
    </div>
  );
}

/** Nhóm: bật trợ lý tự trả lời câu hỏi (không cần tag). Mặc định chỉ trả lời khi được tag hoặc trả lời vào tin của trợ lý. */
function GroupAuto({ threadId, on, hasBot, onChanged }: { threadId: string; on: boolean; hasBot: boolean; onChanged: (v: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toggle = async (v: boolean) => {
    setBusy(true);
    setError("");
    try {
      await api(`/api/zalo/conversations/${encodeURIComponent(threadId)}/group-auto`, { method: "PUT", body: { on: v } });
      onChanged(v);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="group-auto">
      <label className="inline check">
        <input type="checkbox" checked={on} disabled={busy} onChange={(e) => toggle(e.target.checked)} /> Tự trả lời câu hỏi trong nhóm
      </label>
      <p className="info-hint">
        {on
          ? "Trợ lý đọc mọi tin, chỉ trả lời câu hỏi chung mà tài liệu trả lời được. Chuyện trò, câu hỏi dành cho người khác hay chuyện tiền thì im lặng."
          : "Đang tắt: trợ lý chỉ trả lời khi được tag, được trả lời vào tin, hoặc gọi bằng từ gọi (đặt ở trang Nhóm Zalo)."}
      </p>
      {on && !hasBot && <div className="notice warn small">Nhóm chưa gắn nhãn tính cách nên trợ lý chưa trả lời. Gắn nhãn ở ô trên.</div>}
      {error && <div className="notice bad small">{error}</div>}
    </div>
  );
}

/** Nháp AI soạn chờ chủ duyệt: sửa thoải mái rồi Gửi, hoặc Bỏ. */
function DraftList({ threadId, canSend, now, onSent, pollKey }: { threadId: string; canSend: boolean; now: number; onSent: () => void; pollKey: number }) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    api<{ drafts: Draft[] }>(`/api/drafts?thread=${encodeURIComponent(threadId)}`)
      .then((r) => setDrafts(r.drafts))
      .catch(() => undefined);
  }, [threadId]);
  usePolling(load, 4000);
  useEffect(() => {
    load();
  }, [pollKey, load]);

  const act = async (d: Draft, kind: "send" | "discard") => {
    setBusy(d.id);
    setError("");
    try {
      await api(`/api/drafts/${d.id}/${kind}`, { body: kind === "send" ? { text: edits[d.id] ?? d.text } : {} });
      load();
      onSent();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  // Phím tắt nháp: Ctrl+Enter gửi nháp đầu (cả khi đang sửa trong ô nháp), E tới ô sửa nháp đầu.
  // Gửi tin cho khách cần hai phím cùng lúc, tránh lỡ tay.
  const firstBox = useRef<HTMLTextAreaElement>(null);
  const actRef = useRef(act);
  actRef.current = act;
  const first = drafts[0];
  useEffect(() => {
    if (!first) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector(".modal")) return;
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        const inOtherField = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target !== firstBox.current;
        if (inOtherField || !canSend || busy !== null) return;
        e.preventDefault();
        void actRef.current(first, "send");
      } else if ((e.key === "e" || e.key === "E") && !e.ctrlKey && shortcutAllowed(e)) {
        e.preventDefault();
        firstBox.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [first, canSend, busy]);

  if (!drafts.length) return null;
  return (
    <>
      {drafts.map((d, i) => {
        const waited = now - d.createdAt;
        const level = waitLevel(waited);
        return (
          <div key={d.id} className={d.origin === "care" || d.origin === "schedule" ? "task-card care-draft" : "task-card"}>
            <div className="task-head">
              {d.origin === "care" ? <HeartHandshake aria-hidden /> : d.origin === "schedule" ? <CalendarClock aria-hidden /> : <PencilLine aria-hidden />}
              {d.origin === "care" ? "Tin chăm sóc chủ động" : d.origin === "schedule" ? "Tin lịch gửi do AI soạn" : "Trợ lý soạn nháp"}
              {d.sendOpts?.mentionAll && " · @All"}
              {d.sendOpts?.urgency === 1 && " · Quan trọng"}
              {d.sendOpts?.urgency === 2 && " · Khẩn cấp"} ·{" "}
              <span className={level ? "badge" : "badge task"} data-level={level || undefined}>
                chờ {waitText(waited)}
              </span>
              {d.handoff && <span className="push">AI đề nghị chuyển cho bạn</span>}
            </div>
            <textarea
              ref={i === 0 ? firstBox : undefined}
              rows={3}
              value={edits[d.id] ?? d.text}
              onChange={(e) => setEdits((m) => ({ ...m, [d.id]: e.target.value }))}
              aria-label="Nội dung nháp"
              aria-keyshortcuts={i === 0 ? "E" : undefined}
            />
            <div className="task-actions">
              <button type="button" className="primary" disabled={!canSend || busy === d.id} onClick={() => act(d, "send")}>
                {busy === d.id ? "Đang gửi…" : "Gửi"}
              </button>
              <button type="button" className="ghost" disabled={busy === d.id} onClick={() => act(d, "discard")}>
                Bỏ nháp
              </button>
              {!canSend && <span className="muted small">Zalo chưa kết nối</span>}
              {canSend && i === 0 && (
                <span className="muted small kbd-hint">
                  <kbd>Ctrl</kbd> + <kbd>Enter</kbd> gửi · <kbd>E</kbd> sửa
                </span>
              )}
            </div>
          </div>
        );
      })}
      {error && <div className="notice bad small">{error}</div>}
    </>
  );
}

/** Cột Khách: cách gọi khách (anh / chị / bạn). Mặc định theo hồ sơ Zalo; bạn sửa thì giữ mãi. */
function CallAs({
  conversation,
  onChanged,
}: {
  conversation: Conversation;
  onChanged: (gender: Conversation["gender"], source: Conversation["genderSource"]) => void;
}) {
  const [error, setError] = useState("");
  const pick = async (gender: "nam" | "nu" | "" | "auto") => {
    setError("");
    try {
      const r = await api<{ gender: Conversation["gender"]; source: Conversation["genderSource"] }>(
        `/api/contacts/${encodeURIComponent(conversation.thread_id)}`,
        { method: "PUT", body: { gender } },
      );
      onChanged(r.gender, r.source);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const current = CALL[conversation.gender] ?? "bạn";
  return (
    <div className="info-sec">
      <div className="info-title">Gọi là</div>
      <Popover
        trigger={({ toggle }) => (
          <button type="button" className="label-btn" onClick={toggle}>
            <UserRound aria-hidden />
            <span className="t">{current[0]!.toLocaleUpperCase("vi") + current.slice(1)}</span>
            <ChevronDown aria-hidden />
          </button>
        )}
      >
        {(close) => (
          <>
            {(
              [
                ["nam", "Anh", "Khách là nam"],
                ["nu", "Chị", "Khách là nữ"],
                ["", "Bạn", "Chưa rõ giới tính"],
              ] as const
            ).map(([g, label, hint]) => (
              <button
                key={label}
                type="button"
                role="menuitemradio"
                aria-checked={conversation.gender === g}
                className="menu-item"
                onClick={() => {
                  close();
                  void pick(g);
                }}
              >
                <span className="menu-text">
                  <span>{label}</span>
                  <span className="menu-sub">{hint}</span>
                </span>
                {conversation.gender === g && <Check className="check" aria-hidden />}
              </button>
            ))}
            {conversation.genderSource === "chu" && (
              <>
                <div className="menu-sep" />
                <button
                  type="button"
                  className="menu-item"
                  onClick={() => {
                    close();
                    void pick("auto");
                  }}
                >
                  <span className="menu-text">Theo hồ sơ Zalo</span>
                </button>
              </>
            )}
          </>
        )}
      </Popover>
      <p className="info-hint">
        {conversation.genderSource === "chu"
          ? "Bạn đã chọn tay. Trợ lý, tin chào và lịch gửi đều gọi khách theo cách này."
          : conversation.gender
            ? "Theo giới tính trong hồ sơ Zalo của khách. Sai thì chọn lại."
            : "Hồ sơ Zalo chưa cho biết giới tính nên gọi là bạn. Biết rồi thì chọn lại."}
      </p>
      {error && <div className="notice bad small">{error}</div>}
    </div>
  );
}

/**
 * Bạn vừa nhắn tay nên trợ lý đang nhường hội thoại này. Nhiều khi bạn chỉ chen một tin: bấm để trợ lý trả lời tiếp ngay,
 * không phải chờ hết giờ nhường. Tin cuối là của khách thì trợ lý trả lời luôn tin đó.
 */
function OwnerTakeoverCard({ threadId, until, isGroup, onChanged }: { threadId: string; until: number; isGroup: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const resume = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/api/zalo/conversations/${encodeURIComponent(threadId)}/resume`, { body: { answerNow: true } });
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="task-card">
      <div className="task-head">
        <Hand aria-hidden />
        Bạn đang trả lời {isGroup ? "trong nhóm" : "khách"} · trợ lý nhường tới {timeAndDay(until)}
      </div>
      <p className="small muted">
        Trợ lý tạm im vì bạn vừa nhắn tay. Nếu bạn chỉ chen một tin, bấm nút để trợ lý trả lời tiếp ngay. Khách vừa nhắn mà chưa ai trả lời thì trợ lý trả lời luôn tin đó.
      </p>
      {error && <div className="notice bad small">{error}</div>}
      <div className="task-actions">
        <button type="button" className="primary" onClick={resume} disabled={busy}>
          {busy ? "Đang bật lại…" : "Cho trợ lý trả lời tiếp"}
        </button>
      </div>
    </div>
  );
}
