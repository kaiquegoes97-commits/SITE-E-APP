import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { getOwnerPin } from "./owner-session";

const FIELDS = actionFields<typeof Actions>();

export type State = ApiResponse<typeof api, "getState">;
export type OwnerState = ApiResponse<typeof api, "getOwnerState">;
export type Exercise = State["exercises"][number];
export type Meal = State["meals"][number];
export type Subscriber = OwnerState["subscribers"][number];

export const WEEKDAYS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
export const WEEKDAYS_SHORT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

/** Weekday index used across the app: 0 = segunda … 6 = domingo. */
export function weekdayIndex(d: Date): number {
  return (d.getDay() + 6) % 7;
}

export function dateKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function todayKey(): string {
  return dateKey(new Date());
}

export function fmtDateBR(key: string | null): string {
  if (!key) return "—";
  const [y = 0, m = 1, d = 1] = key.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
}

export function fmtMoney(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** "29,90" / "29.90" / "30" -> centavos, ou null se inválido. */
export function parseMoney(text: string): number | null {
  const clean = text.replace(/[^\d.,]/g, "").replace(/\./g, "").replace(",", ".");
  if (!clean) return null;
  const value = Number(clean);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

export function mealAppliesOn(meal: Meal, weekdayIdx: number): boolean {
  return meal.weekdays.length === 0 || meal.weekdays.includes(weekdayIdx);
}

export const inputCls =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base text-[var(--text)] placeholder:text-[var(--dim)] focus:border-[var(--accent)] focus:outline-none";
export const labelCls = "block text-sm font-medium text-[var(--dim)] mb-1";
export const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--on-accent)] disabled:opacity-50";
export const btnGhost =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 font-medium text-[var(--text)] disabled:opacity-50";

