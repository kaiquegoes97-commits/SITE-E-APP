import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BookOpenText,
  CalendarDays,
  Check,
  Copy,
  Dumbbell,
  GraduationCap,
  Home,
  LayoutDashboard,
  MonitorSmartphone,
  ShieldCheck,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  Pencil,
  RefreshCw,
  Trash2,
  UserCheck,
  UserX,
  Users,
  UtensilsCrossed,
  Wallet,
  X,
} from "lucide-react";
import { SafeAreaTopScrim, setFailureNoticeText } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import {
  AddButton,
  ExerciseForm,
  ExerciseRow,
  MealForm,
  SettingEditor,
  SubscriberForm,
  WEEKDAYS,
  WEEKDAYS_SHORT,
  btnGhost,
  btnPrimary,
  dateKey,
  fmtDateBR,
  fmtMoney,
  inputCls,
  labelCls,
  mealAppliesOn,
  statusBadge,
  todayKey,
  weekdayIndex,
  type Meal,
  type OwnerState,
  type State,
  type Subscriber,
} from "./components";
import { getOwnerPin, setOwnerPin } from "./owner-session";
import heroImg from "./assets/hero-treino.webp";

setFailureNoticeText((_error, message) => `Algo deu errado: ${message}. Tente de novo.`);

const FIELDS = actionFields<typeof Actions>();

type Tab = "hoje" | "treinos" | "alimentacao";
type PanelTab = "painel" | "alunos" | "treinos" | "alimentacao" | "assinatura" | "guia";

const ALUNO_TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "hoje", label: "Hoje", icon: <Home size={20} /> },
  { id: "treinos", label: "Treinos", icon: <Dumbbell size={20} /> },
  { id: "alimentacao", label: "Comida", icon: <UtensilsCrossed size={20} /> },
];

const PANEL_TABS: { id: PanelTab; label: string; icon: ReactNode }[] = [
  { id: "painel", label: "Visão geral", icon: <LayoutDashboard size={20} /> },
  { id: "alunos", label: "Alunos e acessos", icon: <Users size={20} /> },
  { id: "treinos", label: "Treinos", icon: <Dumbbell size={20} /> },
  { id: "alimentacao", label: "Alimentação", icon: <UtensilsCrossed size={20} /> },
  { id: "assinatura", label: "Assinatura e Pix", icon: <Wallet size={20} /> },
  { id: "guia", label: "Guia do painel", icon: <BookOpenText size={20} /> },
];

function isPanelRoute(): boolean {
  try {
    return window.location.hash.startsWith("#/painel") || window.location.search.includes("painel");
  } catch {
    return false;
  }
}

