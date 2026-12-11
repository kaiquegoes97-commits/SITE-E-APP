import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, setFailureNoticeText } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
Ban,
BellRing,
CalendarClock,
CheckCircle2,
KeyRound,
Lock,
LogOut,
MessageCircle,
Pencil,
Plus,
RefreshCw,
Search,
Trash2,
UserCheck,
Users,
Wallet,
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

setFailureNoticeText((_error, message) => message);

const FIELDS = actionFields<typeof Actions>();

type Student = ApiResponse<typeof api, "listStudents">["students"][number];
type Plan = ApiResponse<typeof api, "listPlans">["plans"][number];
type Payment = ApiResponse<typeof api, "listPayments">["payments"][number];

const PIN_KEY = "painel-dono-pin";

function todayStr(): string {
  const now = new Date();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${m}-${d}`;
}

function fmtDate(iso: string): string {
  const [y = "", m = "", d = ""] = iso.split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

function fmtBRL(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00Z`).getTime();
  const b = new Date(`${toIso}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86400000);
}

function parseBRL(value: string): number | null {
  const s = value.replace(/[^\d.,]/g, "");
  if (!s) return null;
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(normalized);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

type Tone = "ok" | "warn" | "bad" | "off";

function statusOf(s: Student, today: string): { label: string; tone: Tone } {
  if (s.blocked) return { label: "Bloqueado", tone: "off" };
  if (s.expiresOn < today) return { label: "Vencido", tone: "bad" };
  const d = daysBetween(today, s.expiresOn);
  if (d <= 0) return { label: "Vence hoje", tone: "warn" };
  if (d <= 7) return { label: `Vence em ${d} dia${d === 1 ? "" : "s"}`, tone: "warn" };
  return { label: "Ativo", tone: "ok" };
}

const toneClasses: Record<Tone, string> = {
  ok: "bg-[var(--accent)]/15 text-[var(--accent)]",
  warn: "bg-[var(--warn)]/15 text-[var(--warn)]",
  bad: "bg-[var(--danger)]/15 text-[var(--danger)]",
  off: "bg-white/10 text-[var(--dim)]",
};

function waLink(student: Student, pixKey: string): string | null {
  const digits = student.phone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  const full = digits.startsWith("55") ? digits : `55${digits}`;
  const first = student.name.trim().split(/\s+/)[0] ?? student.name;
  const planPart = student.planName ? ` Seu plano ${student.planName} vale até ${fmtDate(student.expiresOn)}.` : "";
  const pixPart = pixKey ? ` Pagamento via Pix: ${pixKey}.` : "";
  const msg = `Olá, ${first}! Seu acesso ao app de treinos está liberado. Seu código de aluno é ${student.code} — digite ele no app para abrir seu treino e seu plano alimentar.${planPart}${pixPart} Qualquer dúvida é só chamar!`;
  return `https://wa.me/${full}?text=${encodeURIComponent(msg)}`;
}

export function App() {
  const [pin, setPin] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(PIN_KEY);
    } catch {
      return null;
    }
  });
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => api.getSetup({}) });
  const verify = useQuery({
    queryKey: ["verify", pin],
    queryFn: () => api.verifyPin({ pin: pin ?? "" }),
    enabled: pin != null && setup.data?.hasPin === true,
  });

  useEffect(() => {
    if (pin != null && verify.data && !verify.data.ok) {
      try {
        sessionStorage.removeItem(PIN_KEY);
      } catch {
        /* ignore */
      }
      setPin(null);
    }
  }, [pin, verify.data]);

  const unlock = (value: string) => {
    try {
      sessionStorage.setItem(PIN_KEY, value);
    } catch {
      /* ignore */
    }
    setPin(value);
  };

  const lock = () => {
    try {
      sessionStorage.removeItem(PIN_KEY);
    } catch {
      /* ignore */
    }
    setPin(null);
  };

  // Auto-lock: 5 minutes without touching the panel and it closes itself,
  // so an unlocked panel left open on a shared phone exposes nothing.
  useEffect(() => {
    if (pin == null) return;
    let timer = window.setTimeout(lock, 5 * 60 * 1000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(lock, 5 * 60 * 1000);
    };
    window.addEventListener("pointerdown", reset);
    window.addEventListener("keydown", reset);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("keydown", reset);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {setup.isPending ? (
        <main className="mx-auto max-w-2xl px-4 py-16">
          <p className="text-[var(--dim)]">Carregando o painel…</p>
        </main>
      ) : setup.error ? (
        <main className="mx-auto max-w-2xl px-4 py-16">
          <p className="text-[var(--danger)]">Não foi possível carregar o painel. Tente de novo em instantes.</p>
        </main>
      ) : pin == null || verify.isPending || verify.data?.ok !== true ? (
        <PinGate hasPin={setup.data?.hasPin === true} onUnlock={unlock} />
      ) : (
        <Panel pin={pin} onLock={lock} />
      )}
    </div>
  );
}