export function IconButton({
  label,
  onClick,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] ${
        danger ? "text-[var(--danger)]" : "text-[var(--dim)]"
      }`}
    >
      {children}
    </button>
  );
}

function WeekdayPicker({
  value,
  onChange,
}: {
  value: number[];
  onChange: (days: number[]) => void;
}) {
  const toggle = (d: number) =>
    onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort());
  return (
    <div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Dias da semana da refeição">
        {WEEKDAYS_SHORT.map((label, i) => {
          const active = value.includes(i);
          return (
            <button
              key={label}
              type="button"
              aria-pressed={active}
              onClick={() => toggle(i)}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
                active
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "border border-[var(--border)] text-[var(--dim)]"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">
        {value.length === 0 ? "Nenhum dia marcado = todos os dias." : `Vale para: ${value.map((d) => WEEKDAYS[d]).join(", ")}.`}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- exercises

export function ExerciseForm({
  weekdayIdx,
  exercise,
  onClose,
}: {
  weekdayIdx: number;
  exercise?: Exercise;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const [name, setName] = useState(exercise?.name ?? "");
  const [sets, setSets] = useState(String(exercise?.sets ?? 4));
  const [reps, setReps] = useState(exercise?.reps ?? "12");
  const [weight, setWeight] = useState(exercise?.weight ?? "");
  const [notes, setNotes] = useState(exercise?.notes ?? "");
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        name: name.trim(),
        sets: Number(sets),
        reps: reps.trim(),
        weight: weight.trim() || undefined,
        notes: notes.trim() || undefined,
      };
      return exercise
        ? await api.updateExercise({ pin: getOwnerPin(), id: exercise.id, ...payload })
        : await api.addExercise({ pin: getOwnerPin(), weekday: weekdayIdx, ...payload });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar."),
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!name.trim()) return setError("Dê um nome ao exercício.");
    if (!reps.trim()) return setError("Informe as repetições.");
    const n = Number(sets);
    if (!Number.isInteger(n) || n < 1 || n > 20) return setError("Séries: número de 1 a 20.");
    setError("");
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3">
      <p className="mb-2 font-display text-lg font-semibold uppercase tracking-wide">
        {exercise ? "Editar exercício" : `Novo exercício — ${WEEKDAYS[weekdayIdx]}`}
      </p>
      <div className="grid gap-2">
        <div>
          <label className={labelCls} htmlFor={`ex-name-${weekdayIdx}`}>Exercício</label>
          <input {...FIELDS.addExercise.name} id={`ex-name-${weekdayIdx}`} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Supino reto" />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className={labelCls} htmlFor={`ex-sets-${weekdayIdx}`}>Séries</label>
            <input {...FIELDS.addExercise.sets} id={`ex-sets-${weekdayIdx}`} className={inputCls} value={sets} onChange={(e) => setSets(e.target.value)} inputMode="numeric" />
          </div>
          <div>
            <label className={labelCls} htmlFor={`ex-reps-${weekdayIdx}`}>Repetições</label>
            <input {...FIELDS.addExercise.reps} id={`ex-reps-${weekdayIdx}`} className={inputCls} value={reps} onChange={(e) => setReps(e.target.value)} placeholder="12 ou 8–12" />
          </div>
          <div>
            <label className={labelCls} htmlFor={`ex-weight-${weekdayIdx}`}>Carga</label>
            <input {...FIELDS.addExercise.weight} id={`ex-weight-${weekdayIdx}`} className={inputCls} value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="20 kg" />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor={`ex-notes-${weekdayIdx}`}>Observação (opcional)</label>
          <input {...FIELDS.addExercise.notes} id={`ex-notes-${weekdayIdx}`} className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: descer devagar" />
        </div>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button type="submit" className={btnPrimary} disabled={save.isPending}>
          <Check size={18} /> {exercise ? "Salvar" : "Adicionar"}
        </button>
        <button type="button" className={btnGhost} onClick={onClose}>
          <X size={18} /> Cancelar
        </button>
      </div>
    </form>
  );
}

export function ExerciseRow({
  exercise,
  done,
  onToggleDone,
  onEdit,
  showActions = true,
}: {
  exercise: Exercise;
  done?: boolean;
  onToggleDone?: (done: boolean) => void;
  onEdit?: () => void;
  /** false na versão do aluno: sem editar e sem excluir. */
  showActions?: boolean;
}) {
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const del = useMutation({
    mutationFn: () => api.deleteExercise({ pin: getOwnerPin(), id: exercise.id }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
    onError: () => {},
  });

  return (
    <li
      className={`flex items-center gap-3 rounded-2xl border px-3.5 py-3 transition-colors ${
        done ? "border-transparent bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface)]"
      }`}
    >
      {onToggleDone && (
        <button
          type="button"
          role="checkbox"
          aria-checked={!!done}
          aria-label={`Marcar ${exercise.name} como feito`}
          onClick={() => onToggleDone(!done)}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
            done
              ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
              : "border-[var(--border)] bg-[var(--bg)] text-transparent"
          }`}
        >
          <Check size={22} strokeWidth={3} />
        </button>
      )}
      <div className="min-w-0 flex-1">
        <p className={`font-semibold leading-tight ${done ? "text-[var(--dim)] line-through" : ""}`}>{exercise.name}</p>
        <p className="text-sm text-[var(--dim)]">
          <span className="font-display text-base font-semibold text-[var(--accent)]">{exercise.sets} × {exercise.reps}</span>
          {exercise.weight ? ` · ${exercise.weight}` : ""}
          {exercise.notes ? ` · ${exercise.notes}` : ""}
        </p>
      </div>
      {showActions &&
        (confirmDelete ? (
          <span className="flex shrink-0 items-center gap-1">
            <button type="button" className="rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-sm font-semibold text-black" onClick={() => del.mutate()}>
              Excluir
            </button>
            <button type="button" className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm" onClick={() => setConfirmDelete(false)}>
              Não
            </button>
          </span>
        ) : (
          <span className="flex shrink-0 gap-1">
            {onEdit && (
              <IconButton label={`Editar ${exercise.name}`} onClick={onEdit}>
                <Pencil size={16} />
              </IconButton>
            )}
            <IconButton label={`Excluir ${exercise.name}`} danger onClick={() => setConfirmDelete(true)}>
              <Trash2 size={16} />
            </IconButton>
          </span>
        ))}
    </li>
  );
}

// -------------------------------------------------------------------- meals