function nowHHMM(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const STUDENT_CODE_KEY = "gym-student-code";

export function App() {
  const [panel, setPanel] = useState<boolean>(() => isPanelRoute());
  useEffect(() => {
    const onChange = () => setPanel(isPanelRoute());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  // Dois endereços, dois produtos:
  // - endereço normal (sem #/painel) = APP DO ALUNO, e só ele. Nenhum
  //   controle, preço ou entrada do dono existe nesta experiência.
  // - endereço com #/painel no final = SITE DO DONO (painel web), onde
  //   ele controla todos os acessos. O aluno nunca recebe esse endereço.
  return panel ? <OwnerSite /> : <StudentApp />;
}

function useClock() {
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setClock(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  return clock;
}

function useDueMeal(data: State | undefined, clock: Date, dismissed: ReadonlySet<number>) {
  return useMemo(() => {
    if (!data) return null;
    const idx = weekdayIndex(clock);
    const now = nowHHMM(clock);
    const due = data.meals
      .filter((m) => m.reminder && mealAppliesOn(m, idx) && m.time <= now && !dismissed.has(m.id))
      .sort((a, b) => b.time.localeCompare(a.time));
    const first = due[0];
    if (!first) return null;
    const [h = 0, min = 0] = first.time.split(":").map(Number);
    const diffMin = clock.getHours() * 60 + clock.getMinutes() - (h * 60 + min);
    return diffMin <= 180 ? first : null;
  }, [data, clock, dismissed]);
}

function MealReminderBanner({ meal, onDismiss }: { meal: Meal; onDismiss: () => void }) {
  return (
    <div
      role="alert"
      className="fixed inset-x-3 top-3 z-50 mx-auto flex max-w-md items-start gap-3 rounded-3xl border border-[var(--amber)] bg-[#241b06] p-3.5 shadow-2xl"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--amber)] text-black">
        <Bell size={22} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-display text-xl font-bold uppercase leading-none tracking-wide text-[var(--amber)]">
          Hora de comer — {meal.name} · {meal.time}
        </p>
        <p className="mt-1 text-sm text-[#f5e7c8]">{meal.foods}</p>
      </div>
      <button
        type="button"
        aria-label="Dispensar lembrete"
        className="shrink-0 rounded-lg border border-[var(--amber)] p-1.5 text-[var(--amber)]"
        onClick={onDismiss}
      >
        <X size={18} />
      </button>
    </div>
  );
}

// ------------------------------------------------------------ App do aluno
// Esta é a experiência completa que o aluno recebe: código de acesso e,
// depois de liberado, Hoje / Treinos / Comida. Nada do dono mora aqui.

function StudentApp() {
  const [tab, setTab] = useState<Tab>("hoje");
  const [today] = useState(() => new Date());
  const key = dateKey(today);

  const [studentCode, setStudentCode] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(STUDENT_CODE_KEY);
    } catch {
      return null;
    }
  });
  const [accessBlockedNotice, setAccessBlockedNotice] = useState(false);
  const studentValidation = useQuery({
    queryKey: ["studentAccess", studentCode],
    queryFn: () => api.validateStudentAccess({ code: studentCode ?? "" }),
    enabled: !!studentCode,
  });
  useEffect(() => {
    if (studentCode && studentValidation.data && !studentValidation.data.ok) {
      try {
        window.localStorage.removeItem(STUDENT_CODE_KEY);
      } catch {
        // armazenamento indisponível: só limpa o estado
      }
      setStudentCode(null);
      setAccessBlockedNotice(true);
    }
  }, [studentCode, studentValidation.data]);
  const studentGranted = !!studentCode && studentValidation.data?.ok === true;

  // O conteúdo (treinos, refeições e marcações) só é pedido ao servidor
  // depois do código validado, e vai com o código junto: sem um código
  // válido e liberado, o servidor não devolve nada.
  const state = useQuery({
    queryKey: ["state", key, "aluno"],
    queryFn: () => api.getState({ date: key, code: studentCode ?? undefined }),
    enabled: studentGranted,
  });
  const data = state.data;

  const saveStudentCode = (code: string) => {
    try {
      window.localStorage.setItem(STUDENT_CODE_KEY, code);
    } catch {
      // sem armazenamento: vale só nesta sessão
    }
    setStudentCode(code);
    setAccessBlockedNotice(false);
  };
  const clearStudentCode = () => {
    try {
      window.localStorage.removeItem(STUDENT_CODE_KEY);
    } catch {
      // idem
    }
    setStudentCode(null);
  };

  const clock = useClock();
  const [dismissed, setDismissed] = useState<ReadonlySet<number>>(new Set());
  const dueMeal = useDueMeal(data, clock, dismissed);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {dueMeal && studentGranted && (
        <MealReminderBanner meal={dueMeal} onDismiss={() => setDismissed((prev) => new Set(prev).add(dueMeal.id))} />
      )}
      <main className="mx-auto w-full max-w-3xl px-4 pb-32 pt-5">
        {studentGranted && (
          <header className="mb-5 flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] font-display text-2xl font-bold text-[var(--on-accent)]"
            >
              {(studentValidation.data?.name ?? "A").trim().charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-bold leading-tight">
                Olá, {(studentValidation.data?.name ?? "aluno").trim().split(/\s+/)[0]}
              </p>
              <p className="truncate text-sm text-[var(--dim)]">
                {studentValidation.data?.planName ?? "Seu plano"}
                {studentValidation.data?.renewsOn ? ` · válido até ${fmtDateBR(studentValidation.data.renewsOn)}` : ""}
              </p>
            </div>
            <button
              type="button"
              aria-label="Sair neste aparelho"
              title="Sair neste aparelho"
              onClick={clearStudentCode}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
            >
              <LogOut size={19} />
            </button>
          </header>
        )}

        {studentGranted && state.isPending && <p className="py-10 text-center text-[var(--dim)]">Carregando seu app…</p>}
        {studentGranted && state.error && (
          <div className="py-10 text-center">
            <p className="text-[var(--danger)]">Não foi possível carregar os dados.</p>
            <button type="button" className={`${btnGhost} mt-3`} onClick={() => state.refetch()}>
              Tentar de novo
            </button>
          </div>
        )}

        {!studentGranted ? (
          studentCode ? (
            <p className="flex items-center justify-center gap-2 py-16 text-[var(--dim)]">
              <Loader2 size={20} className="animate-spin text-[var(--accent)]" /> Conferindo seu código de acesso…
            </p>
          ) : (
            <AlunoGate blockedNotice={accessBlockedNotice} onValidated={saveStudentCode} />
          )
        ) : (
          data && (
            <>
              {tab === "hoje" && <HojeTab data={data} today={today} readOnly cred={{ code: studentCode ?? undefined }} onGoTab={setTab} />}
              {tab === "treinos" && <TreinosTab data={data} today={today} readOnly cred={{ code: studentCode ?? undefined }} />}
              {tab === "alimentacao" && <AlimentacaoTab data={data} today={today} readOnly />}
            </>
          )
        )}
      </main>

      {studentGranted && (
        <nav aria-label="Navegação principal" className="pointer-events-none fixed inset-x-0 bottom-0 z-40 pb-safe">
          <div className="pointer-events-auto mx-auto mb-3 flex w-[calc(100%-1.5rem)] max-w-md gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-2xl">
            {ALUNO_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-current={tab === t.id ? "page" : undefined}
                onClick={() => setTab(t.id)}
                className={`flex flex-1 flex-col items-center gap-0.5 rounded-full py-2 text-xs font-bold transition-colors ${
                  tab === t.id ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}

// ------------------------------------------------------------ Site do dono
// Painel web separado, em outro endereço (#/painel): é daqui que o dono
// controla todos os acessos, monta treinos e refeições e cuida da
// assinatura. Layout de site, pensado para tela grande, e protegido por PIN.

function OwnerSite() {
  const [tab, setTab] = useState<PanelTab>("painel");
  const [ownerUnlocked, setOwnerUnlocked] = useState(false);
  const [ownerPin, setOwnerPinState] = useState("");
  const [today] = useState(() => new Date());
  const key = dateKey(today);
  const state = useQuery({
    queryKey: ["state", key, "dono"],
    queryFn: () => api.getState({ date: key, pin: ownerPin }),
    enabled: ownerUnlocked && ownerPin.length >= 4,
  });
  const gate = useQuery({
    queryKey: ["ownerGate"],
    queryFn: () => api.getOwnerGate({}),
  });
  const data = state.data;
  const ownerState = useQuery({
    queryKey: ["ownerState"],
    queryFn: () => api.getOwnerState({ pin: ownerPin }),
    enabled: ownerUnlocked && ownerPin.length >= 4,
  });
  const owner = ownerState.data;

  const unlockOwner = (pin: string) => {
    setOwnerPin(pin);
    setOwnerPinState(pin);
    setOwnerUnlocked(true);
  };
  const lockOwner = () => {
    setOwnerPin(null);
    setOwnerPinState("");
    setOwnerUnlocked(false);
    setTab("painel");
  };

  const clock = useClock();
  const [dismissed, setDismissed] = useState<ReadonlySet<number>>(new Set());
  const dueMeal = useDueMeal(data, clock, dismissed);

  if (!ownerUnlocked) {
    return (
      <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:py-14">
          <OwnerGate
            hasPin={gate.data ? gate.data.hasPin : null}
            gateLoading={gate.isPending}
            onRetryGate={() => gate.refetch()}
            onUnlock={unlockOwner}
          />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {dueMeal && (
        <MealReminderBanner meal={dueMeal} onDismiss={() => setDismissed((prev) => new Set(prev).add(dueMeal.id))} />
      )}
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-5 lg:flex-row">
        <aside className="shrink-0 lg:w-64">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-[var(--accent)]">
              <ShieldCheck size={14} /> Painel do dono
            </p>
            <h1 className="mt-3 font-display text-3xl font-bold uppercase leading-none">Controle de acessos</h1>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              Este site é só seu. O app que o aluno recebe é outro endereço, sem nada daqui: sem preços, sem lista de alunos e sem este painel.
            </p>
            <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm leading-relaxed">
              <p className="flex items-start gap-2">
                <MonitorSmartphone size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                <span>
                  <strong>Para você:</strong> guarde este endereço — é o do app com <strong>#/painel</strong> no final. É por ele que você volta ao painel.
                </span>
              </p>
              <p className="mt-2 flex items-start gap-2">
                <GraduationCap size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                <span>
                  <strong>Para o aluno:</strong> mande só o endereço normal, <strong>sem</strong> o #/painel. Ele abre direto no app do aluno.
                </span>
              </p>
            </div>
            <button type="button" className={`${btnGhost} mt-4 w-full`} onClick={lockOwner}>
              <LogOut size={16} /> Bloquear painel
            </button>
          </div>
          <nav aria-label="Navegação do painel" className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-1">
            {PANEL_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-current={tab === t.id ? "page" : undefined}
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm font-semibold ${
                  tab === t.id
                    ? "border-[var(--accent)] bg-[var(--surface-alt)] text-[var(--accent)]"
                    : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </nav>
        </aside>

        <main className="min-w-0 flex-1 pb-10">
          {state.isPending && <p className="py-10 text-center text-[var(--dim)]">Carregando o painel…</p>}
          {state.error && (
            <div className="py-10 text-center">
              <p className="text-[var(--danger)]">Não foi possível carregar os dados.</p>
              <button type="button" className={`${btnGhost} mt-3`} onClick={() => state.refetch()}>
                Tentar de novo
              </button>
            </div>
          )}
          {data && tab === "painel" && (
            owner ? (
              <PanelDashboard owner={owner} data={data} today={today} onGoTab={setTab} />
            ) : (
              <p className="py-10 text-center text-[var(--dim)]">
                {ownerState.isError ? "Não foi possível carregar seus dados. Bloqueie o painel e entre de novo." : "Carregando seus dados…"}
              </p>
            )
          )}
          {data && tab === "treinos" && <TreinosTab data={data} today={today} readOnly={false} cred={{ pin: ownerPin }} />}
          {data && tab === "alimentacao" && <AlimentacaoTab data={data} today={today} readOnly={false} />}
          {tab === "alunos" &&
            (owner ? (
              <AlunosTab owner={owner} />
            ) : (
              <p className="py-10 text-center text-[var(--dim)]">
                {ownerState.isError ? "Não foi possível carregar os alunos. Bloqueie o painel e entre de novo." : "Carregando os alunos…"}
              </p>
            ))}
          {tab === "assinatura" &&
            (owner ? (
              <AssinaturaTab owner={owner} />
            ) : (
              <p className="py-10 text-center text-[var(--dim)]">
                {ownerState.isError ? "Não foi possível carregar a assinatura. Bloqueie o painel e entre de novo." : "Carregando a assinatura…"}
              </p>
            ))}
          {tab === "guia" && <GuiaTab />}
        </main>
      </div>
    </div>
  );
}

function PanelDashboard({
  owner,
  data,
  today,
  onGoTab,
}: {
  owner: OwnerState;
  data: State;
  today: Date;
  onGoTab: (t: PanelTab) => void;
}) {
  const alunos = owner.subscribers;
  const liberados = alunos.filter((s) => s.accessEnabled).length;
  const bloqueados = alunos.length - liberados;
  const ativos = alunos.filter((s) => s.status === "ativo");
  const receita = ativos.reduce((sum, s) => sum + s.amountCents, 0);
  const todayK = todayKey();
  const in7 = dateKey(new Date(Date.now() + 7 * 86_400_000));
  const vencendo = alunos
    .filter((s) => s.renewsOn && s.renewsOn <= in7)
    .sort((a, b) => (a.renewsOn ?? "").localeCompare(b.renewsOn ?? ""));
  const idx = weekdayIndex(today);
  const exerciciosHoje = data.exercises.filter((e) => e.weekday === idx).length;

  return (
    <div className="grid gap-5">
      <header>
        <h2 className="font-display text-4xl font-bold uppercase leading-none">Visão geral</h2>
        <p className="mt-1 text-[var(--dim)]">
          Tudo que você controla por aqui — e que o aluno nunca vê: quem tem acesso, quem pagou e o conteúdo que aparece no app dele.
        </p>
      </header>

      <section aria-label="Resumo de acessos e receita" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display text-4xl font-bold">{alunos.length}</p>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">alunos cadastrados</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display text-4xl font-bold text-[var(--accent)]">{liberados}</p>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">acessos liberados</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display text-4xl font-bold text-[var(--danger)]">{bloqueados}</p>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">acessos bloqueados</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display text-3xl font-bold leading-10">{fmtMoney(receita)}</p>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">receita dos ativos / mês</p>
        </div>
      </section>

      <section aria-label="Atalhos do painel" className="grid gap-2 sm:grid-cols-3">
        <button type="button" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left" onClick={() => onGoTab("alunos")}>
          <Users size={22} className="text-[var(--accent)]" />
          <p className="mt-2 font-display text-2xl font-bold uppercase leading-none">Alunos e acessos</p>
          <p className="mt-1 text-sm text-[var(--dim)]">Cadastrar aluno, liberar ou bloquear o código dele e mandar a mensagem de boas-vindas.</p>
        </button>
        <button type="button" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left" onClick={() => onGoTab("treinos")}>
          <Dumbbell size={22} className="text-[var(--accent)]" />
          <p className="mt-2 font-display text-2xl font-bold uppercase leading-none">Conteúdo do app</p>
          <p className="mt-1 text-sm text-[var(--dim)]">Hoje tem {exerciciosHoje} {exerciciosHoje === 1 ? "exercício" : "exercícios"} e {data.meals.length} {data.meals.length === 1 ? "refeição" : "refeições"} no plano. É isso que aparece para o aluno.</p>
        </button>
        <button type="button" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left" onClick={() => onGoTab("assinatura")}>
          <Wallet size={22} className="text-[var(--accent)]" />
          <p className="mt-2 font-display text-2xl font-bold uppercase leading-none">Assinatura e Pix</p>
          <p className="mt-1 text-sm text-[var(--dim)]">Sua chave Pix, seus preços e quem está em dia, pendente ou inadimplente.</p>
        </button>
      </section>

      {vencendo.length > 0 && (
        <section aria-label="Renovações próximas" className="rounded-2xl border border-[var(--amber)] bg-[#241b06] p-4">
          <p className="font-display text-2xl font-bold uppercase text-[var(--amber)]">Renovações no radar</p>
          <ul className="mt-2 grid gap-1 text-sm text-[#f5e7c8]">
            {vencendo.map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong> — renova em {fmtDateBR(s.renewsOn)}
                {s.renewsOn && s.renewsOn < todayK ? " (vencido)" : ""} · {s.status}
              </li>
            ))}
          </ul>
          <button type="button" className={`${btnGhost} mt-3`} onClick={() => onGoTab("alunos")}>
            Abrir alunos e acessos
          </button>
        </section>
      )}

      {alunos.length === 0 && (
        <p className="rounded-2xl border border-dashed border-[var(--border)] p-4 text-[var(--dim)]">
          Nenhum aluno cadastrado ainda. Comece em “Alunos e acessos”: cadastre o primeiro aluno e o código de acesso dele é gerado na hora.
        </p>
      )}
    </div>
  );
}

// ------------------------------------------------------------- Portão do dono

function OwnerGate({
  hasPin,
  gateLoading,
  onRetryGate,
  onUnlock,
}: {
  hasPin: boolean | null;
  gateLoading: boolean;
  onRetryGate: () => void;
  onUnlock: (pin: string) => void;
}) {
  const queryClient = useQueryClient();
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState("");

  const setup = useMutation({
    mutationFn: () => api.setupOwnerPin({ pin }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ownerGate"] });
      onUnlock(pin);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível criar o PIN."),
  });

  const verify = useMutation({
    mutationFn: () => api.verifyOwnerPin({ pin }),
    onSuccess: (res) => {
      if (res.ok) {
        onUnlock(pin);
      } else {
        setError("PIN incorreto. Confira os números e tente de novo.");
      }
    },
    onError: (e) =>
      setError(
        e instanceof Error && e.message.includes("tentativas")
          ? e.message
          : "Não foi possível conferir o PIN. Tente de novo.",
      ),
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!/^\d{4,6}$/.test(pin)) return setError("O PIN precisa ter de 4 a 6 números.");
    if (hasPin === false) {
      if (pin !== confirmPin) return setError("A confirmação não bate com o PIN. Digite os dois iguais.");
      setError("");
      setup.mutate();
    } else {
      setError("");
      verify.mutate();
    }
  };

  return (
    <div className="grid items-center gap-8 lg:grid-cols-2">
      <div>
        <p className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-[var(--accent)]">
          <ShieldCheck size={14} /> Site do dono
        </p>
        <h1 className="mt-4 font-display text-5xl font-bold uppercase leading-none sm:text-6xl">
          Painel de controle de acessos
        </h1>
        <p className="mt-3 max-w-md text-lg leading-relaxed text-[var(--dim)]">
          É por este site que você cadastra os alunos, libera e bloqueia os códigos, monta os treinos e as refeições e controla quem pagou. O app do aluno é outro endereço e não tem nada disso.
        </p>
        <ul className="mt-5 grid gap-2 text-[15px] leading-relaxed">
          <li className="flex gap-2"><Check size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" /> Cadastre o aluno aqui e o código de acesso dele sai na hora.</li>
          <li className="flex gap-2"><Check size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" /> Bloqueou aqui, o código para de valer no celular do aluno.</li>
          <li className="flex gap-2"><Check size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" /> Para voltar, use sempre este endereço: o do app com <strong>#/painel</strong> no final. Para o aluno, mande só o endereço sem o #/painel.</li>
        </ul>
      </div>
      <section aria-label="Entrar no painel do dono" className="mx-auto w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <p className="flex justify-center text-[var(--accent)]">
          <Lock size={40} />
        </p>
        <h2 className="mt-2 text-center font-display text-4xl font-bold uppercase leading-none">Entrar no painel</h2>
        <p className="mt-2 text-center text-[var(--dim)]">
          {hasPin
            ? "Digite seu PIN para abrir o painel. Este endereço é só seu: o aluno nunca recebe ele."
            : "Primeira vez por aqui: crie um PIN de 4 a 6 números para proteger o seu painel."}
        </p>

        {gateLoading ? (
          <p className="py-6 text-center text-[var(--dim)]">Conferindo…</p>
        ) : hasPin === null ? (
          <div className="py-4 text-center">
            <p className="text-[var(--danger)]">Não foi possível verificar se já existe um PIN.</p>
            <button type="button" className={`${btnGhost} mt-3`} onClick={onRetryGate}>
              Tentar de novo
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-4 grid gap-3">
            <div>
              <label className={labelCls} htmlFor="owner-pin">
                {hasPin ? "Seu PIN" : "Crie seu PIN (4 a 6 números)"}
              </label>
              <input
                {...FIELDS.verifyOwnerPin.pin}
                id="owner-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                className={`${inputCls} text-center text-2xl tracking-[0.5em]`}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="••••"
              />
            </div>
            {hasPin === false && (
              <div>
                <label className={labelCls} htmlFor="owner-pin-confirm">Repita o PIN</label>
                <input
                  id="owner-pin-confirm"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={6}
                  className={`${inputCls} text-center text-2xl tracking-[0.5em]`}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="••••"
                />
              </div>
            )}
            {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
            <button type="submit" className={btnPrimary} disabled={setup.isPending || verify.isPending}>
              <KeyRound size={18} /> {hasPin ? "Entrar no painel" : "Criar PIN e entrar"}
            </button>
            <p className="text-center text-xs text-[var(--dim)]">
              Guarde bem esse PIN: é com ele que você volta ao painel. Dá para trocar o PIN depois, dentro de Assinatura e Pix.
            </p>
          </form>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------- Portão do aluno

function AlunoGate({
  blockedNotice,
  onValidated,
}: {
  blockedNotice: boolean;
  onValidated: (code: string) => void;
}) {
  const [digits, setDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [error, setError] = useState("");
  const code = digits.join("");
  const boxRefs = useRef<(HTMLInputElement | null)[]>([]);

  const validate = useMutation({
    mutationFn: (fullCode: string) => api.validateStudentAccess({ code: fullCode }),
    onSuccess: (res, fullCode) => {
      if (res.ok) {
        onValidated(fullCode);
      } else {
        setError("Código não encontrado ou acesso bloqueado. Confira o código que você recebeu e, se continuar assim, fale com quem te passou o acesso.");
      }
    },
    onError: (e) =>
      setError(
        e instanceof Error && e.message.includes("tentativas")
          ? e.message
          : "Não foi possível conferir o código. Tente de novo.",
      ),
  });

  const focusBox = (i: number) => {
    boxRefs.current[i]?.focus();
    boxRefs.current[i]?.select();
  };

  const setDigit = (i: number, raw: string) => {
    const only = raw.replace(/\D/g, "");
    if (!only) {
      setDigits((prev) => prev.map((d, j) => (j === i ? "" : d)));
      return;
    }
    // Colar o código inteiro (ou digitar rápido) distribui os números.
    const chars = only.slice(0, 6 - i).split("");
    setDigits((prev) => {
      const next = [...prev];
      chars.forEach((c, k) => {
        next[i + k] = c;
      });
      return next;
    });
    focusBox(Math.min(i + chars.length, 5));
  };

  const onBoxKeyDown = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[i] && i > 0) focusBox(i - 1);
    if (e.key === "ArrowLeft" && i > 0) focusBox(i - 1);
    if (e.key === "ArrowRight" && i < 5) focusBox(i + 1);
  };

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!/^\d{6}$/.test(code)) return setError("O código de acesso tem 6 números. Preencha todas as caixinhas.");
    setError("");
    validate.mutate(code);
  };

  return (
    <section aria-label="Acesso do aluno" className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col justify-center py-6">
      <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
        <Dumbbell size={38} />
      </div>
      <h1 className="mt-5 text-center font-display text-5xl font-bold uppercase leading-none tracking-wide">
        Bora treinar?
      </h1>
      <p className="mx-auto mt-3 max-w-xs text-center leading-relaxed text-[var(--dim)]">
        Digite o código de 6 números que você recebeu. Você só digita uma vez: ele fica salvo neste aparelho.
      </p>
      {blockedNotice && (
        <p role="alert" className="mt-4 rounded-2xl border border-[var(--danger)] px-4 py-3 text-center text-sm text-[var(--danger)]">
          Seu acesso foi bloqueado ou o código não vale mais. Fale com quem te passou o acesso para renovar sua assinatura.
        </p>
      )}
      <form onSubmit={submit} className="mt-6 grid gap-4">
        <fieldset>
          <legend className="sr-only">Seu código de acesso, dígito por dígito</legend>
          <div className="flex justify-center gap-2" role="group" aria-label="Código de acesso de 6 números">
            {digits.map((d, i) => (
              <input
                key={i}
                ref={(el) => {
                  boxRefs.current[i] = el;
                }}
                id={i === 0 ? "student-code" : undefined}
                type="text"
                inputMode="numeric"
                autoComplete={i === 0 ? "one-time-code" : "off"}
                aria-label={`Número ${i + 1} do código`}
                maxLength={1}
                value={d}
                onChange={(e) => setDigit(i, e.target.value)}
                onKeyDown={(e) => onBoxKeyDown(i, e)}
                onFocus={(e) => e.target.select()}
                className={`h-14 w-11 rounded-2xl border-2 bg-[var(--surface)] text-center font-display text-3xl font-bold text-[var(--text)] focus:outline-none sm:w-12 ${
                  error ? "border-[var(--danger)]" : "border-[var(--border)] focus:border-[var(--accent)]"
                }`}
              />
            ))}
          </div>
        </fieldset>
        {error && <p role="alert" className="text-center text-sm text-[var(--danger)]">{error}</p>}
        <button
          type="submit"
          disabled={validate.isPending}
          className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-5 text-lg font-bold text-[var(--on-accent)] shadow-lg disabled:opacity-60"
        >
          {validate.isPending ? <Loader2 size={22} className="animate-spin" /> : <KeyRound size={22} />}
          {validate.isPending ? "Conferindo…" : "Abrir meu treino"}
        </button>
        <p className="text-center text-sm text-[var(--dim)]">
          Não tem código? Ele chega na mensagem de boas-vindas depois da assinatura.
        </p>
      </form>
    </section>
  );
}

function ChangePinForm() {
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const change = useMutation({
    mutationFn: () => api.changeOwnerPin({ currentPin, newPin }),
    onSuccess: () => {
      setDone(true);
      setCurrentPin("");
      setNewPin("");
      setConfirmPin("");
      window.setTimeout(() => setDone(false), 2500);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível trocar o PIN."),
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!/^\d{4,6}$/.test(currentPin)) return setError("O PIN atual precisa ter de 4 a 6 números.");
    if (!/^\d{4,6}$/.test(newPin)) return setError("O PIN novo precisa ter de 4 a 6 números.");
    if (newPin !== confirmPin) return setError("A confirmação não bate com o PIN novo.");
    setError("");
    change.mutate();
  };

  const pinInputCls = `${inputCls} tracking-[0.4em]`;

  return (
    <form onSubmit={submit} className="grid gap-2">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div>
          <label className={labelCls} htmlFor="pin-current">PIN atual</label>
          <input {...FIELDS.changeOwnerPin.currentPin} id="pin-current" type="password" inputMode="numeric" autoComplete="off" className={pinInputCls} value={currentPin} onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="••••" />
        </div>
        <div>
          <label className={labelCls} htmlFor="pin-new">PIN novo</label>
          <input {...FIELDS.changeOwnerPin.newPin} id="pin-new" type="password" inputMode="numeric" autoComplete="off" className={pinInputCls} value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="••••" />
        </div>
        <div>
          <label className={labelCls} htmlFor="pin-confirm">Repita o novo</label>
          <input id="pin-confirm" type="password" inputMode="numeric" autoComplete="off" maxLength={6} className={pinInputCls} value={confirmPin} onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="••••" />
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <div>
        <button type="submit" className={btnGhost} disabled={change.isPending}>
          <KeyRound size={16} /> {done ? "PIN trocado ✓" : "Trocar PIN"}
        </button>
      </div>
    </form>
  );
}

// --------------------------------------------------------------------- Hoje

function ProgressRing({ pct, size = 76 }: { pct: number; size?: number }) {
  const stroke = 7;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="Progresso do treino de hoje"
      className="relative shrink-0"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c - (c * pct) / 100}
          className="transition-all duration-500"
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-display text-xl font-bold text-white">
        {pct}%
      </span>
    </div>
  );
}

function HojeTab({ data, today, readOnly, cred, onGoTab }: { data: State; today: Date; readOnly: boolean; cred: { code?: string; pin?: string }; onGoTab: (t: Tab) => void }) {
  const queryClient = useQueryClient();
  const idx = weekdayIndex(today);
  const key = dateKey(today);
  const exercises = data.exercises.filter((e) => e.weekday === idx);
  const doneSet = new Set(data.doneExerciseIds);
  const doneCount = exercises.filter((e) => doneSet.has(e.id)).length;
  const pct = exercises.length ? Math.round((doneCount / exercises.length) * 100) : 0;

  const toggle = useMutation({
    mutationFn: (args: { exerciseId: number; done: boolean }) =>
      api.setCompletion({ exerciseId: args.exerciseId, date: key, done: args.done, code: cred.code, pin: cred.pin }),
    onError: () => {},
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });

  const todaysMeals = data.meals.filter((m) => mealAppliesOn(m, idx));
  const now = nowHHMM(new Date());
  const nextMeal = todaysMeals.find((m) => m.time > now) ?? todaysMeals[0];

  return (
    <div className="grid gap-4">
      <section aria-label="Treino de hoje" className="overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="relative">
          <img src={heroImg} alt="Ilustração de atleta treinando com halteres" className="h-44 w-full object-cover object-top sm:h-52" />
          <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-4">
            <div>
              <p className="text-sm font-semibold text-white/80">
                {today.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}
              </p>
              <h1 className="font-display text-5xl font-bold uppercase leading-none tracking-wide text-white">
                Treino de hoje
              </h1>
              {exercises.length > 0 && (
                <p className="mt-1 font-semibold text-white/85">
                  {doneCount} de {exercises.length} exercícios feitos
                </p>
              )}
            </div>
            {exercises.length > 0 && <ProgressRing pct={pct} />}
          </div>
        </div>
        <div className="p-4">
          {exercises.length > 0 ? (
            <>
              <ul className="grid gap-2">
                {exercises.map((e) => (
                  <ExerciseRow
                    key={e.id}
                    exercise={e}
                    done={doneSet.has(e.id)}
                    onToggleDone={(done) => toggle.mutate({ exerciseId: e.id, done })}
                    showActions={!readOnly}
                  />
                ))}
              </ul>
              {pct === 100 && (
                <p className="mt-3 flex items-center gap-2 rounded-2xl bg-[var(--accent-soft)] px-3 py-2.5 font-bold text-[var(--accent)]">
                  <Check size={20} /> Treino de hoje concluído. Bom trabalho!
                </p>
              )}
            </>
          ) : readOnly ? (
            <p className="leading-relaxed text-[var(--dim)]">Hoje é dia de descanso por aqui. Quando seu treino for montado, ele aparece nesta tela.</p>
          ) : (
            <>
              <p className="text-[var(--dim)]">Nenhum exercício montado para hoje ainda.</p>
              <button type="button" className="mt-2 font-semibold text-[var(--accent)] underline" onClick={() => onGoTab("treinos")}>
                Montar o treino de {(WEEKDAYS[idx] ?? "").toLowerCase()}
              </button>
            </>
          )}
        </div>
      </section>

      {nextMeal && (
        <button
          type="button"
          onClick={() => onGoTab("alimentacao")}
          aria-label={`Ver plano alimentar: próxima refeição ${nextMeal.name} às ${nextMeal.time}`}
          className="flex w-full items-center gap-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
            <UtensilsCrossed size={22} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-bold uppercase tracking-wider text-[var(--dim)]">
              {nextMeal.time > now ? "Próxima refeição" : "Primeira refeição do dia"} · {nextMeal.time}
            </span>
            <span className="block truncate text-lg font-bold leading-tight">{nextMeal.name}</span>
            <span className="block truncate text-sm text-[var(--dim)]">{nextMeal.foods}</span>
          </span>
          {nextMeal.reminder && (
            <span className="flex shrink-0 items-center gap-1 text-sm font-semibold text-[var(--amber)]">
              <Bell size={16} /> {nextMeal.time}
            </span>
          )}
        </button>
      )}

      <section aria-label="Sua semana" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[var(--dim)]">
          <CalendarDays size={16} /> Sua semana
        </p>
        <div className="mt-3 grid grid-cols-7 gap-1.5">
          {WEEKDAYS_SHORT.map((label, i) => {
            const count = data.exercises.filter((e) => e.weekday === i).length;
            const isToday = i === idx;
            return (
              <button
                key={label}
                type="button"
                onClick={() => onGoTab("treinos")}
                aria-label={`${WEEKDAYS[i]}: ${count === 0 ? "dia de descanso" : `${count} exercícios`}`}
                className={`rounded-2xl px-1 py-2.5 text-center ${
                  isToday ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface-alt)]"
                }`}
              >
                <span className={`block text-[11px] font-bold uppercase ${isToday ? "" : "text-[var(--dim)]"}`}>{label}</span>
                <span className="mt-1.5 flex justify-center" aria-hidden="true">
                  <span className={`h-2 w-2 rounded-full ${count > 0 ? (isToday ? "bg-[var(--on-accent)]" : "bg-[var(--accent)]") : "bg-[var(--border)]"}`} />
                </span>
                <span className={`mt-1 block text-[11px] font-semibold ${isToday ? "" : "text-[var(--dim)]"}`}>
                  {count > 0 ? `${count} ex.` : "descanso"}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ Treinos

function TreinosTab({ data, today, readOnly, cred }: { data: State; today: Date; readOnly: boolean; cred: { code?: string; pin?: string } }) {
  const queryClient = useQueryClient();
  const todayIdx = weekdayIndex(today);
  const key = dateKey(today);
  const doneSet = new Set(data.doneExerciseIds);
  const [addingDay, setAddingDay] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [selectedDay, setSelectedDay] = useState(todayIdx);

  const toggle = useMutation({
    mutationFn: (args: { exerciseId: number; done: boolean }) =>
      api.setCompletion({ exerciseId: args.exerciseId, date: key, done: args.done, code: cred.code, pin: cred.pin }),
    onError: () => {},
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });

  // Data (dia do mês) de cada dia desta semana, para o seletor do aluno.
  const monday = new Date(today);
  monday.setDate(today.getDate() - todayIdx);
  const dayDateNum = (i: number) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d.getDate();
  };
  const selectedList = data.exercises.filter((e) => e.weekday === selectedDay);
  const selectedDone = selectedList.filter((e) => doneSet.has(e.id)).length;

  return (
    <div className="grid gap-6">
      <header>
        <h1 className="font-display text-4xl font-bold uppercase leading-none">Treinos da semana</h1>
        <p className="mt-1 text-[var(--dim)]">
          {readOnly
            ? "Toque em um dia para ver o treino dele. No treino de hoje, toque no círculo para marcar o que você já fez."
            : "Monte a lista de cada dia. Toque no círculo para marcar o que já fez hoje."}
        </p>
      </header>
      {readOnly && (
        <div className="grid gap-4">
          <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Escolha o dia da semana">
            {WEEKDAYS_SHORT.map((label, i) => {
              const count = data.exercises.filter((e) => e.weekday === i).length;
              const selected = i === selectedDay;
              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`${WEEKDAYS[i]}, dia ${dayDateNum(i)}: ${count === 0 ? "dia livre" : `${count} exercícios`}`}
                  onClick={() => setSelectedDay(i)}
                  className={`rounded-2xl px-1 py-2 text-center ${
                    selected
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "border border-[var(--border)] bg-[var(--surface)]"
                  }`}
                >
                  <span className={`block text-[11px] font-bold uppercase ${selected ? "" : "text-[var(--dim)]"}`}>{label}</span>
                  <span className="block font-display text-2xl font-bold leading-tight">{dayDateNum(i)}</span>
                  <span className={`block text-[10px] font-semibold ${selected ? "" : "text-[var(--dim)]"}`}>
                    {count > 0 ? `${count} ex.` : "livre"}
                  </span>
                </button>
              );
            })}
          </div>
          <section aria-label={`Treino de ${WEEKDAYS[selectedDay]}`} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-3xl font-bold uppercase leading-none">
                {WEEKDAYS[selectedDay]}
                {selectedDay === todayIdx && (
                  <span className="ml-2 rounded-full bg-[var(--accent)] px-2 py-0.5 align-middle font-sans text-xs font-bold uppercase text-[var(--on-accent)]">hoje</span>
                )}
              </h2>
              <span className="text-sm text-[var(--dim)]">
                {selectedList.length} {selectedList.length === 1 ? "exercício" : "exercícios"}
              </span>
            </div>
            {selectedList.length > 0 ? (
              <>
                <ul className="mt-3 grid gap-2">
                  {selectedList.map((e) => (
                    <ExerciseRow
                      key={e.id}
                      exercise={e}
                      done={selectedDay === todayIdx ? doneSet.has(e.id) : undefined}
                      onToggleDone={
                        selectedDay === todayIdx ? (done) => toggle.mutate({ exerciseId: e.id, done }) : undefined
                      }
                      showActions={false}
                    />
                  ))}
                </ul>
                {selectedDay === todayIdx && (
                  <p className="mt-3 text-sm font-semibold text-[var(--dim)]">
                    {selectedDone} de {selectedList.length} feitos hoje
                    {selectedDone === selectedList.length ? " — treino completo!" : ""}
                  </p>
                )}
              </>
            ) : (
              <p className="mt-2 leading-relaxed text-[var(--dim)]">Dia livre — nenhum exercício por aqui. Aproveite para descansar.</p>
            )}
          </section>
        </div>
      )}
      {!readOnly && WEEKDAYS.map((dayName, i) => {
        const list = data.exercises.filter((e) => e.weekday === i);
        const isToday = i === todayIdx;
        return (
          <section key={dayName} aria-label={`Treino de ${dayName}`} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-3xl font-bold uppercase leading-none">
                {dayName}
                {isToday && <span className="ml-2 rounded-full bg-[var(--accent)] px-2 py-0.5 align-middle font-sans text-xs font-bold uppercase text-[var(--on-accent)]">hoje</span>}
              </h2>
              <span className="text-sm text-[var(--dim)]">{list.length} {list.length === 1 ? "exercício" : "exercícios"}</span>
            </div>
            {list.length > 0 ? (
              <ul className="mt-3 grid gap-2">
                {list.map((e) =>
                  !readOnly && editingId === e.id ? (
                    <li key={e.id}>
                      <ExerciseForm weekdayIdx={i} exercise={e} onClose={() => setEditingId(null)} />
                    </li>
                  ) : (
                    <ExerciseRow
                      key={e.id}
                      exercise={e}
                      done={isToday ? doneSet.has(e.id) : undefined}
                      onToggleDone={isToday ? (done) => toggle.mutate({ exerciseId: e.id, done }) : undefined}
                      onEdit={!readOnly ? () => setEditingId(e.id) : undefined}
                      showActions={!readOnly}
                    />
                  ),
                )}
              </ul>
            ) : (
              <p className="mt-2 text-[var(--dim)]">Dia livre — nenhum exercício por aqui.</p>
            )}
            {!readOnly && (
              <div className="mt-3">
                {addingDay === i ? (
                  <ExerciseForm weekdayIdx={i} onClose={() => setAddingDay(null)} />
                ) : (
                  <AddButton label={`Adicionar exercício em ${dayName.toLowerCase()}`} onClick={() => setAddingDay(i)} />
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

// -------------------------------------------------------------- Alimentação

/** Linha do dia do aluno: refeições em ordem de horário, com a próxima
 * refeição de hoje destacada. Somente leitura. */
function StudentMealsTimeline({ meals, idx }: { meals: Meal[]; idx: number }) {
  const now = nowHHMM(new Date());
  const todays = meals.filter((m) => mealAppliesOn(m, idx));
  const nextId = (todays.find((m) => m.time > now) ?? todays[0])?.id;
  return (
    <ol className="relative grid gap-2">
      {meals.map((meal) => {
        const appliesToday = mealAppliesOn(meal, idx);
        const isNext = appliesToday && meal.id === nextId;
        return (
          <li
            key={meal.id}
            className={`flex gap-3 rounded-3xl border p-3.5 ${
              isNext ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface)]"
            }`}
          >
            <div className="w-14 shrink-0 text-center">
              <span className={`font-display text-2xl font-bold leading-none ${isNext ? "text-[var(--accent)]" : ""}`}>
                {meal.time}
              </span>
              <span className="mx-auto mt-2 block h-2 w-2 rounded-full bg-[var(--accent)]" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1 border-l border-[var(--border)] pl-3">
              <p className="flex flex-wrap items-center gap-2 font-bold leading-tight">
                {meal.name}
                {isNext && (
                  <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-bold uppercase text-[var(--on-accent)]">
                    próxima
                  </span>
                )}
                {!isNext && appliesToday && (
                  <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-bold uppercase text-[var(--accent)]">
                    hoje
                  </span>
                )}
              </p>
              <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">{meal.foods}</p>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--dim)]">
                <span>{meal.weekdays.length === 0 ? "Todos os dias" : meal.weekdays.map((d) => WEEKDAYS_SHORT[d]).join(" · ")}</span>
                {meal.reminder && (
                  <span className="flex items-center gap-1 font-semibold text-[var(--amber)]">
                    <Bell size={13} /> lembrete às {meal.time}
                  </span>
                )}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function AlimentacaoTab({ data, today, readOnly }: { data: State; today: Date; readOnly: boolean }) {
  const idx = weekdayIndex(today);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const del = useMutation({
    mutationFn: (id: number) => api.deleteMeal({ pin: getOwnerPin(), id }),
    onError: () => {},
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });
  const [confirmId, setConfirmId] = useState<number | null>(null);

  return (
    <div className="grid gap-5">
      <header>
        <h1 className="font-display text-4xl font-bold uppercase leading-none">Plano alimentar</h1>
        <p className="mt-1 text-[var(--dim)]">
          {readOnly
            ? "O que comer em cada refeição e o horário: no horário marcado, o lembrete aparece na tela do celular com o prato da vez."
            : "Cadastre o que comer em cada refeição e o horário: no horário marcado, o lembrete aparece na tela do celular com o prato da vez."}
        </p>
      </header>

      {data.meals.length === 0 && !adding && (
        <p className="rounded-2xl border border-dashed border-[var(--border)] p-4 text-[var(--dim)]">
          {readOnly
            ? "Nenhuma refeição por aqui ainda. Quando seu plano alimentar for montado, ele aparece nesta tela."
            : "Nenhuma refeição cadastrada ainda. Adicione o café da manhã para começar."}
        </p>
      )}

      {readOnly && data.meals.length > 0 ? (
        <StudentMealsTimeline meals={data.meals} idx={idx} />
      ) : (
      <ul className="grid gap-2">
        {data.meals.map((meal: Meal) => {
          const appliesToday = mealAppliesOn(meal, idx);
          if (!readOnly && editingId === meal.id) {
            return (
              <li key={meal.id}>
                <MealForm meal={meal} onClose={() => setEditingId(null)} />
              </li>
            );
          }
          return (
            <li key={meal.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
              <div className="flex items-start gap-3">
                <span className="font-display text-3xl font-bold leading-none text-[var(--accent)]">{meal.time}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold leading-tight">
                    {meal.name}
                    {appliesToday && <span className="ml-2 rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-xs font-bold uppercase text-[var(--accent)]">hoje</span>}
                  </p>
                  <p className="text-sm text-[var(--dim)]">{meal.foods}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--dim)]">
                    <span>{meal.weekdays.length === 0 ? "Todos os dias" : meal.weekdays.map((d) => WEEKDAYS_SHORT[d]).join(" · ")}</span>
                    {meal.reminder ? (
                      <span className="flex items-center gap-1 text-[var(--amber)]"><Bell size={13} /> lembrete às {meal.time}</span>
                    ) : (
                      <span>sem lembrete</span>
                    )}
                  </p>
                </div>
                {!readOnly &&
                  (confirmId === meal.id ? (
                    <span className="flex shrink-0 items-center gap-1">
                      <button type="button" className="rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-sm font-semibold text-black" onClick={() => del.mutate(meal.id)}>
                        Excluir
                      </button>
                      <button type="button" className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm" onClick={() => setConfirmId(null)}>
                        Não
                      </button>
                    </span>
                  ) : (
                    <span className="flex shrink-0 gap-1">
                      <button type="button" aria-label={`Editar ${meal.name}`} title="Editar" onClick={() => setEditingId(meal.id)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--dim)]">
                        <Pencil size={16} />
                      </button>
                      <button type="button" aria-label={`Excluir ${meal.name}`} title="Excluir" onClick={() => setConfirmId(meal.id)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--danger)]">
                        <Trash2 size={16} />
                      </button>
                    </span>
                  ))}
              </div>
            </li>
          );
        })}
      </ul>
      )}

      {!readOnly &&
        (adding ? (
          <MealForm onClose={() => setAdding(false)} />
        ) : (
          <AddButton label="Adicionar refeição" onClick={() => setAdding(true)} />
        ))}
    </div>
  );
}

// ------------------------------------------------------------------- Alunos

function accessBadge(enabled: boolean) {
  return enabled ? (
    <span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-[var(--on-accent)]">
      Acesso liberado
    </span>
  ) : (
    <span className="rounded-full bg-[var(--danger)] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-black">
      Acesso bloqueado
    </span>
  );
}

function accessMessage(s: Subscriber): string {
  const first = s.name.trim().split(/\s+/)[0] ?? s.name;
  return [
    `Olá, ${first}! Seu acesso ao meu app de academia está liberado.`,
    "",
    "No app você encontra:",
    "- Seu treino da semana, dia a dia, para marcar o que já fez",
    "- Seu plano alimentar, com lembrete na tela na hora de cada refeição",
    "",
    "Para entrar: abra o app pelo link que te mandei aqui na conversa e digite seu código de acesso:",
    `Código: ${s.accessCode ?? "— peça o código para mim"}`,
    "Você só digita uma vez: ele fica salvo no seu celular.",
    `Seu plano: ${s.planName}${s.renewsOn ? ` — válido até ${fmtDateBR(s.renewsOn)}` : ""}.`,
    "Qualquer dúvida, me chama por aqui!",
  ].join("\n");
}

function waLink(s: Subscriber, message: string): string | null {
  const digits = (s.contact ?? "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 13) return null;
  const full = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${full}?text=${encodeURIComponent(message)}`;
}