function PinGate({ hasPin, onUnlock }: { hasPin: boolean; onUnlock: (pin: string) => void }) {
  const [value, setValue] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");

  const create = useMutation({
    mutationFn: (p: string) => api.setPin({ pin: p }),
    onSuccess: (_data, p) => onUnlock(p),
    onError: () => setError("Não foi possível criar o PIN. Tente de novo."),
  });
  const check = useMutation({
    mutationFn: (p: string) => api.verifyPin({ pin: p }),
    onSuccess: (data, p) => {
      if (data.ok) onUnlock(p);
      else if (data.lockedSeconds > 0) {
        const mins = Math.max(1, Math.ceil(data.lockedSeconds / 60));
        setError(
          `Muitas tentativas com PIN errado. O painel está bloqueado por ${mins} min para proteger os dados. Aguarde e tente de novo.`,
        );
      } else setError("PIN incorreto. Confira e tente de novo.");
    },
    onError: () => setError("Não foi possível conferir o PIN. Tente de novo."),
  });

  const minLen = hasPin ? 4 : 6;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (!new RegExp(`^\\d{${minLen},8}$`).test(value)) {
      setError(`O PIN precisa ter de ${minLen} a 8 números.`);
      return;
    }
    if (!hasPin) {
      if (value !== confirm) {
        setError("Os dois PINs não são iguais.");
        return;
      }
      create.mutate(value);
    } else {
      check.mutate(value);
    }
  };

  const busy = create.isPending || check.isPending;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-5 py-10">
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6">
        <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)]">
          <Lock className="h-6 w-6" aria-hidden />
        </div>
        <h1 className="font-display text-3xl font-semibold uppercase tracking-wide">
          {hasPin ? "Painel do dono" : "Crie seu PIN de dono"}
        </h1>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {hasPin
            ? "Digite seu PIN para abrir o controle de acessos, assinaturas e Pix. Esta área é só sua — ela não existe no app dos alunos."
            : "Este site é o seu painel de controle: alunos, códigos de acesso, assinaturas e Pix ficam aqui, separados do app dos alunos. Crie um PIN de 6 a 8 números para proteger o painel."}
        </p>
        <form onSubmit={submit} className="mt-5 space-y-3">
          <div>
            <label htmlFor="pin" className="mb-1 block text-sm font-medium">
              {hasPin ? "Seu PIN" : "Novo PIN"}
            </label>
            {hasPin ? (
              <input
                {...FIELDS.verifyPin.pin}
                id="pin"
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                aria-label="Seu PIN"
                value={value}
                onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 8))}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-center text-xl tracking-[0.5em]"
                placeholder="••••"
              />
            ) : (
              <input
                {...FIELDS.setPin.pin}
                id="pin"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                aria-label="Novo PIN"
                value={value}
                onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 8))}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-center text-xl tracking-[0.5em]"
                placeholder="••••"
              />
            )}
          </div>
          {!hasPin && (
            <div>
              <label htmlFor="pin-confirm" className="mb-1 block text-sm font-medium">
                Repita o PIN
              </label>
              <input
                id="pin-confirm"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                aria-label="Repita o PIN"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value.replace(/\D/g, "").slice(0, 8))}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-center text-xl tracking-[0.5em]"
                placeholder="••••"
              />
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || value.length < minLen}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-3 font-semibold text-[var(--on-accent)] disabled:opacity-50"
          >
            <KeyRound className="h-5 w-5" aria-hidden />
            {hasPin ? "Abrir painel" : "Criar PIN e abrir painel"}
          </button>
          {hasPin && (
            <p className="text-center text-xs text-[var(--dim)]">
              Proteção anti-invasão: depois de 5 PINs errados seguidos, o painel bloqueia por um tempo — e fecha
              sozinho após 5 minutos sem uso.
            </p>
          )}
        </form>
      </div>
    </main>
  );
}

type Tab = "alunos" | "assinatura" | "pagamentos";