export function MealForm({
  meal,
  onClose,
}: {
  meal?: Meal;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const [name, setName] = useState(meal?.name ?? "");
  const [foods, setFoods] = useState(meal?.foods ?? "");
  const [time, setTime] = useState(meal?.time ?? "07:00");
  const [days, setDays] = useState<number[]>(meal?.weekdays ?? []);
  const [reminder, setReminder] = useState(meal?.reminder ?? true);
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const payload = { name: name.trim(), foods: foods.trim(), time, weekdays: days, reminder };
      return meal
        ? await api.updateMeal({ pin: getOwnerPin(), id: meal.id, ...payload })
        : await api.addMeal({ pin: getOwnerPin(), ...payload });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar."),
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!name.trim()) return setError("Dê um nome à refeição (ex.: Café da manhã).");
    if (!foods.trim()) return setError("Escreva o que deve ser comido.");
    if (!/^\d{2}:\d{2}$/.test(time)) return setError("Escolha o horário do lembrete.");
    setError("");
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3">
      <p className="mb-2 font-display text-lg font-semibold uppercase tracking-wide">
        {meal ? "Editar refeição" : "Nova refeição"}
      </p>
      <div className="grid gap-2">
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <div>
            <label className={labelCls} htmlFor="meal-name">Refeição</label>
            <input {...FIELDS.addMeal.name} id="meal-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Pré-treino" />
          </div>
          <div>
            <label className={labelCls} htmlFor="meal-time">Horário</label>
            <input {...FIELDS.addMeal.time} type="time" id="meal-time" className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="meal-foods">O que comer</label>
          <textarea {...FIELDS.addMeal.foods} id="meal-foods" className={`${inputCls} min-h-20`} value={foods} onChange={(e) => setFoods(e.target.value)} placeholder="Ex.: 2 ovos mexidos, 1 fatia de pão integral, 200 ml de leite e 1 banana" />
        </div>
        <div>
          <span className={labelCls}>Dias</span>
          <WeekdayPicker value={days} onChange={setDays} />
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-[var(--border)] px-3 py-2">
          <input
            type="checkbox"
            className="h-5 w-5 accent-[#bff747]"
            checked={reminder}
            onChange={(e) => setReminder(e.target.checked)}
          />
          <span className="flex items-center gap-2 font-medium">
            {reminder ? <Bell size={18} className="text-[var(--accent)]" /> : <BellOff size={18} className="text-[var(--dim)]" />}
            Lembrete na tela às {time || "--:--"}
          </span>
        </label>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button type="submit" className={btnPrimary} disabled={save.isPending}>
          <Check size={18} /> {meal ? "Salvar" : "Adicionar"}
        </button>
        <button type="button" className={btnGhost} onClick={onClose}>
          <X size={18} /> Cancelar
        </button>
      </div>
    </form>
  );
}

export function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[var(--border)] px-3 py-2 font-medium text-[var(--accent)]"
    >
      <Plus size={18} /> {label}
    </button>
  );
}

// -------------------------------------------------------------- subscribers

const STATUS_LABEL: Record<Subscriber["status"], string> = {
  ativo: "Ativo",
  pendente: "Pendente",
  inadimplente: "Inadimplente",
};

