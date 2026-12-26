import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpLeft,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  CircleHelp,
  Clipboard,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  FileJson,
  Fingerprint,
  Gauge,
  Globe2,
  KeyRound,
  LayoutDashboard,
  Link2,
  LoaderCircle,
  LockKeyhole,
  LogIn,
  LogOut,
  Menu,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Server,
  Settings2,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  TriangleAlert,
  Wifi,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api, ApiError } from "./api";
import { errorLabel, FRESH_MS, MAX_BATCH, statusLabel } from "./shared/config";
import type {
  AdminStats,
  AuditRecord,
  ConfigRecord,
  PublicStatus,
  SecretConfig,
} from "./shared/types";

type Page = "overview" | "configs" | "tests" | "settings";
const pages: { id: Page; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "نمای کلی", icon: LayoutDashboard },
  { id: "configs", label: "کانفیگ‌ها", icon: Link2 },
  { id: "tests", label: "تست اتصال", icon: Activity },
  { id: "settings", label: "تنظیمات", icon: Settings2 },
];
const fa = (value: number) => new Intl.NumberFormat("fa-IR").format(value);
const date = (value: number | null) =>
  value
    ? new Intl.DateTimeFormat("fa-IR", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Tehran",
      }).format(value)
    : "—";
const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-4)}`;
const fresh = (row: ConfigRecord) =>
  row.status === "active" &&
  row.verifiedAt !== null &&
  Date.now() - row.verifiedAt <= FRESH_MS;

function Badge({
  state,
  children,
}: {
  state: "good" | "warning" | "neutral" | "bad";
  children: React.ReactNode;
}) {
  return (
    <span className={`badge ${state}`}>
      <i />
      {children}
    </span>
  );
}
function Spinner() {
  return <LoaderCircle size={17} className="spin" aria-hidden="true" />;
}

function App() {
  const [page, setPage] = useState<Page>("overview");
  const [mobile, setMobile] = useState(false);
  const [health, setHealth] = useState<PublicStatus | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [login, setLogin] = useState(false);
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [configs, setConfigs] = useState<ConfigRecord[]>([]);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [events, setEvents] = useState<AuditRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    text: string;
    kind: "good" | "bad" | "neutral";
  } | null>(null);
  const [label, setLabel] = useState("کانفیگ شخصی");
  const [count, setCount] = useState(1);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<ConfigRecord | null>(null);
  const [secret, setSecret] = useState<SecretConfig | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [format, setFormat] = useState<"link" | "json">("link");
  const [qr, setQr] = useState(false);
  const [secretBusy, setSecretBusy] = useState(false);
  const [help, setHelp] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function notify(text: string, kind: "good" | "bad" | "neutral" = "neutral") {
    setNotice({ text, kind });
  }
  function clearSecret() {
    setSecret(null);
    setRevealed(false);
    setQr(false);
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }
  function changePage(next: Page) {
    setPage(next);
    setMobile(false);
    clearSecret();
  }

  async function refresh() {
    try {
      const value = await api<PublicStatus>("/health");
      setHealth(value);
      setHealthError(false);
    } catch {
      setHealthError(true);
    }
    try {
      await api("/admin/me");
      setAuthenticated(true);
      const [list, summary, audit] = await Promise.all([
        api<{ configs: ConfigRecord[] }>("/admin/configs"),
        api<AdminStats>("/admin/stats"),
        api<{ events: AuditRecord[] }>("/admin/audit"),
      ]);
      setConfigs(list.configs);
      setStats(summary);
      setEvents(audit.events);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setAuthenticated(false);
        setConfigs([]);
        setStats(null);
        setEvents([]);
        setSelected(null);
        clearSecret();
      }
    }
  }

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 60000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!login) {
      setToken("");
      setShowToken(false);
    }
  }, [login]);
  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (!login && !help) return;
    const listener = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setLogin(false);
        setHelp(false);
      }
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [login, help]);
  useEffect(() => {
    const listener = () => {
      if (document.visibilityState === "hidden") clearSecret();
    };
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  }, []);

  async function doLogin(event: React.FormEvent) {
    event.preventDefault();
    setLoginBusy(true);
    try {
      await api("/login", { method: "POST", body: JSON.stringify({ token }) });
      setToken("");
      setLogin(false);
      setAuthenticated(true);
      await refresh();
      notify("ورود مدیر انجام شد.", "good");
    } catch (error) {
      notify(error instanceof Error ? error.message : "ورود انجام نشد.", "bad");
    } finally {
      setLoginBusy(false);
    }
  }

  async function logout() {
    try {
      await api("/logout", { method: "POST" });
    } catch {
      /* clear local state regardless */
    }
    setAuthenticated(false);
    setConfigs([]);
    setStats(null);
    setEvents([]);
    setSelected(null);
    clearSecret();
    notify("از پنل خارج شدید.");
  }

  async function generate(event: React.FormEvent) {
    event.preventDefault();
    if (!authenticated) {
      setLogin(true);
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ configs: ConfigRecord[] }>("/admin/configs", {
        method: "POST",
        body: JSON.stringify({ label, count }),
      });
      await refresh();
      const success = result.configs.filter(fresh);
      if (success.length) {
        void loadSecret(success[0]);
        notify(
          `${fa(success.length)} کانفیگ پس از تست واقعی تأیید شد.`,
          "good",
        );
      } else notify(errorLabel(result.configs[0]?.lastError ?? null), "bad");
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "ساخت کانفیگ ناموفق بود.",
        "bad",
      );
    } finally {
      setBusy(false);
    }
  }

  async function loadSecret(row: ConfigRecord) {
    setSelected(row);
    clearSecret();
    setSecretBusy(true);
    try {
      const value = await api<SecretConfig>(`/admin/configs/${row.id}/secret`);
      setSecret(value);
      startHideTimer();
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "نمایش کانفیگ ممکن نیست.",
        "bad",
      );
    } finally {
      setSecretBusy(false);
    }
  }

  async function verify(row: ConfigRecord) {
    setBusy(true);
    try {
      const value = await api<{ verified: boolean; code?: string }>(
        `/admin/configs/${row.id}/verify`,
        { method: "POST" },
      );
      await refresh();
      notify(
        value.verified
          ? "تست واقعی VLESS و خروج اینترنت موفق بود."
          : errorLabel(value.code ?? null),
        value.verified ? "good" : "bad",
      );
      if (!value.verified) clearSecret();
    } catch (error) {
      notify(error instanceof Error ? error.message : "تست ناموفق بود.", "bad");
    } finally {
      setBusy(false);
    }
  }

  async function disable(row: ConfigRecord) {
    if (!window.confirm("دسترسی این کانفیگ غیرفعال شود؟")) return;
    setBusy(true);
    try {
      await api(`/admin/configs/${row.id}`, {
        method: "PATCH",
        body: JSON.stringify({ disabled: true }),
      });
      if (selected?.id === row.id) {
        setSelected(null);
        clearSecret();
      }
      await refresh();
      notify("دسترسی غیرفعال شد.", "good");
    } catch (error) {
      await refresh();
      notify(
        error instanceof Error ? error.message : "لغو دسترسی تأیید نشد.",
        "bad",
      );
    } finally {
      setBusy(false);
    }
  }

  function startHideTimer() {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => clearSecret(), 60000);
  }
  function reveal() {
    if (revealed) {
      setRevealed(false);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      return;
    }
    setRevealed(true);
    startHideTimer();
  }
  function toggleQr() {
    if (qr) {
      setQr(false);
      return;
    }
    setQr(true);
    startHideTimer();
  }

  async function copy() {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(
        format === "link" ? secret.link : secret.json,
      );
      notify("در حافظهٔ موقت کپی شد؛ آن را عمومی نکنید.", "good");
    } catch {
      notify("کپی خودکار مجاز نیست؛ متن را پس از نمایش دستی کپی کنید.", "bad");
    }
  }

  function download() {
    if (!secret) return;
    const blob = new Blob([format === "link" ? secret.link : secret.json], {
      type:
        format === "link"
          ? "text/plain;charset=utf-8"
          : "application/json;charset=utf-8",
    });
    const href = URL.createObjectURL(blob),
      anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = `sylvie-${selected?.id.slice(0, 8) ?? "config"}.${format === "link" ? "txt" : "json"}`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    notify("فایل خصوصی آماده شد.", "good");
  }

  const filtered = useMemo(
    () =>
      configs.filter((row) =>
        `${row.label} ${row.id} ${statusLabel(row.status)}`.includes(
          filter.trim(),
        ),
      ),
    [configs, filter],
  );
  const activeCount = configs.filter(fresh).length;
  const title = pages.find((item) => item.id === page)?.label ?? "نمای کلی";
  const status = healthError
    ? "خطا در API"
    : health
      ? "API در دسترس"
      : "در حال بررسی";

  return (
    <div className="app-shell" dir="rtl">
      <aside className={`sidebar ${mobile ? "open" : ""}`}>
        <a
          className="brand"
          href="#"
          onClick={(event) => {
            event.preventDefault();
            changePage("overview");
          }}
          aria-label="Sylvie"
        >
          <span className="brand-mark">
            <Sparkles size={23} strokeWidth={2.1} />
          </span>
          <span>
            <strong>
              Sylvie<span>.</span>
            </strong>
            <small>PRIVATE CONTROL PANEL</small>
          </span>
        </a>
        <div className="workspace">
          <div className="workspace-icon">
            <ShieldCheck size={19} />
          </div>
          <div>
            <strong>فضای خصوصی</strong>
            <small>مدیریت امن کانفیگ‌ها</small>
          </div>
          <ChevronDown size={15} />
        </div>
        <div className="nav-caption">منوی اصلی</div>
        <nav>
          {pages.map(({ id, label: item, icon: Icon }) => (
            <button
              key={id}
              className={page === id ? "nav-item active" : "nav-item"}
              onClick={() => changePage(id)}
            >
              <Icon size={19} />
              <span>{item}</span>
              {page === id && <span className="nav-dot" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="privacy-card">
            <div>
              <LockKeyhole size={18} />
              <strong>حریم خصوصی پیش از همه</strong>
            </div>
            <p>هیچ لینک یا UUIDی در بخش عمومی نمایش داده نمی‌شود.</p>
            <button onClick={() => setHelp(true)}>
              دربارهٔ امنیت <ArrowUpLeft size={14} />
            </button>
          </div>
          <button className="sidebar-help" onClick={() => setHelp(true)}>
            <CircleHelp size={18} />
            <span>راهنما و پشتیبانی</span>
            <ChevronLeft size={16} />
          </button>
          <div className="sidebar-footer">
            <span>
              <i /> نسخهٔ ۱.۰.۰
            </span>
            <span>SYLVIE © 2026</span>
          </div>
        </div>
      </aside>
      {mobile && (
        <button
          className="mobile-overlay"
          aria-label="بستن منو"
          onClick={() => setMobile(false)}
        />
      )}
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="mobile-menu icon-button"
              aria-label="باز کردن منو"
              onClick={() => setMobile(true)}
            >
              <Menu size={23} />
            </button>
            <span>پنل مدیریت</span>
            <ChevronLeft size={14} />
            <strong>{title}</strong>
          </div>
          <div className="top-actions">
            <div className={`api-state ${healthError ? "bad" : ""}`}>
              <i />
              {status}
            </div>
            <button
              className="icon-button help-button"
              aria-label="راهنما"
              onClick={() => setHelp(true)}
            >
              <CircleHelp size={19} />
            </button>
            <span className="top-divider" />
            {authenticated ? (
              <button className="profile" onClick={logout}>
                <span className="avatar">
                  <ShieldCheck size={18} />
                </span>
                <span>
                  <strong>مدیر</strong>
                  <small>جلسهٔ خصوصی</small>
                </span>
                <LogOut size={15} />
              </button>
            ) : (
              <button className="profile" onClick={() => setLogin(true)}>
                <span className="avatar">
                  <LockKeyhole size={18} />
                </span>
                <span>
                  <strong>ورود مدیر</strong>
                  <small>دسترسی خصوصی</small>
                </span>
                <ChevronDown size={15} />
              </button>
            )}
          </div>
        </header>
        <main>
          <section className="page-heading">
            <div>
              <div className="eyebrow">
                <span /> فضای مدیریت Sylvie
              </div>
              <h1>
                {page === "overview" ? (
                  <>
                    نمای کلی <span>پنل</span>
                  </>
                ) : (
                  title
                )}
              </h1>
              <p>
                {page === "overview"
                  ? "کانفیگ‌های خود را به‌صورت خصوصی بسازید، مدیریت کنید و واقعاً بررسی کنید."
                  : page === "configs"
                    ? "فهرست خصوصی کانفیگ‌ها؛ اطلاعات حساس فقط پس از ورود نمایش داده می‌شود."
                    : page === "tests"
                      ? "تست واقعی WebSocket، احراز هویت VLESS و خروج اینترنت."
                      : "وضعیت تنظیمات و راهنمای امن اتصال سرور مستقل."}
              </p>
            </div>
            <button
              className="button primary heading-action"
              onClick={() =>
                authenticated
                  ? (changePage("configs"),
                    document
                      .getElementById("generator")
                      ?.scrollIntoView({ behavior: "smooth" }))
                  : setLogin(true)
              }
            >
              <Plus size={19} /> ساخت کانفیگ جدید
            </button>
          </section>
          <section className="notice-banner">
            <div className="notice-icon">
              <ShieldCheck size={22} />
            </div>
            <div>
              <strong>خصوصی بماند، واقعی باشد.</strong>
              <p>
                Cloudflare فقط پنل را میزبانی می‌کند؛ خروج اینترنت از یک سرور
                مستقل و مجاز تأیید می‌شود.
              </p>
            </div>
            <button onClick={() => setHelp(true)}>
              بیشتر بدانید <ArrowLeft size={17} />
            </button>
          </section>
          <section className="stats-grid" aria-label="آمار پنل">
            <article className="stat-card">
              <div className="stat-top">
                <span className="stat-icon orange">
                  <Link2 size={21} />
                </span>
                <span>کل کانفیگ‌ها</span>
                <ChevronLeft size={16} />
              </div>
              <div className="stat-value">
                {authenticated ? fa(stats?.total ?? configs.length) : "—"}
                <small>کانفیگ</small>
              </div>
              <div className="stat-note">
                <span className="mini-dot orange-dot" />
                {authenticated ? "فقط در فضای مدیر" : "پس از ورود مدیر"}
              </div>
            </article>
            <article className="stat-card">
              <div className="stat-top">
                <span className="stat-icon green">
                  <Wifi size={21} />
                </span>
                <span>تأییدشده و فعال</span>
                <ChevronLeft size={16} />
              </div>
              <div className="stat-value">
                {authenticated ? fa(activeCount) : "—"}
                <small>کانفیگ</small>
              </div>
              <div className="stat-note">
                <span className="mini-dot green-dot" />
                تست تازهٔ خروج اینترنت
              </div>
            </article>
            <article className="stat-card">
              <div className="stat-top">
                <span className="stat-icon blue">
                  <Gauge size={21} />
                </span>
                <span>وضعیت سرور مستقل</span>
                <ChevronLeft size={16} />
              </div>
              <div className="stat-value status-value">
                {!authenticated
                  ? "—"
                  : stats?.upstream === "online"
                    ? "آنلاین"
                    : stats?.upstream === "offline"
                      ? "آفلاین"
                      : "نامشخص"}
              </div>
              <div className="stat-note">
                <span className="mini-dot blue-dot" />
                {health?.configured ? "پیکربندی شده" : "پیکربندی نشده"}
              </div>
            </article>
            <article className="stat-card">
              <div className="stat-top">
                <span className="stat-icon purple">
                  <ShieldCheck size={21} />
                </span>
                <span>حریم خصوصی</span>
                <ChevronLeft size={16} />
              </div>
              <div className="stat-value status-value">محافظت‌شده</div>
              <div className="stat-note">
                <span className="mini-dot purple-dot" />
                بدون ذخیرهٔ اطلاعات در مرورگر
              </div>
            </article>
          </section>
          {page === "overview" || page === "configs" ? (
            <div className="content-grid">
              <section className="panel generator" id="generator">
                <div className="panel-heading">
                  <div className="panel-title">
                    <span className="panel-icon">
                      <Sparkles size={19} />
                    </span>
                    <div>
                      <h2>ساخت کانفیگ</h2>
                      <p>فقط پس از تأیید واقعی، لینک فعال نمایش داده می‌شود.</p>
                    </div>
                  </div>
                  <Badge state="neutral">VLESS / WS / TLS</Badge>
                </div>
                <form onSubmit={generate}>
                  <label htmlFor="config-name">
                    نام کانفیگ <span>*</span>
                  </label>
                  <div className="input-wrap">
                    <Fingerprint size={18} />
                    <input
                      id="config-name"
                      value={label}
                      maxLength={40}
                      onChange={(event) => setLabel(event.target.value)}
                      placeholder="مثلاً: کانفیگ شخصی"
                      required
                    />
                    <span>۴۰ حرف</span>
                  </div>
                  <div className="form-row">
                    <div>
                      <label htmlFor="config-type">پروتکل</label>
                      <div className="input-wrap">
                        <Globe2 size={18} />
                        <select id="config-type" defaultValue="vless">
                          <option value="vless">VLESS</option>
                        </select>
                        <ChevronDown size={16} />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="config-count">تعداد کانفیگ</label>
                      <div className="input-wrap">
                        <Link2 size={18} />
                        <select
                          id="config-count"
                          value={count}
                          onChange={(event) =>
                            setCount(Number(event.target.value))
                          }
                        >
                          {Array.from(
                            { length: MAX_BATCH },
                            (_, index) => index + 1,
                          ).map((value) => (
                            <option key={value} value={value}>
                              {fa(value)} کانفیگ
                            </option>
                          ))}
                        </select>
                        <ChevronDown size={16} />
                      </div>
                    </div>
                  </div>
                  <div className="form-info">
                    <LockKeyhole size={17} />
                    <p>
                      UUID با کلید خصوصی مشتق می‌شود و به‌صورت خام در پایگاه
                      داده ذخیره نمی‌شود.
                    </p>
                  </div>
                  <button
                    className="button primary generate"
                    type="submit"
                    disabled={busy}
                  >
                    {busy ? <Spinner /> : <Plus size={20} />}{" "}
                    {busy ? "در حال ساخت و تست…" : "ساخت و تست کانفیگ"}
                    <ArrowLeft size={18} />
                  </button>
                  <div className="secure-note">
                    <ShieldCheck size={14} /> بدون لینک نمونه یا کانفیگ ساختگی
                  </div>
                </form>
              </section>
              <section className="panel output">
                <div className="panel-heading">
                  <div className="panel-title">
                    <span className="panel-icon">
                      <QrCode size={19} />
                    </span>
                    <div>
                      <h2>خروجی خصوصی</h2>
                      <p>لینک، JSON و QR فقط برای مدیر.</p>
                    </div>
                  </div>
                  <Badge state={secret ? "good" : "neutral"}>
                    {secret ? "تأییدشده" : "محرمانه"}
                  </Badge>
                </div>
                {!secret ? (
                  <div className="empty-output">
                    <div className="empty-art">
                      <div className="art-grid" />
                      <div className="art-orbit" />
                      <div className="art-lock">
                        <LockKeyhole size={32} />
                      </div>
                      <span className="art-dot one" />
                      <span className="art-dot two" />
                    </div>
                    <h3>
                      {secretBusy
                        ? "در حال دریافت اطلاعات خصوصی…"
                        : selected
                          ? "کانفیگ انتخاب‌شده هنوز تأیید نشده است"
                          : "هنوز کانفیگی نمایش داده نمی‌شود"}
                    </h3>
                    <p>
                      {selected
                        ? "برای نمایش، ابتدا تست واقعی و تازهٔ آن موفق شود."
                        : "پس از ساخت و تأیید، اطلاعات فقط در این بخش نمایش داده می‌شود."}
                    </p>
                    <button
                      className="text-button"
                      onClick={() =>
                        selected && fresh(selected)
                          ? void loadSecret(selected)
                          : authenticated
                            ? changePage("configs")
                            : setLogin(true)
                      }
                    >
                      {selected && fresh(selected)
                        ? "دریافت خروجی خصوصی"
                        : authenticated
                          ? "مشاهدهٔ کانفیگ‌ها"
                          : "ورود به فضای خصوصی"}{" "}
                      <ArrowLeft size={15} />
                    </button>
                  </div>
                ) : (
                  <div className="secret-area">
                    <div className="output-tabs">
                      <button
                        className={format === "link" ? "active" : ""}
                        onClick={() => setFormat("link")}
                      >
                        <Link2 size={16} /> لینک VLESS
                      </button>
                      <button
                        className={format === "json" ? "active" : ""}
                        onClick={() => setFormat("json")}
                      >
                        <FileJson size={16} /> JSON
                      </button>
                    </div>
                    <div className="secret-text" dir="ltr">
                      <code>
                        {revealed
                          ? format === "link"
                            ? secret.link
                            : secret.json
                          : "••••••••••••••••••••••••••••••••••••"}
                      </code>
                      <button
                        className="icon-button"
                        onClick={reveal}
                        aria-label={revealed ? "پنهان‌کردن" : "نمایش اطلاعات"}
                      >
                        {revealed ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                    <div className="secret-actions">
                      <button className="button secondary" onClick={copy}>
                        <Copy size={16} /> کپی
                      </button>
                      <button className="button secondary" onClick={download}>
                        <ArrowDownToLine size={16} /> دانلود
                      </button>
                      <button className="button secondary" onClick={toggleQr}>
                        <QrCode size={16} /> QR
                      </button>
                    </div>
                    {qr && (
                      <div className="qr-wrap">
                        <QRCodeSVG
                          value={secret.link}
                          size={160}
                          marginSize={3}
                          level="M"
                        />
                        <small>کد فقط برای استفادهٔ خصوصی است.</small>
                      </div>
                    )}
                    <div className="secure-note">
                      <ShieldCheck size={14} /> نمایش خودکار بعد از یک دقیقه
                      پنهان می‌شود.
                    </div>
                  </div>
                )}
              </section>
            </div>
          ) : null}
          {page === "overview" || page === "configs" ? (
            <section className="panel table-panel">
              <div className="panel-heading">
                <div className="panel-title">
                  <span className="panel-icon">
                    <Link2 size={19} />
                  </span>
                  <div>
                    <h2>کانفیگ‌های من</h2>
                    <p>مدیریت، تست مجدد و غیرفعال‌سازی دسترسی.</p>
                  </div>
                </div>
                <div className="table-tools">
                  <div className="search">
                    <Search size={17} />
                    <input
                      aria-label="جستجوی کانفیگ"
                      value={filter}
                      onChange={(event) => setFilter(event.target.value)}
                      placeholder="جستجو در کانفیگ‌ها…"
                    />
                  </div>
                  <button
                    className="icon-button"
                    aria-label="به‌روزرسانی فهرست"
                    onClick={() => void refresh()}
                  >
                    <RefreshCw size={17} />
                  </button>
                </div>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>نام کانفیگ</th>
                      <th>شناسه</th>
                      <th>وضعیت</th>
                      <th>آخرین تأیید</th>
                      <th>عملیات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!authenticated ? (
                      <tr>
                        <td colSpan={5}>
                          <div className="table-empty">
                            <span>
                              <LockKeyhole size={23} />
                            </span>
                            <div>
                              <strong>فهرست کانفیگ‌ها خصوصی است</strong>
                              <small>
                                برای مشاهده یا ساخت کانفیگ وارد فضای مدیر شوید.
                              </small>
                            </div>
                            <button
                              className="text-button"
                              onClick={() => setLogin(true)}
                            >
                              ورود مدیر <ArrowLeft size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ) : filtered.length === 0 ? (
                      <tr>
                        <td colSpan={5}>
                          <div className="table-empty">
                            <span>
                              <Link2 size={23} />
                            </span>
                            <div>
                              <strong>
                                {filter
                                  ? "نتیجه‌ای پیدا نشد"
                                  : "هنوز کانفیگی ساخته نشده است"}
                              </strong>
                              <small>
                                {filter
                                  ? "عبارت جستجو را تغییر دهید."
                                  : "ساخت کانفیگ به سرور مستقل و تست واقعی نیاز دارد."}
                              </small>
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      filtered.map((row) => (
                        <tr key={row.id}>
                          <td>
                            <strong>{row.label}</strong>
                            <small>{date(row.createdAt)}</small>
                          </td>
                          <td>
                            <code dir="ltr">{short(row.id)}</code>
                          </td>
                          <td>
                            <Badge
                              state={
                                fresh(row)
                                  ? "good"
                                  : row.status === "error" ||
                                      row.status === "disable_failed"
                                    ? "bad"
                                    : row.status === "disabled"
                                      ? "neutral"
                                      : "warning"
                              }
                            >
                              {fresh(row)
                                ? "تأییدشده"
                                : row.status === "active"
                                  ? "نیاز به تست"
                                  : statusLabel(row.status)}
                            </Badge>
                            {row.lastError && (
                              <small className="error-text">
                                {errorLabel(row.lastError)}
                              </small>
                            )}
                          </td>
                          <td>{date(row.verifiedAt)}</td>
                          <td>
                            <div className="row-actions">
                              <button
                                className="icon-button"
                                aria-label="نمایش خصوصی"
                                disabled={!fresh(row)}
                                onClick={() => void loadSecret(row)}
                              >
                                <Eye size={17} />
                              </button>
                              <button
                                className="icon-button"
                                aria-label="تست مجدد"
                                disabled={
                                  busy ||
                                  row.status === "disabled" ||
                                  row.status === "disable_failed"
                                }
                                onClick={() => void verify(row)}
                              >
                                <RefreshCw size={16} />
                              </button>
                              <button
                                className="icon-button danger"
                                aria-label="غیرفعال‌کردن"
                                disabled={busy || row.status === "disabled"}
                                onClick={() => void disable(row)}
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="table-footer">
                <span>
                  <LockKeyhole size={14} /> اطلاعات حساس در این فهرست نمایش داده
                  نمی‌شود.
                </span>
                <span>
                  {authenticated
                    ? `${fa(filtered.length)} مورد`
                    : "دسترسی محدود به مدیر"}
                </span>
              </div>
            </section>
          ) : null}
          {page === "tests" && (
            <section className="panel test-panel">
              <div className="panel-heading">
                <div className="panel-title">
                  <span className="panel-icon">
                    <Activity size={19} />
                  </span>
                  <div>
                    <h2>اعتبارسنجی سرتاسری</h2>
                    <p>سلامت API با سلامت کانفیگ یکسان نیست.</p>
                  </div>
                </div>
                <Badge
                  state={stats?.upstream === "online" ? "good" : "warning"}
                >
                  {stats?.upstream === "online"
                    ? "سرور در دسترس"
                    : "تأیید نشده"}
                </Badge>
              </div>
              <div className="test-steps">
                {[
                  {
                    icon: Cloud,
                    title: "Cloudflare Worker",
                    text: healthError
                      ? "پاسخی از API دریافت نشد."
                      : health
                        ? "API پاسخ می‌دهد؛ این به معنی فعال بودن کانفیگ نیست."
                        : "در حال بررسی API…",
                  },
                  {
                    icon: Wifi,
                    title: "WebSocket + TLS",
                    text: "ارتقای واقعی WebSocket و اعتبار گواهی باید موفق شود.",
                  },
                  {
                    icon: Fingerprint,
                    title: "احراز هویت VLESS",
                    text: "کلاینت واقعی Xray باید با UUID اختصاصی احراز هویت شود.",
                  },
                  {
                    icon: Globe2,
                    title: "خروج اینترنت",
                    text: "درخواست HTTPS از مسیر Xray و پاسخ مورد انتظار بررسی می‌شود.",
                  },
                ].map(({ icon: Icon, title: item, text }, index) => (
                  <div className="test-step" key={item}>
                    <span>
                      <Icon size={22} />
                    </span>
                    <div>
                      <strong>{item}</strong>
                      <p>{text}</p>
                    </div>
                    <span className="step-number">{fa(index + 1)}</span>
                  </div>
                ))}
              </div>
              <div className="test-actions">
                <button
                  className="button secondary"
                  onClick={() => void refresh()}
                >
                  <RefreshCw size={17} /> بررسی مجدد
                </button>
                {!authenticated && (
                  <button
                    className="button primary"
                    onClick={() => setLogin(true)}
                  >
                    <LogIn size={17} /> ورود مدیر
                  </button>
                )}
              </div>
            </section>
          )}
          {page === "settings" && (
            <div className="content-grid">
              <section className="panel settings-panel">
                <div className="panel-heading">
                  <div className="panel-title">
                    <span className="panel-icon">
                      <Settings2 size={19} />
                    </span>
                    <div>
                      <h2>تنظیمات امن</h2>
                      <p>مقادیر حساس فقط در Cloudflare Secrets.</p>
                    </div>
                  </div>
                </div>
                <div className="setting-row">
                  <span>ورود مدیر</span>
                  <Badge state={health?.adminConfigured ? "good" : "warning"}>
                    {health?.adminConfigured ? "پیکربندی شده" : "پیکربندی نشده"}
                  </Badge>
                </div>
                <div className="setting-row">
                  <span>سرور مستقل Xray</span>
                  <Badge state={health?.configured ? "good" : "warning"}>
                    {health?.configured ? "پیکربندی شده" : "پیکربندی نشده"}
                  </Badge>
                </div>
                <div className="setting-row">
                  <span>نمایش اطلاعات</span>
                  <Badge state="good">فقط مدیر</Badge>
                </div>
                <div className="setting-row">
                  <span>حافظهٔ مرورگر</span>
                  <Badge state="good">بدون ذخیرهٔ دائمی</Badge>
                </div>
                <div className="settings-note">
                  <TriangleAlert size={19} />
                  <p>
                    توکن‌ها و دامنهٔ خصوصی را در گفتگو، کد یا GitHub وارد نکنید.
                    راهنمای تنظیم در README موجود است.
                  </p>
                </div>
              </section>
              <section className="panel">
                <div className="panel-heading">
                  <div className="panel-title">
                    <span className="panel-icon">
                      <Terminal size={19} />
                    </span>
                    <div>
                      <h2>گزارش خصوصی</h2>
                      <p>رویدادها بدون UUID، توکن یا آدرس IP.</p>
                    </div>
                  </div>
                </div>
                <div className="events">
                  {events.length ? (
                    events.slice(0, 8).map((event) => (
                      <div key={event.id}>
                        <span>
                          {(
                            {
                              login: "ورود مدیر",
                              created_verified: "ساخت و تأیید کانفیگ",
                              verified: "تأیید مجدد",
                              verification_failed: "تست ناموفق",
                              disabled: "غیرفعال‌سازی",
                              disable_failed: "لغو دسترسی ناموفق",
                            } as Record<string, string>
                          )[event.action] ?? event.action}
                        </span>
                        <small>{date(event.createdAt)}</small>
                      </div>
                    ))
                  ) : (
                    <div className="event-empty">
                      <LockKeyhole size={25} />
                      <p>
                        {authenticated
                          ? "هنوز رویدادی ثبت نشده است."
                          : "برای مشاهدهٔ گزارش وارد شوید."}
                      </p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}
          <footer className="main-footer">
            <span>
              <ShieldCheck size={15} /> طراحی‌شده برای حریم خصوصی و شفافیت.
            </span>
            <span>
              Cloudflare Workers <i /> Xray Core
            </span>
          </footer>
        </main>
      </div>
      {notice && (
        <div className={`toast ${notice.kind}`} role="status">
          {notice.kind === "good" ? (
            <CheckCheck size={20} />
          ) : notice.kind === "bad" ? (
            <TriangleAlert size={20} />
          ) : (
            <CircleHelp size={20} />
          )}
          <span>{notice.text}</span>
          <button
            className="icon-button"
            aria-label="بستن پیام"
            onClick={() => setNotice(null)}
          >
            <X size={17} />
          </button>
        </div>
      )}
      {login && (
        <div
          className="modal-backdrop"
          onClick={() => {
            setLogin(false);
            setToken("");
          }}
        >
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="login-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="icon-button modal-close"
              aria-label="بستن"
              onClick={() => {
                setLogin(false);
                setToken("");
              }}
            >
              <X size={21} />
            </button>
            <span className="modal-icon">
              <LockKeyhole size={29} />
            </span>
            <h2 id="login-title">ورود به فضای خصوصی</h2>
            <p>
              توکن مدیر فقط در Cloudflare Secrets نگهداری می‌شود؛ در این صفحه
              ذخیره نمی‌شود.
            </p>
            <form onSubmit={doLogin}>
              <label htmlFor="admin-token">توکن مدیر</label>
              <div className="input-wrap">
                <KeyRound size={18} />
                <input
                  id="admin-token"
                  type={showToken ? "text" : "password"}
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  autoComplete="off"
                  placeholder="توکن خصوصی خود را وارد کنید"
                  minLength={32}
                  maxLength={256}
                  required
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label="نمایش توکن"
                  onClick={() => setShowToken(!showToken)}
                >
                  {showToken ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <button className="button primary" disabled={loginBusy}>
                {loginBusy ? <Spinner /> : <LogIn size={18} />}{" "}
                {loginBusy ? "در حال ورود…" : "ورود امن"}
              </button>
            </form>
            <small>در صورت پیکربندی‌نشدن ADMIN_TOKEN، ورود ممکن نیست.</small>
          </section>
        </div>
      )}
      {help && (
        <div className="modal-backdrop" onClick={() => setHelp(false)}>
          <section
            className="modal help-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="help-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="icon-button modal-close"
              aria-label="بستن"
              onClick={() => setHelp(false)}
            >
              <X size={21} />
            </button>
            <span className="modal-icon">
              <ShieldCheck size={29} />
            </span>
            <h2 id="help-title">حریم خصوصی، بدون وعدهٔ ساختگی</h2>
            <p>
              Cloudflare Workers فقط پنل و API مدیریت را میزبانی می‌کند؛ ترافیک
              عمومی VPN یا پروکسی از آن عبور داده نمی‌شود.
            </p>
            <ul>
              <li>
                کانفیگ فقط پس از تست واقعی کلاینت Xray و خروج اینترنت تأیید
                می‌شود.
              </li>
              <li>
                UUID و لینک فقط برای مدیر هستند و در مرورگر ذخیره نمی‌شوند.
              </li>
              <li>نمایش اطلاعات بعد از یک دقیقه یا مخفی‌شدن تب بسته می‌شود.</li>
              <li>
                برای سرویس واقعی به یک سرور مستقل مجاز و دامنهٔ TLS نیاز است.
              </li>
            </ul>
            <button className="button primary" onClick={() => setHelp(false)}>
              <Check size={18} /> متوجه شدم
            </button>
          </section>
        </div>
      )}
    </div>
  );
}

export default App;