function Panel({ pin, onLock }: { pin: string; onLock: () => void }) {
  const [tab, setTab] = useState<Tab>("alunos");
  const today = todayStr();
  const queryClient = useQueryClient();

  const dashboard = useQuery({
    queryKey: ["dashboard", pin, today],
    queryFn: () => api.getDashboard({ pin, today }),
  });
  const students = useQuery({
    queryKey: ["students", pin],
    queryFn: () => api.listStudents({ pin }),
  });
  const plans = useQuery({
    queryKey: ["plans", pin],
    queryFn: () => api.listPlans({ pin }),
  });
  const settings = useQuery({
    queryKey: ["settings", pin],
    queryFn: () => api.getSettings({ pin }),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    void queryClient.invalidateQueries({ queryKey: ["students"] });
    void queryClient.invalidateQueries({ queryKey: ["plans"] });
    void queryClient.invalidateQueries({ queryKey: ["payments"] });
    void queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  const d = dashboard.data;
  const pixKey = settings.data?.pixKey ?? "";

  const tabs: { id: Tab; label: string; icon: typeof Users }[] = [
    { id: "alunos", label: "Alunos", icon: Users },
    { id: "assinatura", label: "Planos e Pix", icon: Wallet },
    { id: "pagamentos", label: "Pagamentos", icon: CalendarClock },
  ];

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-28">
      <div className="flex items-center justify-between pt-4">
        <p className="font-display text-lg font-semibold uppercase tracking-widest text-[var(--dim)]">
          Área do dono
        </p>
        <button
          type="button"
          onClick={onLock}
          className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--dim)]"
        >
          <LogOut className="h-4 w-4" aria-hidden /> Sair
        </button>
      </div>

      <section aria-label="Resumo de acessos" className="mt-3">
        {dashboard.isPending ? (
          <p className="text-[var(--dim)]">Carregando o resumo…</p>
        ) : dashboard.error ? (
          <p className="text-[var(--danger)]">Não foi possível carregar o resumo.</p>
        ) : d ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Alunos ativos" value={d.activeCount} icon={<UserCheck className="h-5 w-5" aria-hidden />} />
            <StatCard
              label="Vencendo em 7 dias"
              value={d.expiringSoonCount}
              icon={<BellRing className="h-5 w-5" aria-hidden />}
              tone={d.expiringSoonCount > 0 ? "warn" : undefined}
            />
            <StatCard
              label="Vencidos"
              value={d.expiredCount}
              icon={<CalendarClock className="h-5 w-5" aria-hidden />}
              tone={d.expiredCount > 0 ? "bad" : undefined}
            />
            <StatCard
              label="Bloqueados"
              value={d.blockedCount}
              icon={<Ban className="h-5 w-5" aria-hidden />}
              tone={d.blockedCount > 0 ? "bad" : undefined}
            />
          </div>
        ) : null}
        {d && (
          <p className="mt-3 text-sm text-[var(--dim)]">
            Receita de {monthName(today)}:{" "}
            <strong className="text-[var(--accent)]">{fmtBRL(d.revenueMonthCents)}</strong>
            {" · "}Receita total registrada: <strong className="text-[var(--text)]">{fmtBRL(d.revenueTotalCents)}</strong>
          </p>
        )}
      </section>

      <nav aria-label="Seções do painel" className="mt-5 grid grid-cols-3 gap-2">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            aria-pressed={tab === id}
            className={`flex items-center justify-center gap-1 rounded-lg border px-1.5 py-2.5 text-[13px] font-semibold leading-tight ${
              tab === id
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
                : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <main className="mt-5">
        {tab === "alunos" && (
          <StudentsTab
            pin={pin}
            today={today}
            students={students.data?.students ?? []}
            plans={plans.data?.plans ?? []}
            loading={students.isPending}
            error={students.error != null}
            pixKey={pixKey}
            onChanged={invalidateAll}
          />
        )}
        {tab === "assinatura" && (
          <PlansTab
            pin={pin}
            plans={plans.data?.plans ?? []}
            loading={plans.isPending}
            pixKey={settings.data?.pixKey ?? ""}
            pixName={settings.data?.pixName ?? ""}
            settingsLoading={settings.isPending}
            onChanged={invalidateAll}
          />
        )}
        {tab === "pagamentos" && <PaymentsTab pin={pin} />}
      </main>
    </div>
  );
}

function monthName(today: string): string {
  const d = new Date(`${today}T12:00:00`);
  return d.toLocaleDateString("pt-BR", { month: "long" });
}

function StatCard({
  label,
  value,
  icon,
  tone,
}: {
  label: string;
  value: number;
  icon: ReactNode;
  tone?: "warn" | "bad";
}) {
  const color =
    tone === "warn" ? "text-[var(--warn)]" : tone === "bad" ? "text-[var(--danger)]" : "text-[var(--accent)]";
  return (
    <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
      <div className={`flex items-center gap-1.5 ${color}`}>
        {icon}
        <span className="text-xs font-semibold uppercase tracking-wide">{label}</span>
      </div>
      <p className="font-display mt-1 text-4xl font-bold leading-none">{value}</p>
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)]";
const labelCls = "mb-1 block text-sm font-medium";

function StudentsTab({
  pin,
  today,
  students,
  plans,
  loading,
  error,
  pixKey,
  onChanged,
}: {
  pin: string;
  today: string;
  students: Student[];
  plans: Plan[];
  loading: boolean;
  error: boolean;
  pixKey: string;
  onChanged: () => void;
}) {
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [notice, setNotice] = useState("");

  const filtered = students.filter((s) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return s.name.toLowerCase().includes(q) || s.code.includes(q) || s.phone.includes(q);
  });

  return (
    <section aria-label="Alunos">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dim)]"
            aria-hidden
          />
          <input
            type="search"
            aria-label="Buscar aluno por nome, código ou telefone"
            placeholder="Buscar por nome, código ou telefone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${inputCls} pl-9`}
          />
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          aria-expanded={showForm}
          className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-2 font-semibold text-[var(--on-accent)]"
        >
          <Plus className="h-5 w-5" aria-hidden /> Aluno
        </button>
      </div>

      {notice && (
        <p role="status" className="mt-3 rounded-lg bg-[var(--accent)]/10 px-3 py-2 text-sm text-[var(--accent)]">
          {notice}
        </p>
      )}

      {showForm && (
        <NewStudentForm
          pin={pin}
          today={today}
          plans={plans}
          onDone={(student) => {
            setShowForm(false);
            setNotice(
              `${student.name} cadastrado. Código de acesso: ${student.code} — vale até ${fmtDate(student.expiresOn)}.`,
            );
            onChanged();
          }}
        />
      )}

      {loading ? (
        <p className="mt-6 text-[var(--dim)]">Carregando alunos…</p>
      ) : error ? (
        <p className="mt-6 text-[var(--danger)]">Não foi possível carregar os alunos.</p>
      ) : students.length === 0 ? (
        <div className="mt-6 rounded-[var(--radius)] border border-dashed border-[var(--border)] p-6 text-center">
          <Users className="mx-auto h-8 w-8 text-[var(--dim)]" aria-hidden />
          <p className="mt-2 font-medium">Nenhum aluno cadastrado ainda</p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            Toque em “Aluno” para cadastrar o primeiro: o painel gera o código de 6 dígitos que ele usa no app.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <p className="mt-6 text-[var(--dim)]">Nenhum aluno encontrado para essa busca.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {filtered.map((s) => (
            <StudentCard
              key={s.id}
              pin={pin}
              today={today}
              student={s}
              plans={plans}
              pixKey={pixKey}
              onChanged={onChanged}
              onNotice={setNotice}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function NewStudentForm({
  pin,
  today,
  plans,
  onDone,
}: {
  pin: string;
  today: string;
  plans: Plan[];
  onDone: (student: Student) => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [planId, setPlanId] = useState<string>("");
  const [startsOn, setStartsOn] = useState(today);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");

  const create = useMutation({
    mutationFn: async () =>
      await api.createStudent({
        pin,
        name: name.trim(),
        phone: phone.trim(),
        planId: planId ? Number(planId) : null,
        startsOn,
        notes: notes.trim(),
      }),
    onSuccess: (data) => onDone(data.student),
    onError: () => setError("Não foi possível cadastrar. Confira os dados e tente de novo."),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Informe o nome do aluno.");
      return;
    }
    create.mutate();
  };

  const activePlans = plans.filter((p) => p.active);

  return (
    <form
      onSubmit={submit}
      className="mt-4 space-y-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <h2 className="font-display text-xl font-semibold uppercase tracking-wide">Novo aluno</h2>
      <div>
        <label htmlFor="new-name" className={labelCls}>
          Nome do aluno
        </label>
        <input
          {...FIELDS.createStudent.name}
          id="new-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputCls}
          placeholder="Ex.: Maria Silva"
        />
      </div>
      <div>
        <label htmlFor="new-phone" className={labelCls}>
          WhatsApp (com DDD)
        </label>
        <input
          {...FIELDS.createStudent.phone}
          id="new-phone"
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className={inputCls}
          placeholder="Ex.: 21 99999-9999"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="new-plan" className={labelCls}>
            Plano
          </label>
          <select
            id="new-plan"
            aria-label="Plano do aluno"
            value={planId}
            onChange={(e) => setPlanId(e.target.value)}
            className={inputCls}
          >
            <option value="">Sem plano (30 dias)</option>
            {activePlans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {fmtBRL(p.priceCents)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="new-start" className={labelCls}>
            Início
          </label>
          <input
            id="new-start"
            type="date"
            aria-label="Data de início"
            value={startsOn}
            onChange={(e) => setStartsOn(e.target.value)}
            className={inputCls}
          />
        </div>
      </div>
      <div>
        <label htmlFor="new-notes" className={labelCls}>
          Observações (opcional)
        </label>
        <input
          {...FIELDS.createStudent.notes}
          id="new-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className={inputCls}
          placeholder="Ex.: pagou a primeira no dinheiro"
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={create.isPending}
        className="w-full rounded-lg bg-[var(--accent)] px-4 py-2.5 font-semibold text-[var(--on-accent)] disabled:opacity-50"
      >
        {create.isPending ? "Cadastrando…" : "Cadastrar e gerar código"}
      </button>
    </form>
  );
}

function StudentCard({
  pin,
  today,
  student,
  plans,
  pixKey,
  onChanged,
  onNotice,
}: {
  pin: string;
  today: string;
  student: Student;
  plans: Plan[];
  pixKey: string;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionError, setActionError] = useState("");

  const status = statusOf(student, today);
  const link = waLink(student, pixKey);

  const fail = () => setActionError("Não foi possível concluir. Tente de novo.");

  const block = useMutation({
    mutationFn: async (blocked: boolean) => await api.setStudentBlocked({ pin, id: student.id, blocked }),
    onSuccess: (data) => {
      onNotice(
        data.student.blocked
          ? `${data.student.name} bloqueado — o código dele não abre mais o app.`
          : `${data.student.name} liberado de novo.`,
      );
      onChanged();
    },
    onError: fail,
  });

  const regen = useMutation({
    mutationFn: async () => await api.regenerateCode({ pin, id: student.id }),
    onSuccess: (data) => {
      onNotice(`Novo código de ${data.student.name}: ${data.student.code}. O código antigo não vale mais.`);
      onChanged();
    },
    onError: fail,
  });

  const remove = useMutation({
    mutationFn: async () => await api.deleteStudent({ pin, id: student.id }),
    onSuccess: () => {
      onNotice(`${student.name} removido do painel.`);
      onChanged();
    },
    onError: fail,
  });

  return (
    <li className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold leading-tight">{student.name}</p>
          <p className="text-sm text-[var(--dim)]">
            {student.planName ?? "Sem plano"}
            {" · "}vence {fmtDate(student.expiresOn)}
            {student.phone ? ` · ${student.phone}` : ""}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-wide ${toneClasses[status.tone]}`}
        >
          {status.label}
        </span>
      </div>

      <div className="mt-3 flex items-center gap-2 rounded-lg bg-[var(--bg)] px-3 py-2">
        <KeyRound className="h-4 w-4 shrink-0 text-[var(--dim)]" aria-hidden />
        <span className="text-sm text-[var(--dim)]">Código do aluno</span>
        <span className="ml-auto font-mono text-xl font-bold tracking-[0.3em]">{student.code}</span>
      </div>

      {student.notes && <p className="mt-2 text-sm text-[var(--dim)]">{student.notes}</p>}
      {actionError && (
        <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
          {actionError}
        </p>
      )}

      {editing ? (
        <EditStudentForm
          pin={pin}
          student={student}
          plans={plans}
          onDone={() => {
            setEditing(false);
            onChanged();
          }}
          onCancel={() => setEditing(false)}
        />
      ) : renewing ? (
        <RenewForm
          pin={pin}
          today={today}
          student={student}
          plans={plans}
          onDone={(s) => {
            setRenewing(false);
            onNotice(`${s.name} renovado — novo vencimento: ${fmtDate(s.expiresOn)}.`);
            onChanged();
          }}
          onCancel={() => setRenewing(false)}
        />
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {link ? (
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--on-accent)]"
            >
              <MessageCircle className="h-4 w-4" aria-hidden /> Enviar código
            </a>
          ) : (
            <span className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-2 text-sm text-[var(--dim)]">
              <MessageCircle className="h-4 w-4" aria-hidden /> Sem WhatsApp cadastrado
            </span>
          )}
          <button
            type="button"
            onClick={() => setRenewing(true)}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--accent)]"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden /> Renovar
          </button>
          <button
            type="button"
            onClick={() => block.mutate(!student.blocked)}
            disabled={block.isPending}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50 ${
              student.blocked
                ? "border-[var(--accent)] text-[var(--accent)]"
                : "border-[var(--danger)] text-[var(--danger)]"
            }`}
          >
            <Ban className="h-4 w-4" aria-hidden /> {student.blocked ? "Liberar" : "Bloquear"}
          </button>
          <button
            type="button"
            onClick={() => regen.mutate()}
            disabled={regen.isPending}
            aria-label={`Gerar código novo para ${student.name}`}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-2 text-sm text-[var(--dim)] disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden /> Novo código
          </button>
          <button
            type="button"
            onClick={() => setEditing(true)}
            aria-label={`Editar ${student.name}`}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-2 text-sm text-[var(--dim)]"
          >
            <Pencil className="h-4 w-4" aria-hidden /> Editar
          </button>
          {confirmDelete ? (
            <span className="flex items-center gap-2 rounded-lg border border-[var(--danger)] px-3 py-2 text-sm">
              <span className="text-[var(--danger)]">Excluir {student.name}?</span>
              <button
                type="button"
                onClick={() => remove.mutate()}
                disabled={remove.isPending}
                className="font-bold text-[var(--danger)] disabled:opacity-50"
              >
                Sim, excluir
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="text-[var(--dim)]">
                Cancelar
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label={`Excluir ${student.name}`}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-2 text-sm text-[var(--dim)]"
            >
              <Trash2 className="h-4 w-4" aria-hidden /> Excluir
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function EditStudentForm({
  pin,
  student,
  plans,
  onDone,
  onCancel,
}: {
  pin: string;
  student: Student;
  plans: Plan[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(student.name);
  const [phone, setPhone] = useState(student.phone);
  const [planId, setPlanId] = useState<string>(student.planId ? String(student.planId) : "");
  const [startsOn, setStartsOn] = useState(student.startsOn);
  const [expiresOn, setExpiresOn] = useState(student.expiresOn);
  const [notes, setNotes] = useState(student.notes);
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () =>
      await api.updateStudent({
        pin,
        id: student.id,
        name: name.trim(),
        phone: phone.trim(),
        planId: planId ? Number(planId) : null,
        startsOn,
        expiresOn,
        notes: notes.trim(),
      }),
    onSuccess: onDone,
    onError: () => setError("Não foi possível salvar. Confira os dados e tente de novo."),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Informe o nome do aluno.");
      return;
    }
    if (expiresOn < startsOn) {
      setError("O vencimento não pode ser antes do início.");
      return;
    }
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="mt-3 space-y-3 rounded-lg bg-[var(--surface-2)] p-3">
      <div>
        <label htmlFor={`edit-name-${student.id}`} className={labelCls}>
          Nome
        </label>
        <input
          {...FIELDS.updateStudent.name}
          id={`edit-name-${student.id}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor={`edit-phone-${student.id}`} className={labelCls}>
          WhatsApp (com DDD)
        </label>
        <input
          {...FIELDS.updateStudent.phone}
          id={`edit-phone-${student.id}`}
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor={`edit-plan-${student.id}`} className={labelCls}>
          Plano
        </label>
        <select
          id={`edit-plan-${student.id}`}
          aria-label="Plano do aluno"
          value={planId}
          onChange={(e) => setPlanId(e.target.value)}
          className={inputCls}
        >
          <option value="">Sem plano</option>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} — {fmtBRL(p.priceCents)} / {p.durationDays} dias
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`edit-start-${student.id}`} className={labelCls}>
            Início
          </label>
          <input
            id={`edit-start-${student.id}`}
            type="date"
            aria-label="Data de início"
            value={startsOn}
            onChange={(e) => setStartsOn(e.target.value)}
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor={`edit-exp-${student.id}`} className={labelCls}>
            Vencimento
          </label>
          <input
            id={`edit-exp-${student.id}`}
            type="date"
            aria-label="Data de vencimento"
            value={expiresOn}
            onChange={(e) => setExpiresOn(e.target.value)}
            className={inputCls}
          />
        </div>
      </div>
      <div>
        <label htmlFor={`edit-notes-${student.id}`} className={labelCls}>
          Observações
        </label>
        <input
          {...FIELDS.updateStudent.notes}
          id={`edit-notes-${student.id}`}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className={inputCls}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={save.isPending}
          className="flex-1 rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--on-accent)] disabled:opacity-50"
        >
          {save.isPending ? "Salvando…" : "Salvar"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-[var(--border)] px-4 py-2 text-[var(--dim)]"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

function RenewForm({
  pin,
  today,
  student,
  plans,
  onDone,
  onCancel,
}: {
  pin: string;
  today: string;
  student: Student;
  plans: Plan[];
  onDone: (student: Student) => void;
  onCancel: () => void;
}) {
  const [planId, setPlanId] = useState<string>(student.planId ? String(student.planId) : "");
  const [error, setError] = useState("");
  const chosen = plans.find((p) => String(p.id) === planId);

  const renew = useMutation({
    mutationFn: async () =>
      await api.renewStudent({
        pin,
        id: student.id,
        planId: planId ? Number(planId) : null,
        amountCents: null,
        today,
      }),
    onSuccess: (data) => onDone(data.student),
    onError: () => setError("Não foi possível renovar. Tente de novo."),
  });

  return (
    <div className="mt-3 space-y-3 rounded-lg bg-[var(--surface-2)] p-3">
      <p className="text-sm">
        Registrar pagamento e renovar <strong>{student.name}</strong>
        {chosen ? (
          <>
            {" "}pelo plano {chosen.name} ({fmtBRL(chosen.priceCents)}, +{chosen.durationDays} dias)
          </>
        ) : (
          <> por +30 dias, sem valor registrado</>
        )}
        . Se o aluno estava bloqueado, a renovação libera o acesso.
      </p>
      <div>
        <label htmlFor={`renew-plan-${student.id}`} className={labelCls}>
          Plano da renovação
        </label>
        <select
          id={`renew-plan-${student.id}`}
          aria-label="Plano da renovação"
          value={planId}
          onChange={(e) => setPlanId(e.target.value)}
          className={inputCls}
        >
          <option value="">Sem plano (30 dias, sem valor)</option>
          {plans
            .filter((p) => p.active)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {fmtBRL(p.priceCents)} / {p.durationDays} dias
              </option>
            ))}
        </select>
      </div>
      {error && (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => renew.mutate()}
          disabled={renew.isPending}
          className="flex-1 rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--on-accent)] disabled:opacity-50"
        >
          {renew.isPending ? "Renovando…" : "Confirmar pagamento e renovar"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-[var(--border)] px-4 py-2 text-[var(--dim)]"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}

function PlansTab({
  pin,
  plans,
  loading,
  pixKey,
  pixName,
  settingsLoading,
  onChanged,
}: {
  pin: string;
  plans: Plan[];
  loading: boolean;
  pixKey: string;
  pixName: string;
  settingsLoading: boolean;
  onChanged: () => void;
}) {
  const [notice, setNotice] = useState("");
  const [editingPlan, setEditingPlan] = useState<Plan | null>(null);
  const [showNewPlan, setShowNewPlan] = useState(false);

  return (
    <section aria-label="Assinatura e Pix" className="space-y-6">
      {notice && (
        <p role="status" className="rounded-lg bg-[var(--accent)]/10 px-3 py-2 text-sm text-[var(--accent)]">
          {notice}
        </p>
      )}

      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="font-display text-xl font-semibold uppercase tracking-wide">Receber via Pix</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Sua chave Pix entra na mensagem de boas-vindas que você manda ao aluno pelo WhatsApp. O dinheiro cai
          direto na sua conta, sem intermediário.
        </p>
        {settingsLoading ? (
          <p className="mt-3 text-[var(--dim)]">Carregando…</p>
        ) : (
          <PixForm
            pin={pin}
            initialKey={pixKey}
            initialName={pixName}
            onSaved={() => {
              setNotice("Chave Pix salva.");
              onChanged();
            }}
          />
        )}
      </div>

      <div>
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-semibold uppercase tracking-wide">Planos de assinatura</h2>
          <button
            type="button"
            onClick={() => {
              setEditingPlan(null);
              setShowNewPlan((v) => !v);
            }}
            aria-expanded={showNewPlan}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--on-accent)]"
          >
            <Plus className="h-4 w-4" aria-hidden /> Plano
          </button>
        </div>

        {showNewPlan && (
          <PlanForm
            pin={pin}
            plan={null}
            onDone={() => {
              setShowNewPlan(false);
              setNotice("Plano criado.");
              onChanged();
            }}
            onCancel={() => setShowNewPlan(false)}
          />
        )}

        {loading ? (
          <p className="mt-4 text-[var(--dim)]">Carregando planos…</p>
        ) : plans.length === 0 ? (
          <div className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--border)] p-6 text-center">
            <Wallet className="mx-auto h-8 w-8 text-[var(--dim)]" aria-hidden />
            <p className="mt-2 font-medium">Nenhum plano criado ainda</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              Crie os planos que você vende — por exemplo, Mensal e Trimestral — com preço e duração. Eles aparecem
              na hora de cadastrar e renovar alunos.
            </p>
          </div>
        ) : (
          <ul className="mt-4 space-y-3">
            {plans.map((p) =>
              editingPlan?.id === p.id ? (
                <li key={p.id}>
                  <PlanForm
                    pin={pin}
                    plan={p}
                    onDone={() => {
                      setEditingPlan(null);
                      setNotice(`Plano ${p.name} atualizado.`);
                      onChanged();
                    }}
                    onCancel={() => setEditingPlan(null)}
                  />
                </li>
              ) : (
                <li
                  key={p.id}
                  className="flex items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">
                      {p.name}
                      {!p.active && <span className="ml-2 text-xs font-bold uppercase text-[var(--dim)]">inativo</span>}
                    </p>
                    <p className="text-sm text-[var(--dim)]">
                      {fmtBRL(p.priceCents)} · {p.durationDays} dias
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingPlan(p)}
                    aria-label={`Editar plano ${p.name}`}
                    className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-2 text-sm text-[var(--dim)]"
                  >
                    <Pencil className="h-4 w-4" aria-hidden /> Editar
                  </button>
                  <DeletePlanButton
                    pin={pin}
                    plan={p}
                    onDone={() => {
                      setNotice(`Plano ${p.name} removido.`);
                      onChanged();
                    }}
                  />
                </li>
              ),
            )}
          </ul>
        )}
      </div>
    </section>
  );
}

function PixForm({
  pin,
  initialKey,
  initialName,
  onSaved,
}: {
  pin: string;
  initialKey: string;
  initialName: string;
  onSaved: () => void;
}) {
  const [pixKey, setPixKey] = useState(initialKey);
  const [pixName, setPixName] = useState(initialName);
  const [error, setError] = useState("");

  useEffect(() => {
    setPixKey(initialKey);
  }, [initialKey]);
  useEffect(() => {
    setPixName(initialName);
  }, [initialName]);

  const save = useMutation({
    mutationFn: async () => await api.saveSettings({ pin, pixKey: pixKey.trim(), pixName: pixName.trim() }),
    onSuccess: onSaved,
    onError: () => setError("Não foi possível salvar a chave Pix. Tente de novo."),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="mt-3 space-y-3">
      <div>
        <label htmlFor="pix-key" className={labelCls}>
          Sua chave Pix
        </label>
        <input
          {...FIELDS.saveSettings.pixKey}
          id="pix-key"
          value={pixKey}
          onChange={(e) => setPixKey(e.target.value)}
          className={inputCls}
          placeholder="CPF, celular, e-mail ou chave aleatória"
        />
      </div>
      <div>
        <label htmlFor="pix-name" className={labelCls}>
          Nome do recebedor
        </label>
        <input
          {...FIELDS.saveSettings.pixName}
          id="pix-name"
          value={pixName}
          onChange={(e) => setPixName(e.target.value)}
          className={inputCls}
          placeholder="Ex.: Kaique Goes Sintra"
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={save.isPending}
        className="rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--on-accent)] disabled:opacity-50"
      >
        {save.isPending ? "Salvando…" : "Salvar chave Pix"}
      </button>
    </form>
  );
}

function PlanForm({
  pin,
  plan,
  onDone,
  onCancel,
}: {
  pin: string;
  plan: Plan | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(plan?.name ?? "");
  const [price, setPrice] = useState(
    plan ? (plan.priceCents / 100).toFixed(2).replace(".", ",") : "",
  );
  const [duration, setDuration] = useState(plan ? String(plan.durationDays) : "30");
  const [active, setActive] = useState(plan?.active ?? true);
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () =>
      await api.upsertPlan({
        pin,
        id: plan?.id ?? null,
        name: name.trim(),
        priceCents: parseBRL(price) ?? 0,
        durationDays: Number(duration),
        active,
      }),
    onSuccess: onDone,
    onError: () => setError("Não foi possível salvar o plano. Confira os dados e tente de novo."),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Informe o nome do plano.");
      return;
    }
    if (parseBRL(price) == null) {
      setError("Informe o preço do plano, por exemplo 49,90.");
      return;
    }
    const d = Number(duration);
    if (!Number.isInteger(d) || d < 1) {
      setError("A duração precisa ser de pelo menos 1 dia.");
      return;
    }
    save.mutate();
  };

  return (
    <form
      onSubmit={submit}
      className="mt-4 space-y-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <h3 className="font-display text-lg font-semibold uppercase tracking-wide">
        {plan ? `Editar ${plan.name}` : "Novo plano"}
      </h3>
      <div>
        <label htmlFor={plan ? `plan-name-${plan.id}` : "plan-name-new"} className={labelCls}>
          Nome do plano
        </label>
        <input
          {...FIELDS.upsertPlan.name}
          id={plan ? `plan-name-${plan.id}` : "plan-name-new"}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputCls}
          placeholder="Ex.: Mensal"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={plan ? `plan-price-${plan.id}` : "plan-price-new"} className={labelCls}>
            Preço (R$)
          </label>
          <input
            id={plan ? `plan-price-${plan.id}` : "plan-price-new"}
            inputMode="decimal"
            aria-label="Preço do plano em reais"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            className={inputCls}
            placeholder="49,90"
          />
        </div>
        <div>
          <label htmlFor={plan ? `plan-days-${plan.id}` : "plan-days-new"} className={labelCls}>
            Duração (dias)
          </label>
          <input
            {...FIELDS.upsertPlan.durationDays}
            id={plan ? `plan-days-${plan.id}` : "plan-days-new"}
            type="number"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            className={inputCls}
          />
        </div>
      </div>
      <label className="flex min-h-9 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="h-5 w-5 accent-[var(--accent)]"
        />
        Plano ativo (aparece ao cadastrar e renovar alunos)
      </label>
      {error && (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={save.isPending}
          className="flex-1 rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--on-accent)] disabled:opacity-50"
        >
          {save.isPending ? "Salvando…" : "Salvar plano"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-[var(--border)] px-4 py-2 text-[var(--dim)]"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

function DeletePlanButton({
  pin,
  plan,
  onDone,
}: {
  pin: string;
  plan: Plan;
  onDone: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const remove = useMutation({
    mutationFn: async () => await api.deletePlan({ pin, id: plan.id }),
    onSuccess: onDone,
    onError: () => setConfirm(false),
  });

  if (confirm) {
    return (
      <span className="flex items-center gap-2 text-sm">
        <button
          type="button"
          onClick={() => remove.mutate()}
          disabled={remove.isPending}
          className="font-bold text-[var(--danger)] disabled:opacity-50"
        >
          Excluir?
        </button>
        <button type="button" onClick={() => setConfirm(false)} className="text-[var(--dim)]">
          Não
        </button>
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setConfirm(true)}
      aria-label={`Excluir plano ${plan.name}`}
      className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-2 text-sm text-[var(--dim)]"
    >
      <Trash2 className="h-4 w-4" aria-hidden /> Excluir
    </button>
  );
}

function PaymentsTab({ pin }: { pin: string }) {
  const payments = useQuery({
    queryKey: ["payments", pin],
    queryFn: () => api.listPayments({ pin, limit: 100 }),
  });
  const rows: Payment[] = payments.data?.payments ?? [];

  return (
    <section aria-label="Pagamentos">
      <h2 className="font-display text-xl font-semibold uppercase tracking-wide">Pagamentos registrados</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Cada renovação confirmada na aba Alunos entra aqui com o valor do plano.
      </p>
      {payments.isPending ? (
        <p className="mt-4 text-[var(--dim)]">Carregando pagamentos…</p>
      ) : payments.error ? (
        <p className="mt-4 text-[var(--danger)]">Não foi possível carregar os pagamentos.</p>
      ) : rows.length === 0 ? (
        <div className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--border)] p-6 text-center">
          <CalendarClock className="mx-auto h-8 w-8 text-[var(--dim)]" aria-hidden />
          <p className="mt-2 font-medium">Nenhum pagamento registrado ainda</p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            Quando um aluno pagar e você tocar em “Renovar” no cartão dele, o pagamento aparece aqui.
          </p>
        </div>
      ) : (
        <ul className="mt-4 space-y-2">
          {rows.map((p) => (
            <li
              key={p.id}
              className="flex items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{p.studentName}</p>
                <p className="text-sm text-[var(--dim)]">
                  {fmtDate(p.paidOn)} · {p.method}
                  {p.note ? ` · ${p.note}` : ""}
                </p>
              </div>
              <span className="font-display text-xl font-bold text-[var(--accent)]">{fmtBRL(p.amountCents)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
