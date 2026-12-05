import fs from "node:fs";
import { DEFAULT_CALL_WORDS } from "../core/replyPolicy.js";
import { limitsKey, normalizeLimits } from "../core/sendLimits.js";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import fastifyCookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import { Auth, LoginLimiter } from "./auth.js";
import type { DB } from "./db.js";
import { Settings } from "./settings.js";
import type { SecretBox } from "./secrets.js";
import os from "node:os";
import path from "node:path";
import { AccountManager } from "../channels/zalo/accounts.js";
import { ProfileStore } from "../core/profiles.js";
import { ScheduleRunner } from "../scheduler/runner.js";
import { ScheduleStore } from "../scheduler/store.js";
import { registerAccountRoutes } from "./routes/zalo.js";
import { registerCareRoutes } from "./routes/care.js";
import { registerAssistRoutes } from "./routes/assist.js";
import { AssistService } from "../assist/service.js";
import { ConnectionWatch } from "./connectionWatch.js";
import { OwnerAlerts } from "./ownerAlerts.js";
import { AdminCommands, AdminStore } from "../admin/commands.js";
import { Reports } from "../admin/reports.js";
import { registerAdminRoutes } from "./routes/admin.js";
import { Agent } from "../agent/brain.js";
import { AgentStore } from "../agent/store.js";
import { registerAgentRoutes } from "./routes/agent.js";
import { MorningSuggester } from "../agent/morning.js";
import { TaskService } from "../tasks/service.js";
import { TaskStore } from "../tasks/store.js";
import { registerTaskRoutes } from "./routes/tasks.js";
import { registerLeadRoutes } from "./routes/leads.js";
import { LeadService } from "../lead/service.js";
import { OrgConnection } from "../org/connection.js";
import { OrgLogin, type OrgIdentity } from "../org/login.js";
import { Tunnel } from "../org/tunnel.js";
import { type Access, FULL_ACCESS, NO_ACCESS, decideAccess, hasPerm, needFor, permFor } from "../org/access.js";
import { hasMaskedPhone, maskPhones } from "../org/mask.js";
import { registerOrgRoutes } from "./routes/org.js";
import { registerCompanyRoutes } from "./routes/company.js";
import { CrmService, hashPhone, phonesIn } from "../crm/service.js";
import { ZaloMatcher } from "../crm/zaloMatch.js";
import { registerCrmRoutes } from "./routes/crm.js";
import { DEFAULT_RULES, type LeadRules } from "../mkt/connectors/pancake.js";
import { CareStore } from "../care/store.js";
import { CareService } from "../care/service.js";
import { InsightService } from "../insight/service.js";
import { InsightStore } from "../insight/store.js";
import { insightEnabledKey, insightLookbackKey, registerInsightRoutes } from "./routes/insight.js";
import { registerProfileRoutes } from "./routes/profiles.js";
import { registerAssistantRoutes } from "./routes/assistant.js";
import { AssistantStore } from "../core/assistantStore.js";
import { Replier } from "../core/replier.js";
import { checkLayerReminders } from "../core/layerReminder.js";
import { type ScheduleDeps, registerScheduleRoutes } from "./routes/schedules.js";
import type { Updater } from "./updates.js";
import { GroupTracker } from "../groups/tracker.js";
import { registerGroupRoutes } from "./routes/groups.js";
import { MKT_PUBLIC_PREFIX, registerMktRoutes } from "./routes/mkt.js";
import { MktStore } from "../mkt/store.js";
import { MktRunner } from "../mkt/runner.js";
import { registerFeedbackRoutes } from "./routes/feedback.js";
import {
  type EngineConfig,
  type EngineKind,
  EngineError,
  OPENAI_COMPATIBLE_PRESETS,
  checkEngine,
  createEngine,
} from "../engines/index.js";

const COOKIE = "cdn_sid";
const ENGINE_KEY = "engine";
const KINDS: EngineKind[] = ["claude-code", "codex", "openai-compatible", "anthropic-api"];

export interface AppDeps {
  db: DB;
  box: SecretBox;
  /** Thư mục dữ liệu (khoá Zalo, ảnh). Bỏ trống khi test: dùng thư mục tạm. */
  dataDir?: string;
  webDir?: string;
  secureCookies?: boolean;
  accounts?: AccountManager;
  profiles?: ProfileStore;
  schedules?: ScheduleDeps;
  /** Gom tin trước khi AI trả lời (ms). Test đặt 0. */
  replyBatchMs?: number;
  /** Bộ kiểm tra / cài bản mới. Không có thì các route cập nhật báo "không hỗ trợ". */
  updater?: Updater;
  /** Số bản hiện trong /api/status. */
  version?: string;
  /** Nơi nhận báo lỗi (Apps Script của Google Sheet). Không có thì nút báo lỗi báo "chưa đặt". */
  feedbackUrl?: string | null;
  /** Cho test thay fetch khi gửi báo lỗi. */
  feedbackFetch?: typeof fetch;
  /** Gọi API các nền tảng MKT (Facebook…). Test thay bằng fetch giả. */
  mktFetch?: typeof fetch;
  /** Bật mục MKT (chỉ máy NSG). Tắt thì không có route /api/mkt/* và không chạy lịch lấy số. */
  mkt?: boolean;
  /** Tạo client Supabase cho bản doanh nghiệp (test thay bằng client giả). */
  orgClient?: (url: string, anonKey: string) => import("@supabase/supabase-js").SupabaseClient;
  /** Cổng app đang nghe (cloudflared nối vào 127.0.0.1:cổng). */
  port?: number;
}