function AlunosTab({ owner }: { owner: OwnerState }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["state"] });
    queryClient.invalidateQueries({ queryKey: ["ownerState"] });
  };

  const del = useMutation({
    mutationFn: (id: number) => api.deleteSubscriber({ pin: getOwnerPin(), id }),
    onError: () => {},
    onSettled: invalidate,
  });
  const toggleAccess = useMutation({
    mutationFn: (args: { id: number; accessEnabled: boolean }) =>
      api.setSubscriberAccess({ pin: getOwnerPin(), ...args }),
    onError: () => {},
    onSettled: invalidate,
  });
  const regen = useMutation({
    mutationFn: (id: number) => api.regenerateStudentCode({ pin: getOwnerPin(), id }),
    onError: () => {},
    onSettled: invalidate,
  });

  const alunos = owner.subscribers;
  const liberados = alunos.filter((s) => s.accessEnabled).length;
  const bloqueados = alunos.length - liberados;
  const defaultAmount = owner.settings["price_mensal"] ?? "";

  const copyMessage = async (s: Subscriber) => {
    try {
      await navigator.clipboard.writeText(accessMessage(s));
      setCopiedId(s.id);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setCopiedId(null);
    }
  };

  return (
    <div className="grid gap-6">
      <header>
        <h1 className="font-display text-4xl font-bold uppercase leading-none">Alunos e acessos</h1>
        <p className="mt-1 text-[var(--dim)]">
          Cadastre quem assinou: cada aluno ganha um código de acesso só dele, gerado na hora. É esse código que abre o app dele — sem login e sem senha. Bloqueou aqui neste painel, o código para de valer no celular dele na próxima abertura.
        </p>
      </header>

      <section aria-label="Resumo dos alunos" className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
          <p className="font-display text-4xl font-bold">{alunos.length}</p>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">cadastrados</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
          <p className="font-display text-4xl font-bold text-[var(--accent)]">{liberados}</p>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">acesso liberado</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
          <p className="font-display text-4xl font-bold text-[var(--danger)]">{bloqueados}</p>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">acesso bloqueado</p>
        </div>
      </section>

      {alunos.length === 0 && !adding && (
        <p className="rounded-2xl border border-dashed border-[var(--border)] p-4 text-[var(--dim)]">
          Nenhum aluno cadastrado ainda. Quando o primeiro cliente pagar, cadastre ele aqui e libere o acesso.
        </p>
      )}

      <ul className="grid gap-2">
        {alunos.map((s: Subscriber) => {
          if (editingId === s.id) {
            return (
              <li key={s.id}>
                <SubscriberForm subscriber={s} onClose={() => setEditingId(null)} />
              </li>
            );
          }
          const link = waLink(s, accessMessage(s));
          return (
            <li key={s.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold leading-tight">
                    {s.name} {statusBadge(s.status)} {accessBadge(s.accessEnabled)}
                  </p>
                  <p className="text-sm text-[var(--dim)]">
                    {s.planName} · {fmtMoney(s.amountCents)}
                    {s.contact ? ` · ${s.contact}` : ""}
                  </p>
                  <p className="text-xs text-[var(--dim)]">
                    Início: {fmtDateBR(s.startedOn)} · Renova: {fmtDateBR(s.renewsOn)}
                  </p>
                  <p className="mt-1 text-sm">
                    <span className="text-[var(--dim)]">Código de acesso:</span>{" "}
                    <span className="font-display text-xl font-bold tracking-[0.2em] text-[var(--accent)]">{s.accessCode ?? "—"}</span>
                  </p>
                </div>
                {confirmId === s.id ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <button type="button" className="rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-sm font-semibold text-black" onClick={() => del.mutate(s.id)}>
                      Excluir
                    </button>
                    <button type="button" className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm" onClick={() => setConfirmId(null)}>
                      Não
                    </button>
                  </span>
                ) : (
                  <span className="flex shrink-0 gap-1">
                    <button type="button" aria-label={`Editar ${s.name}`} title="Editar" onClick={() => setEditingId(s.id)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--dim)]">
                      <Pencil size={16} />
                    </button>
                    <button type="button" aria-label={`Excluir ${s.name}`} title="Excluir" onClick={() => setConfirmId(s.id)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--danger)]">
                      <Trash2 size={16} />
                    </button>
                  </span>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={s.accessEnabled}
                  aria-label={`${s.accessEnabled ? "Bloquear" : "Liberar"} acesso de ${s.name}`}
                  className={s.accessEnabled ? btnGhost : btnPrimary}
                  onClick={() => toggleAccess.mutate({ id: s.id, accessEnabled: !s.accessEnabled })}
                  disabled={toggleAccess.isPending}
                >
                  {s.accessEnabled ? <UserX size={16} /> : <UserCheck size={16} />}
                  {s.accessEnabled ? "Bloquear acesso" : "Liberar acesso"}
                </button>
                <button
                  type="button"
                  aria-label={`Gerar novo código para ${s.name}`}
                  className={btnGhost}
                  onClick={() => regen.mutate(s.id)}
                  disabled={regen.isPending}
                >
                  <RefreshCw size={16} /> Novo código
                </button>
                <button type="button" className={btnGhost} onClick={() => copyMessage(s)}>
                  <Copy size={16} /> {copiedId === s.id ? "Mensagem copiada!" : "Copiar mensagem"}
                </button>
                {link && (
                  <a href={link} target="_blank" rel="noreferrer" className={btnGhost} aria-label={`Enviar mensagem de acesso para ${s.name} no WhatsApp`}>
                    <MessageCircle size={16} /> WhatsApp
                  </a>
                )}
              </div>
              {!link && s.contact && (
                <p className="mt-2 text-xs text-[var(--dim)]">
                  Para o botão de WhatsApp aparecer, o contato precisa ser o número com DDD.
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <div>
        {adding ? (
          <SubscriberForm defaultAmount={defaultAmount} onClose={() => setAdding(false)} />
        ) : (
          <AddButton label="Cadastrar aluno" onClick={() => setAdding(true)} />
        )}
      </div>
    </div>
  );
}

// --------------------------------------------------------------- Assinatura

function AssinaturaTab({ owner }: { owner: OwnerState }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const del = useMutation({
    mutationFn: (id: number) => api.deleteSubscriber({ pin: getOwnerPin(), id }),
    onError: () => {},
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["state"] });
      queryClient.invalidateQueries({ queryKey: ["ownerState"] });
    },
  });

  const subs = owner.subscribers;
  const active = subs.filter((s) => s.status === "ativo");
  const monthly = active.reduce((sum, s) => sum + s.amountCents, 0);
  const todayK = todayKey();
  const in7 = dateKey(new Date(Date.now() + 7 * 86_400_000));
  const dueSoon = subs.filter((s) => s.renewsOn && s.renewsOn <= in7 && s.status !== "ativo");
  const overdue = subs.filter((s) => s.renewsOn && s.renewsOn < todayK && s.status !== "ativo");
  const pixKey = owner.settings["pix_key"] ?? "";
  const defaultAmount = owner.settings["price_mensal"] ?? "";

  const copyPix = async () => {
    try {
      await navigator.clipboard.writeText(pixKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="grid gap-6">
      <header>
        <h1 className="font-display text-4xl font-bold uppercase leading-none">Assinatura</h1>
        <p className="mt-1 text-[var(--dim)]">Só existe neste painel web: seus preços, sua chave Pix e o controle de quem está pagando. Nada disso existe no app do aluno.</p>
      </header>

      <section aria-label="Resumo" className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
          <p className="font-display text-4xl font-bold text-[var(--accent)]">{active.length}</p>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">assinantes ativos</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
          <p className="font-display text-4xl font-bold">{subs.length}</p>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">cadastrados</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
          <p className="font-display text-3xl font-bold leading-10">{fmtMoney(monthly)}</p>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">receita dos ativos</p>
        </div>
      </section>

      {(overdue.length > 0 || dueSoon.length > 0) && (
        <section aria-label="Renovações" className="rounded-2xl border border-[var(--amber)] bg-[#241b06] p-4">
          <p className="font-display text-2xl font-bold uppercase text-[var(--amber)]">Renovações no radar</p>
          <ul className="mt-2 grid gap-1 text-sm text-[#f5e7c8]">
            {subs
              .filter((s) => s.renewsOn && s.renewsOn <= in7)
              .sort((a, b) => (a.renewsOn ?? "").localeCompare(b.renewsOn ?? ""))
              .map((s) => (
                <li key={s.id}>
                  <strong>{s.name}</strong> — renova em {fmtDateBR(s.renewsOn)}
                  {s.renewsOn && s.renewsOn < todayK ? " (vencido)" : ""} · {STATUS_TEXT[s.status]}
                </li>
              ))}
          </ul>
        </section>
      )}

      <section aria-label="Receber pagamentos" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="flex items-center gap-2 font-display text-2xl font-bold uppercase">
          <Wallet size={22} className="text-[var(--accent)]" /> Receber o dinheiro
        </h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          O cliente paga pela sua chave Pix, você confere o comprovante e marca o assinante como ativo aqui embaixo. Simples e sem taxa de intermediário.
        </p>
        <div className="mt-3 grid gap-4">
          <div>
            <SettingEditor
              key={`pix-${pixKey}`}
              settingKey="pix_key"
              label="Sua chave Pix"
              hint="A chave que você passa para o cliente pagar (CPF, e-mail, telefone ou chave aleatória)."
              initial={pixKey}
              placeholder="Ex.: seuemail@exemplo.com"
            />
            {pixKey && (
              <button type="button" className={`${btnGhost} mt-2`} onClick={copyPix}>
                <Copy size={16} /> {copied ? "Copiada!" : "Copiar chave Pix"}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <SettingEditor key={`pm-${owner.settings["price_mensal"] ?? ""}`} settingKey="price_mensal" label="Preço mensal (R$)" initial={owner.settings["price_mensal"] ?? ""} placeholder="29,90" />
            <SettingEditor key={`pt-${owner.settings["price_trimestral"] ?? ""}`} settingKey="price_trimestral" label="Preço trimestral (R$)" initial={owner.settings["price_trimestral"] ?? ""} placeholder="74,90" />
            <SettingEditor key={`pa-${owner.settings["price_anual"] ?? ""}`} settingKey="price_anual" label="Preço anual (R$)" initial={owner.settings["price_anual"] ?? ""} placeholder="239,90" />
          </div>
          <SettingEditor
            key={`pitch-${owner.settings["sales_pitch"] ?? ""}`}
            settingKey="sales_pitch"
            label="Texto de divulgação"
            hint="Sua mensagem pronta para mandar no WhatsApp/Instagram quando alguém perguntar do app. Edite e copie quando precisar."
            initial={owner.settings["sales_pitch"] ?? ""}
            placeholder="Ex.: Treino da semana montado + plano alimentar com lembrete no celular. Assinatura mensal, chama no privado!"
            multiline
          />
        </div>
      </section>

      <section aria-label="PIN do dono" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="flex items-center gap-2 font-display text-2xl font-bold uppercase">
          <KeyRound size={22} className="text-[var(--accent)]" /> PIN do dono
        </h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          É o PIN que abre este painel web. Troque se você contou para alguém ou quer um número mais fácil de lembrar.
        </p>
        <div className="mt-3">
          <ChangePinForm />
        </div>
      </section>

      <section aria-label="Assinantes">
        <h2 className="flex items-center gap-2 font-display text-2xl font-bold uppercase">
          <Users size={22} className="text-[var(--accent)]" /> Assinantes
        </h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          É a mesma lista da aba Alunos: aqui você acompanha o pagamento; lá você libera o acesso e manda a mensagem de boas-vindas.
        </p>
        {subs.length === 0 && !adding && (
          <p className="mt-2 rounded-2xl border border-dashed border-[var(--border)] p-4 text-[var(--dim)]">
            Nenhum assinante cadastrado ainda. Quando o primeiro cliente pagar, cadastre ele aqui.
          </p>
        )}
        <ul className="mt-3 grid gap-2">
          {subs.map((s: Subscriber) => {
            if (editingId === s.id) {
              return (
                <li key={s.id}>
                  <SubscriberForm subscriber={s} onClose={() => setEditingId(null)} />
                </li>
              );
            }
            return (
              <li key={s.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold leading-tight">
                      {s.name} {statusBadge(s.status)} {accessBadge(s.accessEnabled)}
                    </p>
                    <p className="text-sm text-[var(--dim)]">
                      {s.planName} · {fmtMoney(s.amountCents)}
                      {s.contact ? ` · ${s.contact}` : ""}
                    </p>
                    <p className="text-xs text-[var(--dim)]">
                      Início: {fmtDateBR(s.startedOn)} · Renova: {fmtDateBR(s.renewsOn)}
                    </p>
                  </div>
                  {confirmId === s.id ? (
                    <span className="flex shrink-0 items-center gap-1">
                      <button type="button" className="rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-sm font-semibold text-black" onClick={() => del.mutate(s.id)}>
                        Excluir
                      </button>
                      <button type="button" className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm" onClick={() => setConfirmId(null)}>
                        Não
                      </button>
                    </span>
                  ) : (
                    <span className="flex shrink-0 gap-1">
                      <button type="button" aria-label={`Editar ${s.name}`} title="Editar" onClick={() => setEditingId(s.id)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--dim)]">
                        <Pencil size={16} />
                      </button>
                      <button type="button" aria-label={`Excluir ${s.name}`} title="Excluir" onClick={() => setConfirmId(s.id)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--danger)]">
                        <Trash2 size={16} />
                      </button>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="mt-3">
          {adding ? (
            <SubscriberForm defaultAmount={defaultAmount} onClose={() => setAdding(false)} />
          ) : (
            <AddButton label="Cadastrar assinante" onClick={() => setAdding(true)} />
          )}
        </div>
      </section>
    </div>
  );
}

const STATUS_TEXT: Record<Subscriber["status"], string> = {
  ativo: "ativo",
  pendente: "pendente",
  inadimplente: "inadimplente",
};

// --------------------------------------------------------------------- Guia

function GuiaTab() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="font-display text-4xl font-bold uppercase leading-none">Guia do painel</h1>
        <p className="mt-1 text-[var(--dim)]">Como transformar o app em renda usando este painel: o passo a passo e as ideias para vender a assinatura. Este guia só existe aqui, no seu site.</p>
      </header>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="font-display text-2xl font-bold uppercase text-[var(--accent)]">Como funciona a separação</h2>
        <ul className="mt-2 grid gap-2 text-[15px] leading-relaxed">
          <li><strong>Dois endereços, dois produtos:</strong> o app do aluno e este painel são o mesmo sistema, mas em endereços diferentes. O aluno recebe só o endereço normal e vê apenas a tela do código dele, o treino e a comida — não existe botão, link, preço ou lista de alunos no app dele.</li>
          <li><strong>Seu painel:</strong> é o endereço do app com <strong>#/painel</strong> no final, protegido pelo seu PIN. Guarde esse endereço só para você (favorito no navegador) e nunca mande ele para um aluno: é por ele que você controla tudo.</li>
          <li><strong>Acesso de verdade:</strong> cada aluno tem um código individual gerado no cadastro. Bloquear o aluno em “Alunos e acessos” faz o código parar de valer na próxima abertura do app dele; gerar um código novo aposenta o antigo na hora. Quem não tem código válido não abre o app do aluno.</li>
          <li><strong>Conteúdo compartilhado:</strong> o treino da semana e o plano alimentar que você monta aqui no painel são os que aparecem no app de todos os alunos. O aluno só marca o que fez e recebe os lembretes — ele não edita nada.</li>
          <li><strong>Banco de dados:</strong> tudo fica salvo no banco de dados — treinos, refeições, marcações e alunos não se perdem ao fechar.</li>
        </ul>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="font-display text-2xl font-bold uppercase text-[var(--accent)]">Passo a passo para colocar em prática</h2>
        <ol className="mt-2 grid list-none gap-3 text-[15px] leading-relaxed">
          {[
            ["1. Defina seus preços", "Em Assinatura e Pix, preencha o preço mensal, trimestral e anual. Comece simples: um valor mensal que caiba no bolso de quem treina na sua academia ou no seu bairro."],
            ["2. Cadastre sua chave Pix", "Na mesma área, salve sua chave Pix. É por ela que o cliente paga — direto para você, sem intermediário e sem taxa."],
            ["3. Monte um treino e um plano de exemplo", "Em Treinos e Alimentação aqui do painel, preencha a semana e as refeições como você entregaria para um aluno. É esse conteúdo que ele vê ao abrir o app dele — capriche na primeira impressão."],
            ["4. Divulgue para quem já treina", "Use o texto de divulgação de Assinatura e Pix no WhatsApp e no Instagram. Os primeiros clientes costumam ser colegas de academia, amigos e indicações. Mande sempre o endereço normal do app, sem o #/painel."],
            ["5. Recebeu? Cadastre o aluno e libere o acesso", "Confira o comprovante do Pix, cadastre o aluno em Alunos e acessos com plano, valor e data de renovação: o código de acesso dele é gerado na hora. Toque em WhatsApp para mandar a mensagem pronta, que já vai com o código e as instruções."],
            ["6. Controle as renovações", "A Visão geral e Assinatura e Pix avisam quem vence nos próximos 7 dias. Chame o aluno antes de vencer, receba o novo Pix e atualize a data de renovação. Se não renovar, bloqueie o acesso dele em Alunos e acessos."],
          ].map(([title, body]) => (
            <li key={title}>
              <p className="font-semibold">{title}</p>
              <p className="text-[var(--dim)]">{body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="font-display text-2xl font-bold uppercase text-[var(--accent)]">Ideias para vender mais</h2>
        <ul className="mt-2 grid gap-2 text-[15px] leading-relaxed">
          <li><strong>Trimestral com desconto:</strong> quem paga 3 meses de uma vez cancela menos. Ex.: mensal avulso e trimestral por menos que 3× o mensal.</li>
          <li><strong>Primeira semana de teste:</strong> libere 7 dias para a pessoa sentir o app; quem monta o treino da semana inteira raramente quer perder o acesso.</li>
          <li><strong>Indicação vale desconto:</strong> aluno que traz um amigo ganha desconto na renovação — divulgação que se paga sozinha.</li>
          <li><strong>Parceria com academia ou personal:</strong> ofereça o app como bônus do plano do personal; ele divulga, você cuida da assinatura pelo painel.</li>
          <li><strong>Conteúdo que chama atenção:</strong> poste o lembrete de refeição aparecendo na tela e o treino sendo marcado — é o diferencial do app, mostre ele funcionando.</li>
        </ul>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="font-display text-2xl font-bold uppercase text-[var(--accent)]">Próximos passos, quando crescer</h2>
        <ul className="mt-2 grid gap-2 text-[15px] leading-relaxed">
          <li><strong>Cobrança automática:</strong> com mais clientes, vale ligar um meio de pagamento com recorrência (Pix automático ou cartão) para não cobrar um por um.</li>
          <li><strong>Formalizar:</strong> abrir um MEI deixa você emitir nota e passar mais confiança para vender.</li>
          <li><strong>Treino individual por aluno:</strong> hoje todos os alunos veem o mesmo treino da semana. Quando a base crescer, a evolução natural é cada aluno ter o treino dele — o controle continua aqui no painel, sem login diferente para cada um.</li>
        </ul>
      </section>
    </div>
  );
}