export function statusBadge(status: Subscriber["status"]) {
  const cls =
    status === "ativo"
      ? "bg-[var(--accent)] text-[var(--on-accent)]"
      : status === "pendente"
        ? "bg-[var(--amber)] text-black"
        : "bg-[var(--danger)] text-black";
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide ${cls}`}>{STATUS_LABEL[status]}</span>;
}

export function SubscriberForm({
  subscriber,
  defaultAmount,
  onClose,
}: {
  subscriber?: Subscriber;
  defaultAmount?: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["state"] });
    queryClient.invalidateQueries({ queryKey: ["ownerState"] });
  };
  const [name, setName] = useState(subscriber?.name ?? "");
  const [contact, setContact] = useState(subscriber?.contact ?? "");
  const [planName, setPlanName] = useState(subscriber?.planName ?? "Mensal");
  const [amount, setAmount] = useState(
    subscriber ? (subscriber.amountCents / 100).toFixed(2).replace(".", ",") : (defaultAmount ?? ""),
  );
  const [status, setStatus] = useState<Subscriber["status"]>(subscriber?.status ?? "ativo");
  const [accessEnabled, setAccessEnabled] = useState(subscriber?.accessEnabled ?? true);
  const [startedOn, setStartedOn] = useState(subscriber?.startedOn ?? todayKey());
  const [renewsOn, setRenewsOn] = useState(subscriber?.renewsOn ?? "");
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const cents = parseMoney(amount);
      if (cents === null) throw new Error("Valor inválido. Use algo como 29,90.");
      const payload = {
        pin: getOwnerPin(),
        name: name.trim(),
        contact: contact.trim() || undefined,
        planName: planName.trim(),
        amountCents: cents,
        status,
        accessEnabled,
        startedOn: startedOn || undefined,
        renewsOn: renewsOn || undefined,
      };
      return subscriber
        ? await api.updateSubscriber({ id: subscriber.id, ...payload })
        : await api.addSubscriber(payload);
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar."),
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!name.trim()) return setError("Informe o nome do assinante.");
    if (!planName.trim()) return setError("Informe o nome do plano.");
    if (parseMoney(amount) === null) return setError("Valor inválido. Use algo como 29,90.");
    setError("");
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3">
      <p className="mb-2 font-display text-lg font-semibold uppercase tracking-wide">
        {subscriber ? "Editar assinante" : "Novo assinante"}
      </p>
      <div className="grid gap-2">
        <div>
          <label className={labelCls} htmlFor="sub-name">Nome</label>
          <input {...FIELDS.addSubscriber.name} id="sub-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do cliente" />
        </div>
        <div>
          <label className={labelCls} htmlFor="sub-contact">Contato (WhatsApp/e-mail)</label>
          <input {...FIELDS.addSubscriber.contact} id="sub-contact" className={inputCls} value={contact} onChange={(e) => setContact(e.target.value)} placeholder="(00) 00000-0000" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={labelCls} htmlFor="sub-plan">Plano</label>
            <input {...FIELDS.addSubscriber.planName} id="sub-plan" className={inputCls} value={planName} onChange={(e) => setPlanName(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="sub-amount">Valor (R$)</label>
            <input id="sub-amount" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="29,90" inputMode="decimal" aria-label="Valor do plano em reais" />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className={labelCls} htmlFor="sub-status">Pagamento</label>
            <select id="sub-status" className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as Subscriber["status"])}>
              <option value="ativo">Ativo</option>
              <option value="pendente">Pendente</option>
              <option value="inadimplente">Inadimplente</option>
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="sub-start">Início</label>
            <input type="date" id="sub-start" className={inputCls} value={startedOn} onChange={(e) => setStartedOn(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="sub-renew">Renova em</label>
            <input type="date" id="sub-renew" className={inputCls} value={renewsOn} onChange={(e) => setRenewsOn(e.target.value)} />
          </div>
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-[var(--border)] px-3 py-2">
          <input
            type="checkbox"
            className="h-5 w-5 accent-[#bff747]"
            checked={accessEnabled}
            onChange={(e) => setAccessEnabled(e.target.checked)}
          />
          <span className="font-medium">
            Acesso do aluno liberado
            <span className="block text-xs font-normal text-[var(--dim)]">
              {accessEnabled ? "O código de acesso dele vale no app do aluno." : "Bloqueado: o código dele para de valer até você liberar de novo."}
            </span>
          </span>
        </label>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button type="submit" className={btnPrimary} disabled={save.isPending}>
          <Check size={18} /> {subscriber ? "Salvar" : "Cadastrar"}
        </button>
        <button type="button" className={btnGhost} onClick={onClose}>
          <X size={18} /> Cancelar
        </button>
      </div>
    </form>
  );
}

// ----------------------------------------------------------------- settings

export function SettingEditor({
  settingKey,
  label,
  hint,
  initial,
  placeholder,
  multiline,
}: {
  settingKey: string;
  label: string;
  hint?: string;
  initial: string;
  placeholder?: string;
  multiline?: boolean;
}) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(initial);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: () => api.saveSetting({ pin: getOwnerPin(), key: settingKey, value: value.trim() }),
    onSuccess: () => {
      setSaved(true);
      queryClient.invalidateQueries({ queryKey: ["state"] });
      queryClient.invalidateQueries({ queryKey: ["ownerState"] });
      window.setTimeout(() => setSaved(false), 2000);
    },
    onError: () => {},
  });
  return (
    <div>
      <label className={labelCls} htmlFor={`set-${settingKey}`}>{label}</label>
      {multiline ? (
        <textarea {...FIELDS.saveSetting.value} id={`set-${settingKey}`} className={`${inputCls} min-h-24`} value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} />
      ) : (
        <input {...FIELDS.saveSetting.value} id={`set-${settingKey}`} className={inputCls} value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} />
      )}
      {hint && <p className="mt-1 text-xs text-[var(--dim)]">{hint}</p>}
      <button type="button" className={`${btnGhost} mt-2`} onClick={() => save.mutate()} disabled={save.isPending || value.trim() === initial.trim()}>
        {saved ? "Salvo ✓" : "Salvar"}
      </button>
    </div>
  );
}