declare module "fastify" {
  interface FastifyRequest {
    /** org: đăng nhập bằng email công ty (nhân viên); không có = mật khẩu máy (chủ máy, toàn quyền). */
    user: { id: number; username: string; org?: OrgIdentity } | null;
    /** Quyền của người đang dùng trên các nick (đặt ở preHandler). */
    access: Access | null;
  }
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" }, bodyLimit: 1_000_000 });
  const auth = new Auth(deps.db);
  const settings = new Settings(deps.db, deps.box);
  const limiter = new LoginLimiter();
  const dataDir = deps.dataDir ?? path.join(os.tmpdir(), "tro-ly-cdn-test");
  const accounts = deps.accounts ?? new AccountManager(deps.db, settings, dataDir);
  const profiles = deps.profiles ?? new ProfileStore(deps.db);
  const schedules: ScheduleDeps = deps.schedules ?? (() => {
    const store = new ScheduleStore(deps.db, dataDir);
    return { store, runner: new ScheduleRunner(store, accounts) };
  })();

  await app.register(fastifyCookie);
  app.decorateRequest("user", null);
  app.decorateRequest("access", null);
  // Đăng nhập bằng email công ty (gắn sau khi tạo kết nối doanh nghiệp ở cuối hàm).
  let orgLogin: OrgLogin | null = null;

  // Yêu cầu đi qua Cloudflare Tunnel (mở từ xa): cloudflared gắn IP thật vào Cf-Connecting-Ip và chạy https.
  // App chỉ nghe 127.0.0.1 nên header này chỉ đến từ cloudflared (hoặc chính máy này).
  const remoteIp = (req: import("fastify").FastifyRequest) => {
    const h = req.headers["cf-connecting-ip"];
    return typeof h === "string" && h ? h : "";
  };
  /** Khoá chặn dò mật khẩu: theo IP thật khi qua tunnel (không thì mọi người ngoài chung một IP 127.0.0.1). */
  const who = (req: import("fastify").FastifyRequest) => remoteIp(req) || req.ip;
  let tunnel: Tunnel | null = null;
  const setSession = (reply: import("fastify").FastifyReply, token: string) =>
    reply.setCookie(COOKIE, token, {
      path: "/",
      httpOnly: true,
      sameSite: "strict",
      // Qua tunnel là https: cookie chỉ gửi qua https.
      secure: (deps.secureCookies ?? false) || Boolean(remoteIp(reply.request)) || reply.request.headers["x-forwarded-proto"] === "https",
      maxAge: 30 * 86_400,
    });

  const PUBLIC = new Set(["/api/status", "/api/setup", "/api/login"]);
  app.addHook("onRequest", async (req, reply) => {
    const local = auth.userForToken(req.cookies[COOKIE]);
    const viaOrg = local ? null : orgLogin?.identity(req.cookies[COOKIE]);
    req.user = local ?? (viaOrg ? { id: 0, username: viaOrg.email, org: viaOrg } : null);
    const url = req.url.split("?")[0];
    if (url.startsWith("/api/") && !PUBLIC.has(url) && !url.startsWith("/api/auth/") && !(deps.mkt && url.startsWith(MKT_PUBLIC_PREFIX)) && !req.user) {
      return reply.code(401).send({ error: "Cần đăng nhập" });
    }
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof EngineError) return reply.code(502).send({ error: err.message, hint: (err as EngineError).hint });
    const code = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (code === 500) app.log.error(err);
    return reply.code(code).send({ error: code === 500 ? "Lỗi máy chủ" : err.message });
  });

  // ---------- Tài khoản ----------
  app.get("/api/status", async (req) => ({
    hasAdmin: auth.hasAdmin(),
    user: req.user
      ? {
          username: req.user.username,
          kind: req.user.org ? "org" : "local",
          name: req.user.org?.name ?? req.user.username,
          email: req.user.org?.email ?? "",
          orgName: req.user.org ? (org.info()?.orgName ?? "") : "",
          // Chủ máy: mật khẩu máy, hoặc email của người đã nối máy vào công ty.
          owner: !req.user.org || (orgLogin?.isDeviceOwner(req.user.org.userId) ?? false),
          // Vai trong công ty (owner / manager / sales; "" khi đăng nhập bằng mật khẩu máy).
          role: req.access?.role ?? "",
        }
      : null,
    // Màn đăng nhập hiện thêm "Đăng nhập bằng email công ty" khi máy đã nối công ty.
    orgLogin: orgLogin?.available() ? { orgName: org.info()?.orgName ?? "" } : null,
    version: deps.version ?? "",
    // Để màn đăng nhập chỉ đúng cách đặt lại mật khẩu cho máy này.
    platform: process.platform,
    installKind: deps.updater?.status().installKind ?? "folder",
    features: { mkt: !!deps.mkt },
  }));

  app.post<{ Body: { username?: string; password?: string } }>("/api/setup", async (req, reply) => {
    if (auth.hasAdmin()) return reply.code(409).send({ error: "Đã có tài khoản quản trị" });
    // Tạo tài khoản quản trị lần đầu chỉ làm trên chính máy, không qua đường mở từ xa.
    if (remoteIp(req)) return reply.code(403).send({ error: "Tạo tài khoản quản trị trên chính máy chạy app" });
    try {
      const id = auth.createAdmin(req.body?.username ?? "", req.body?.password ?? "");
      setSession(reply, auth.startSession(id));
      return { ok: true };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  app.post<{ Body: { username?: string; password?: string } }>("/api/login", async (req, reply) => {
    if (limiter.blocked(who(req))) {
      return reply.code(429).send({ error: "Sai mật khẩu quá nhiều lần, thử lại sau 15 phút" });
    }
    const token = auth.login(req.body?.username ?? "", req.body?.password ?? "");
    if (remoteIp(req)) tunnel?.recordLogin(`Mật khẩu máy (${req.body?.username ?? ""})`, remoteIp(req), Boolean(token));
    if (!token) {
      limiter.fail(who(req));
      return reply.code(401).send({ error: "Sai tên đăng nhập hoặc mật khẩu" });
    }
    limiter.reset(who(req));
    setSession(reply, token);
    return { ok: true };
  });

  // ---------- Đăng nhập bằng email công ty (nhân viên) ----------
  app.post<{ Body: { email?: string } }>("/api/auth/org/start", async (req, reply) => {
    if (limiter.blocked(who(req))) return reply.code(429).send({ error: "Thử quá nhiều lần, thử lại sau 15 phút" });
    try {
      await orgLogin!.begin(String(req.body?.email ?? ""));
    } catch (err) {
      limiter.fail(who(req));
      return reply.code(400).send({ error: (err as Error).message });
    }
    return { ok: true };
  });
  app.post<{ Body: { email?: string; token?: string } }>("/api/auth/org/verify", async (req, reply) => {
    if (limiter.blocked(who(req))) return reply.code(429).send({ error: "Thử quá nhiều lần, thử lại sau 15 phút" });
    try {
      const r = await orgLogin!.verify(String(req.body?.email ?? ""), String(req.body?.token ?? ""));
      if (remoteIp(req)) tunnel?.recordLogin(r.identity.email, remoteIp(req), true);
      limiter.reset(who(req));
      setSession(reply, r.token);
      return { ok: true, name: r.identity.name };
    } catch (err) {
      limiter.fail(who(req));
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  // Người mới vào công ty ngay trên máy này (máy dùng chung): mã kết nối quản lý gửi + email → mã 6 số → vào luôn.
  app.post<{ Body: { code?: string; email?: string } }>("/api/auth/org/join/start", async (req, reply) => {
    if (limiter.blocked(who(req))) return reply.code(429).send({ error: "Thử quá nhiều lần, thử lại sau 15 phút" });
    try {
      return { ok: true, ...(await orgLogin!.beginJoin(String(req.body?.code ?? ""), String(req.body?.email ?? ""))) };
    } catch (err) {
      limiter.fail(who(req));
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
  app.post<{ Body: { email?: string; token?: string; displayName?: string } }>("/api/auth/org/join/verify", async (req, reply) => {
    if (limiter.blocked(who(req))) return reply.code(429).send({ error: "Thử quá nhiều lần, thử lại sau 15 phút" });
    try {
      const r = await orgLogin!.verifyJoin(String(req.body?.email ?? ""), String(req.body?.token ?? ""), String(req.body?.displayName ?? ""));
      if (remoteIp(req)) tunnel?.recordLogin(r.identity.email, remoteIp(req), true);
      limiter.reset(who(req));
      setSession(reply, r.token);
      return { ok: true, name: r.identity.name };
    } catch (err) {
      limiter.fail(who(req));
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  app.post("/api/logout", async (req, reply) => {
    auth.logout(req.cookies[COOKIE]);
    orgLogin?.logout(req.cookies[COOKIE]);
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });

  // ---------- Mô hình AI ----------
  const loadEngine = (): EngineConfig | undefined => settings.getSecret<EngineConfig>(ENGINE_KEY);

  /** Gộp cấu hình mới với cái đã lưu: ô API key để trống nghĩa là giữ key cũ. */
  const mergeEngine = (incoming: Partial<EngineConfig>): EngineConfig => {
    if (!incoming.kind || !KINDS.includes(incoming.kind)) {
      throw Object.assign(new Error("Chọn một loại mô hình hợp lệ"), { statusCode: 400 });
    }
    const saved = loadEngine();
    const keepKey = !incoming.apiKey && saved?.kind === incoming.kind ? saved.apiKey : undefined;
    return {
      kind: incoming.kind,
      model: clean(incoming.model),
      baseUrl: clean(incoming.baseUrl),
      cliPath: clean(incoming.cliPath),
      apiKey: clean(incoming.apiKey) ?? keepKey,
    };
  };

  app.get("/api/engine", async () => {
    const cfg = loadEngine();
    return {
      config: cfg ? { ...cfg, apiKey: undefined, hasApiKey: Boolean(cfg.apiKey) } : null,
      presets: OPENAI_COMPATIBLE_PRESETS,
    };
  });

  app.put<{ Body: Partial<EngineConfig> }>("/api/engine", async (req) => {
    settings.setSecret(ENGINE_KEY, mergeEngine(req.body ?? {}));
    return { ok: true };
  });

  app.post<{ Body: Partial<EngineConfig> }>("/api/engine/check", async (req) => {
    return checkEngine(mergeEngine(req.body ?? {}));
  });

  // ---------- Tài khoản Zalo, tính cách, lịch ----------
  const engineOrNull = () => {
    const cfg = loadEngine();
    return cfg ? createEngine(cfg) : null;
  };
  const assistant = new AssistantStore(deps.db);
  const replier = new Replier(profiles, assistant, (id) => accounts.replierAccount(id), engineOrNull, {
    batchMs: deps.replyBatchMs,
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  accounts.setReplier(replier);
  // Nhắc giữ tầng 3 luôn mới: kiểm mỗi giờ (không chạy khi test).
  const reminderTimer = deps.dataDir ? setInterval(() => checkLayerReminders(deps.db, assistant), 3_600_000) : null;
  if (deps.dataDir) setTimeout(() => checkLayerReminders(deps.db, assistant), 30_000).unref();
  app.addHook("onClose", async () => {
    replier.dispose();
    if (reminderTimer) clearInterval(reminderTimer);
  });

  // ---------- Chăm sóc khách chủ động ----------
  const careStore = new CareStore(deps.db);
  const care = new CareService({
    store: careStore,
    assistant,
    profiles,
    account: (id) => accounts.replierAccount(id),
    accountIds: () => accounts.list().map((a) => a.id),
    engine: engineOrNull,
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  replier.onDraftSent = (d) => care.onDraftSent(d);

  // ---------- Lịch gửi do AI soạn: mỗi lượt AI viết tin mới theo chủ đề ----------
  schedules.runner.setComposer({
    compose: async (s, previous) => {
      const engine = engineOrNull();
      if (!engine) throw new Error("Chưa chọn mô hình AI (Cài đặt → Mô hình AI)");
      const list = profiles.list(s.accountId);
      const p = list.find((x) => x.id === s.aiProfileId) ?? list[0];
      const base = p ? profiles.compose(p.id) : "Bạn là trợ lý nhắn tin Zalo, nói tiếng Việt tự nhiên.";
      const raw = await engine.generate({ system: base + scheduleComposeRules(s, previous), messages: [{ role: "user", content: s.aiBrief }] });
      return cleanComposed(raw);
    },
    draft: async (s, t, raw) => {
      if (t.threadType === "members") throw new Error("Nhắn riêng thành viên nhóm không soạn nháp chờ duyệt");
      const type = t.threadType;
      const svc = accounts.get(s.accountId);
      const text = await svc.personalize({ ...t, threadType: type === "group" ? "group" : "user" }, raw);
      svc.inbox.ensureConversation(t.threadId, type === "group" ? "group" : "user", t.name || undefined);
      assistant.addScheduleDraft(s.accountId, t.threadId, s.aiProfileId, text, s.id, { mentionAll: s.mentionAll, urgency: s.urgency });
      assistant.notify(s.accountId, "draft", `AI đã soạn tin lịch "${s.title || "không tên"}" cho ${t.name || "một hội thoại"}, chờ bạn duyệt.`, t.threadId);
    },
  });
  if (deps.dataDir) care.start();
  app.addHook("onClose", async () => care.stop());
  registerCareRoutes(app, { store: careStore, service: care, accounts, profiles });

  // ---------- Insight khách hàng: ghi ý khách chia sẻ (câu nguyên văn), gom chủ đề, đánh giá của AI, xuất PDF / Excel ----------
  const insightStore = new InsightStore(deps.db);
  const insight = new InsightService({
    store: insightStore,
    account: (id) => accounts.replierAccount(id),
    accountIds: () => accounts.list().map((a) => a.id),
    engine: engineOrNull,
    enabled: (id) => settings.get<boolean>(insightEnabledKey(id)) ?? true,
    lookbackDays: (id) => settings.get<number>(insightLookbackKey(id)) ?? 30,
    excluded: (id, thread) => admins.isAdmin(id, thread) || admins.cloudThread(id) === thread,
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  if (deps.dataDir) insight.start();
  app.addHook("onClose", async () => insight.stop());
  registerInsightRoutes(app, { store: insightStore, service: insight, accounts, care: careStore, settings });

  // ---------- Khách chờ lâu, gợi ý gắn nhãn, học hỏi đáp từ chủ, canh kết nối Zalo ----------
  const assist = new AssistService({
    db: deps.db,
    isAdmin: (id, u) => admins.isAdmin(id, u),
    assistant,
    profiles,
    account: (id) => accounts.replierAccount(id),
    accountIds: () => accounts.list().map((a) => a.id),
    engine: engineOrNull,
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  const watch = new ConnectionWatch(accounts, assistant);
  // Admin ra lệnh qua Zalo và báo cáo định kỳ cho admin.
  const admins = new AdminStore(deps.db);
  const reports = new Reports({
    db: deps.db,
    assistant,
    accountIds: () => accounts.list().map((a) => a.id),
    account: (id) => accounts.replierAccount(id),
    adminIds: (id) => admins.ids(id),
    selfThread: (id) => admins.cloudThread(id),
    careDue: (id, now) => careStore.dueToday(id, now),
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  // Báo chủ qua Zalo "Cloud của tôi": khách cần người thật, nháp chờ lâu, tóm tắt cuối ngày.
  const ownerAlerts = new OwnerAlerts({
    db: deps.db,
    assistant,
    accountIds: () => accounts.list().map((a) => a.id),
    account: (id) => accounts.replierAccount(id),
    careDue: (id, now) => careStore.dueToday(id, now),
    selfThread: (id) => admins.cloudThread(id),
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  replier.alertOwner = (id, text) => ownerAlerts.alert(id, text);
  replier.callWords = (id) => settings.get<string[]>(`group.callWords.${id}`) ?? DEFAULT_CALL_WORDS;
  replier.limits = (id) => normalizeLimits(settings.get(limitsKey(id)));
  // Trả lời khách có nhớ hồ sơ chăm sóc (giai đoạn, thông tin, đã trao đổi, nhu cầu).
  // Tra khách trong Pancake CRM (cần đã nối Pancake ở mục MKT): gắn ở khối MKT bên dưới.
  let crm: CrmService | null = null;
  let zaloMatcher: ZaloMatcher | null = null;
  replier.customerNote = (id, threadId) => {
    const p = careStore.get(id, threadId);
    const care = p
      ? [
          p.stage && `Giai đoạn: ${p.stage}`,
          p.facts && `Thông tin khách:\n${p.facts}`,
          p.summary && `Đã trao đổi:\n${p.summary}`,
          p.needs && `Nhu cầu, vướng mắc:\n${p.needs}`,
        ]
          .filter(Boolean)
          .join("\n")
      : "";
    let fromCrm = "";
    try {
      const svc = accounts.get(id);
      fromCrm = crm?.note(id, threadId, svc.inbox, svc.contacts.phone(threadId)) ?? "";
    } catch {
      /* tài khoản vừa xoá */
    }
    return [care, fromCrm].filter(Boolean).join("\n\n");
  };
  if (deps.dataDir) {
    assist.start();
    watch.start();
    ownerAlerts.start();
    reports.start();
  }
  app.addHook("onClose", async () => {
    assist.stop();
    watch.stop();
    ownerAlerts.stop();
    reports.stop();
  });
  registerAssistRoutes(app, { accounts, assist, replier, profiles, assistant, ownerAlerts });

  // Chấm điểm tiềm năng khách: tín hiệu tự nhận (Insight, từ khoá, lượt trả lời) + tick tay; báo khi khách lên Sẵn sàng mua.
  const leads = new LeadService({
    db: deps.db,
    accountIds: () => accounts.list().map((a) => a.id),
    getSetting: (k) => settings.get(k),
    setSetting: (k, v) => settings.set(k, v),
    onHot: (id, threadId, text) => {
      assistant.notify(id, "lead", text, threadId);
      ownerAlerts.alert(id, text);
    },
    zalo: {
      connected: (id) => accounts.replierAccount(id)?.isConnected() ?? false,
      setLabel: async (id, threadId, target, exclusive) => {
        const acc = accounts.replierAccount(id);
        if (!acc) throw new Error("nick không còn");
        await acc.setLabel(threadId, "user", target, exclusive);
      },
      profileTags: (id) => profiles.list(id).map((p) => p.tag),
    },
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  if (deps.dataDir) leads.start();
  app.addHook("onClose", async () => leads.stop());
  registerAccountRoutes(app, accounts, profiles, assistant, schedules.store, careStore, (id, u) => admins.isAdmin(id, u), settings, leads);
  registerLeadRoutes(app, leads);
  // Phân quyền theo nick khi nhân viên đăng nhập bằng email công ty (sau khi đã biết req.accountId ở trên).
  const sharedIds = () =>
    new Set((deps.db.prepare("SELECT id FROM accounts WHERE org_shared = 1").all() as { id: number }[]).map((r) => r.id));
  app.addHook("preHandler", async (req, reply) => {
    const url = req.url.split("?")[0]!;
    if (!url.startsWith("/api/")) return;
    if (!req.user?.org) {
      req.access = FULL_ACCESS;
      return;
    }
    const got = orgLogin ? await orgLogin.access(req.cookies[COOKIE]!) : NO_ACCESS;
    // Nick chủ máy đã tắt "thuộc công ty" thì không ai khác vào được, dù Supabase chưa kịp cập nhật.
    const shared = sharedIds();
    const access = got.owner ? got : { ...got, levels: new Map([...got.levels].filter(([id]) => shared.has(id))) };
    req.access = access;
    if (!access.owner && !access.levels.has(req.accountId)) {
      const asked = Number(req.headers["x-cdn-account"] ?? (req.query as { account?: string } | undefined)?.account);
      const first = [...access.levels.keys()].find((id) => accounts.row(id));
      if (!asked && first) req.accountId = first;
    }
    const d = decideAccess(access, needFor(req.method, url), req.accountId, permFor(req.method, url));
    if (!d.ok) return reply.code(403).send({ error: d.error });
    // Người không được xem số điện thoại gửi lại số đã che (VD lưu CRM): từ chối để không ghi đè số thật.
    if (req.body && !hasPerm(access, req.accountId, "so_dien_thoai") && hasMaskedPhone(JSON.stringify(req.body))) {
      return reply.code(400).send({ error: "Số điện thoại đang bị che với bạn nên không sửa được trường này" });
    }
  });
  // Che số điện thoại khách trong mọi phản hồi JSON / CSV của nick, với người không có ô "Xem số điện thoại".
  app.addHook("onSend", async (req, reply, payload) => {
    if (typeof payload !== "string" || !req.access || req.access.owner) return payload;
    if (!req.url.startsWith("/api/") || hasPerm(req.access, req.accountId, "so_dien_thoai")) return payload;
    const type = String(reply.getHeader("content-type") ?? "");
    return /json|csv|text\/plain/.test(type) ? maskPhones(payload) : payload;
  });
  registerProfileRoutes(app, profiles, accounts, engineOrNull);
  registerScheduleRoutes(app, schedules);
  registerAssistantRoutes(app, accounts, assistant, replier);

  // ---------- Nhóm Zalo: theo dõi vào/rời, luồng chào mừng ----------
  const groups = new GroupTracker(deps.db, {
    channel: (id) => accounts.groupChannel(id),
    accountIds: () => accounts.list().map((a) => a.id),
    isPaused: (id) => assistant.isPaused(id),
    mediaPath: (id) => {
      const m = schedules.store.media(id);
      return m ? schedules.store.mediaPath(m) : null;
    },
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  replier.groupPersona = {
    find: (accountId, userId) => groups.personaForMember(accountId, userId),
    applied: (accountId, userId, hit) => groups.markPersonaApplied(accountId, userId, hit),
  };
  accounts.onGroupChange = (id, change) => void groups.onChange(id, change).catch((err) => app.log.error({ err }, "Lỗi ghi sự kiện nhóm"));
  // Vừa kết nối: đối chiếu để bắt người vào/rời lúc app tắt (chờ chút cho kết nối ổn định).
  accounts.onConnected = (id) => void setTimeout(() => void groups.reconcile(id).catch(() => undefined), 10_000).unref();
  if (deps.dataDir) groups.start();
  app.addHook("onClose", async () => groups.stop());
  registerGroupRoutes(app, groups);

  // ---------- Mục MKT: nối Fanpage, YouTube, TikTok…, lấy số mỗi sáng ----------
  if (deps.mkt) {
    const mktStore = new MktStore(deps.db, deps.box);
    const mktRunner = new MktRunner(mktStore, {
      fetch: deps.mktFetch,
      notify: (text) => {
        for (const a of accounts.list()) assistant.notify(a.id, "mkt", text);
      },
      log: (msg, extra) => app.log.warn(extra ?? {}, msg),
    });
    if (deps.dataDir) mktRunner.start();
    app.addHook("onClose", async () => mktRunner.stop());
    registerMktRoutes(app, { store: mktStore, runner: mktRunner, fetch: deps.mktFetch });
    crm = new CrmService({
      db: deps.db,
      box: deps.box,
      cred: () => {
        const s = mktStore.secret<{ apiKey?: string; shopId?: string }>("pancake");
        const conn = mktStore.connection("pancake");
        if (!s?.apiKey || !s.shopId || conn.status === "off") return null;
        const rules = (conn.meta.rules as LeadRules | undefined) ?? DEFAULT_RULES;
        return { apiKey: s.apiKey, shopId: s.shopId, contactTable: rules.contactTable, workshopTable: rules.workshopTable };
      },
      fetch: deps.mktFetch,
      log: (msg, extra) => app.log.warn(extra ?? {}, msg),
    });
    if (deps.dataDir) crm.start();
    const crmRef = crm;
    // Nối CRM → Zalo theo số: Zalo tìm số của lead ra tài khoản Zalo, có trần mỗi nick mỗi ngày.
    zaloMatcher = new ZaloMatcher({
      db: deps.db,
      box: deps.box,
      accountIds: () => accounts.list().map((a) => a.id),
      account: (id) => {
        try {
          const svc = accounts.get(id);
          return { isConnected: () => svc.isConnected(), usersByPhones: (p) => svc.channel.usersByPhones(p) };
        } catch {
          return undefined;
        }
      },
      notify: (id, text) => assistant.notify(id, "error", text),
      log: (msg, extra) => app.log.warn(extra ?? {}, msg),
    });
    const matcherRef = zaloMatcher;
    if (deps.dataDir) zaloMatcher.start();
    app.addHook("onClose", async () => {
      crmRef.stop();
      matcherRef.stop();
    });
  }
  registerCrmRoutes(app, {
    accounts,
    crm: () => crm,
    matcher: () => zaloMatcher,
    careNote: (id, threadId) => {
      const p = careStore.get(id, threadId);
      return p ? [p.needs && `Nhu cầu: ${p.needs}`, p.summary && `Đã trao đổi: ${p.summary}`].filter(Boolean).join("\n") : "";
    },
  });
  // Khách vừa để lại số điện thoại mà CRM chưa có (và chưa lưu): báo chủ một lần cho mỗi số.
  replier.onCustomerMessage = (id, e) => {
    if (!crm?.available() || e.threadType !== "user" || !e.text) return;
    const phones = phonesIn(e.text);
    if (!phones.length) return;
    const svc = accounts.get(id);
    const conv = svc.inbox.conversation(e.threadId);
    if (!conv || (conv as { crm_phone_noticed?: string }).crm_phone_noticed === phones[0]) return;
    deps.db.prepare("UPDATE conversations SET crm_phone_noticed = ? WHERE account_id = ? AND thread_id = ?").run(phones[0]!, id, e.threadId);
    if (crm.matches(phones).length || crm.saved(id, e.threadId).length) return;
    const text = `${conv.name || e.displayName || "Khách"} vừa để lại số ${phones[0]}, chưa có trong CRM. Mở hội thoại, mục "Khách trong CRM" để lưu.`;
    assistant.notify(id, "draft", text, e.threadId);
    ownerAlerts.alert(id, text);
  };
  const adminCommands = new AdminCommands({
    admins,
    profiles,
    assistant,
    reports,
    account: (id) => accounts.replierAccount(id),
    engine: engineOrNull,
    threadsByPhone: (id, digits) => {
      let p = digits;
      if (p.startsWith("84") && p.length >= 11) p = `0${p.slice(2)}`;
      const out = new Set<string>();
      for (const r of deps.db.prepare("SELECT thread_id FROM crm_links WHERE account_id = ? AND phone = ?").all(id, p) as { thread_id: string }[]) out.add(r.thread_id);
      for (const r of deps.db.prepare("SELECT user_id FROM contacts WHERE account_id = ? AND phone IN (?, ?)").all(id, p, `84${p.slice(1)}`) as { user_id: string }[]) out.add(r.user_id);
      for (const r of deps.db.prepare("SELECT uid FROM crm_zalo WHERE account_id = ? AND phone_hash = ? AND uid <> ''").all(id, hashPhone(p)) as { uid: string }[]) out.add(r.uid);
      return [...out];
    },
    customerBrief: (id, threadId) => adminCustomerBrief(id, threadId),
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  /** Tóm tắt một khách (hồ sơ chăm sóc, CRM, tin gần đây) cho lệnh Zalo và Trợ lý nhân sự. */
  function adminCustomerBrief(id: number, threadId: string): string {
      const svc = accounts.get(id);
      const conv = svc.inbox.conversation(threadId);
      const p = careStore.get(id, threadId);
      const last = svc.inbox
        .messages(threadId, 6)
        .filter((m) => m.text)
        .map((m) => `${m.direction === "in" ? "Khách" : m.source === "ai" ? "Trợ lý" : "Bạn"}: ${m.text!.slice(0, 150)}`);
      return [
        `👤 ${conv?.name || "Khách"}`,
        p?.stage && `Giai đoạn: ${p.stage}`,
        p?.summary && `Đã trao đổi: ${p.summary}`,
        p?.needs && `Nhu cầu: ${p.needs}`,
        p?.status === "active" && p.nextAt ? `Chăm sóc tới: ${new Date(p.nextAt).toLocaleDateString("vi-VN")} (${p.goal})` : "",
        crm?.note(id, threadId, svc.inbox, svc.contacts.phone(threadId)) ?? "",
        last.length ? `Tin gần đây:\n${last.join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
  }
  replier.admin = adminCommands;
  registerAdminRoutes(app, { accounts, admins, reports });

  // ---------- Trợ lý nhân sự: trò chuyện, hỏi số liệu, giao việc nhỏ (trang Trợ lý + Zalo Cloud của tôi) ----------
  const agentStore = new AgentStore(deps.db);
  // Nhiệm vụ: Trợ lý lập kế hoạch gửi tin, chủ duyệt, gửi qua hàng chờ an toàn của lịch gửi, khách trả lời thì trò chuyện theo mục tiêu.
  const accountName = (id: number) => accounts.row(id)?.name ?? `Nick ${id}`;
  const tasks = new TaskService({
    db: deps.db,
    store: new TaskStore(deps.db),
    profiles,
    account: (id) => accounts.replierAccount(id),
    accountName,
    groupMembers: (id, groupId) => accounts.groupMembers(id, groupId),
    trackedGroups: (id) => groups.tracked(id),
    excluded: (id) => [admins.cloudThread(id), ...admins.ids(id)].filter(Boolean),
    findCustomers: (id, q) => {
      const acc = accounts.replierAccount(id);
      return acc ? adminCommands.findCustomers(id, acc, q) : [];
    },
    leadsAt: (id, levels) => leads.byLevels(id, levels as never).map((r) => ({ threadId: r.threadId, name: r.name })),
    findByPhone: async (id, phones) => {
      if (zaloMatcher) return zaloMatcher.lookupNow(id, phones);
      // Chưa nối CRM (không có bộ tìm nền): tìm thẳng, tối đa 5 số một lần.
      return accounts.get(id).channel.usersByPhones(phones.slice(0, 5));
    },
    notify: (id, text, threadId) => assistant.notify(id, "task", text, threadId),
    alert: (id, text) => ownerAlerts.alert(id, text),
    agentNote: (who, text, taskId) =>
      void agentStore.add({ who, threadId: agentStore.ensureThread(who, "nhiem_vu", "Báo cáo nhiệm vụ"), role: "tro_ly", text, cards: [{ kind: "task", taskId }] }),
    engine: engineOrNull,
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  schedules.runner.tasks = tasks;
  replier.tasks = tasks as never;
  tasks.start();
  app.addHook("onClose", async () => tasks.stop());
  registerTaskRoutes(app, { tasks, accountIds: () => accounts.list().map((a) => a.id), accountName });
  const agent = new Agent({
    db: deps.db,
    store: agentStore,
    admin: adminCommands,
    profiles,
    assistant,
    reports,
    insight: insightStore,
    groups,
    accounts: { list: () => accounts.list(), account: (id) => accounts.replierAccount(id) },
    customerBrief: (id, threadId) => adminCustomerBrief(id, threadId),
    crm: () => crm,
    engine: engineOrNull,
    tasks,
    leads,
    faqSuggestions: (profileId) => assist.pendingSuggestions(profileId),
    acceptSuggestion: (profileId, id) => void assist.decideSuggestion(profileId, id, true),
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  adminCommands.agent = agent;
  // Đề xuất việc mỗi sáng 8:00 (trang Trợ lý + Zalo Cloud của tôi).
  const morning = new MorningSuggester({
    db: deps.db,
    store: agentStore,
    insight: insightStore,
    groups,
    tasks: tasks.store,
    accounts: { list: () => accounts.list(), account: (id) => accounts.replierAccount(id) },
    careDueToday: (id, now) => careStore.dueToday(id, now),
    alert: (id, text) => ownerAlerts.alert(id, text),
    getSetting: (k) => settings.get(k),
    setSetting: (k, v) => settings.set(k, v),
    engine: engineOrNull,
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  if (deps.dataDir) morning.start();
  app.addHook("onClose", async () => morning.stop());
  registerAgentRoutes(app, {
    agent,
    engine: engineOrNull,
    store: agentStore,
    morning,
    accountIds: () => accounts.list().map((a) => a.id),
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });

  // ---------- Bản doanh nghiệp: nối máy này với công ty trên Supabase (tắt sẵn) ----------
  // Mở app ra Internet qua Cloudflare Tunnel (Cài đặt → Doanh nghiệp → Mở từ xa). Tắt sẵn.
  tunnel = new Tunnel({
    settings,
    dataDir,
    port: deps.port ?? 3000,
    onUrl: () => void (org.info() && org.heartbeat()),
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  const tunnelRef = tunnel;
  if (deps.dataDir) void tunnelRef.start();
  app.addHook("onClose", async () => tunnelRef.stop());
  const org = new OrgConnection({
    client: deps.orgClient,
    remoteUrl: () => tunnelRef.publicUrl(),
    settings,
    version: deps.version ?? "",
    deviceName: os.hostname(),
    nicks: () => accounts.list().map((a) => ({ name: a.name, state: accounts.get(a.id).channel.getStatus().state })),
    sharedNicks: () =>
      accounts
        .list()
        .filter((a) => sharedIds().has(a.id))
        .map((a) => {
          const st = accounts.get(a.id).channel.getStatus();
          return { localId: a.id, name: a.name, zaloUid: st.ownId ?? a.own_id ?? "", state: st.state };
        }),
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
    onSessionLost: (orgName, key) => {
      if (settings.get<string>("org.sessionLostAlerted") === key) return;
      settings.set("org.sessionLostAlerted", key);
      const text = `Máy này mất kết nối với công ty "${orgName}" (phiên đăng nhập hết hạn, thường do máy tắt / ngủ đúng lúc đang làm mới phiên). Nick không đồng bộ lên trang quản lý, nhân viên đăng nhập bằng email chưa vào được. Vào Cài đặt → Doanh nghiệp, bấm Nối lại rồi nhập mã gửi về email (không cần ngắt kết nối, nick và quyền giữ nguyên).`;
      for (const a of accounts.list()) assistant.notify(a.id, "error", text);
      const first = accounts.list()[0];
      if (first) ownerAlerts.alert(first.id, text);
    },
  });
  if (deps.dataDir) org.start();
  app.addHook("onClose", async () => org.stop());
  registerOrgRoutes(app, org, {
    tunnel: tunnelRef,
    setShared: (id, on) => {
      deps.db.prepare("UPDATE accounts SET org_shared = ? WHERE id = ?").run(on ? 1 : 0, id);
      orgLogin?.forget();
      void org.heartbeat();
    },
    shared: () => [...sharedIds()],
  });
  orgLogin = new OrgLogin({ db: deps.db, box: deps.box, org: () => org.info(), client: deps.orgClient, log: (msg, extra) => app.log.warn(extra ?? {}, msg) });
  registerCompanyRoutes(app, { org, orgLogin: () => orgLogin, cookie: (req) => req.cookies[COOKIE] });
  registerFeedbackRoutes(app, {
    url: deps.feedbackUrl ?? null,
    version: deps.version ?? "",
    installKind: deps.updater?.status().installKind ?? "folder",
    fetch: deps.feedbackFetch,
  });

  // ---------- Cập nhật ----------
  const updater = deps.updater;
  app.get("/api/update", async () =>
    updater
      ? updater.status()
      : { current: deps.version ?? "", latest: null, notes: "", url: "", publishedAt: "", important: false, canSelfUpdate: false, installKind: "folder", checkedAt: 0, checkEnabled: false, state: "idle", error: "", lastResult: null },
  );
  app.post("/api/update/check", async (_req, reply) => {
    if (!updater) return reply.code(400).send({ error: "Bản này không kiểm tra cập nhật" });
    try {
      await updater.check();
    } catch (err) {
      return reply.code(502).send({ error: `Không hỏi được GitHub: ${(err as Error).message}` });
    }
    return updater.status();
  });
  app.post("/api/update/apply", async (_req, reply) => {
    if (!updater) return reply.code(400).send({ error: "Bản này không tự cập nhật" });
    try {
      updater.apply();
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
    return updater.status();
  });
  app.post("/api/update/dismiss-result", async () => {
    updater?.dismissResult();
    return { ok: true };
  });
  app.addHook("onClose", async () => updater?.stop());

  // ---------- Giao diện web ----------
  if (deps.webDir && fs.existsSync(deps.webDir)) {
    await app.register(fastifyStatic, { root: deps.webDir });
    app.setNotFoundHandler((req: FastifyRequest, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api/")) return reply.sendFile("index.html");
      return reply.code(404).send({ error: "Không tìm thấy" });
    });
  }

  return app;
}

function clean(v: string | undefined): string | undefined {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s : undefined;
}

/** Lời dặn thêm cho AI khi soạn tin lịch gửi: một tin, đúng chủ đề, không lặp các tin trước. */
export function scheduleComposeRules(s: { targets: { threadType: string }[]; title: string }, previous: string[]): string {
  const groups = s.targets.some((t) => t.threadType === "group");
  const lines = [
    "",
    "",
    "# Việc bây giờ: soạn tin gửi theo lịch",
    "Chủ đặt lịch để mỗi lượt bạn viết MỘT tin nhắn Zalo MỚI theo chủ đề / yêu cầu ở tin của chủ bên dưới.",
    groups ? "Tin gửi vào nhóm Zalo: nói với cả nhóm (gọi \"mọi người\" / \"cả nhà\"), không gọi tên riêng ai." : "Tin gửi cho từng người.",
    "Chỉ trả về đúng nội dung tin nhắn: không lời dẫn, không markdown, không ngoặc kép bao quanh, không ghi chú cho chủ.",
    "Ngắn gọn, tự nhiên, có ích. Thông tin sản phẩm, giá, lịch chỉ lấy từ tài liệu; không bịa số liệu, không hứa điều tài liệu không có.",
    `Hôm nay: ${new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10)} (giờ Việt Nam).`,
  ];
  if (previous.length) {
    lines.push("", "Các tin đã gửi gần đây của lịch này — viết khác hẳn (ý mới, mở đầu khác), không lặp lại:");
    for (const t of previous) lines.push(`<tin_cu>${t.slice(0, 800)}</tin_cu>`);
  }
  return lines.join("\n");
}

/** Bỏ ngoặc kép bao quanh / khối code mà AI đôi khi thêm vào. */
export function cleanComposed(raw: string): string {
  let t = raw.trim().replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/, "").trim();
  if (/^["“].*["”]$/s.test(t)) t = t.slice(1, -1).trim();
  return t.slice(0, 6000);
}
