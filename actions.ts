// Actions for the owner panel (Painel do Dono - Academia).
//
// This site is the owner's alone: every data action takes the owner's PIN
// and verifies it against the hash stored in `settings` before touching
// anything, so student names, codes, plans and payments never leave the
// server without it. The student app is a separate artifact and only ever
// receives a student's own workout/food data — nothing from here.
//
// PIN security, audited as if attacking this panel:
// - The PIN is stored only as a PBKDF2 hash (stretched, random per-PIN
//   salt). The legacy single-round SHA-256 format still verifies once and
//   is transparently upgraded on the next successful login.
// - Brute force is stopped server-side: PIN checks are shared between the
//   login action and every data action, and after 5 wrong PINs in a row all
//   checks are refused for a lockout window that grows with each lockout.
// - Student access codes are drawn from crypto.getRandomValues, never from
//   Math.random.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq, sql } from "drizzle-orm";
import * as schema from "./schema";

const pinField = z.string().min(4).max(8);
const newPinField = z.string().min(6).max(8);
const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.");

const PIN_KDF_ITERATIONS = 120000;
const PIN_MAX_FAILS = 5;
const PIN_LOCK_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000];

function bytesToB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function b64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

async function pbkdf2Hash(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`painel-dono-academia:${pin}`),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

async function newPinHash(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2Hash(pin, salt, PIN_KDF_ITERATIONS);
  return `pbkdf2$${PIN_KDF_ITERATIONS}$${bytesToB64(salt)}$${bytesToB64(hash)}`;
}

async function verifyStoredPin(pin: string, stored: string): Promise<boolean> {
  if (stored.startsWith("pbkdf2$")) {
    const [, iterStr, saltB64, hashB64] = stored.split("$");
    const iterations = Number(iterStr);
    if (!saltB64 || !hashB64 || !Number.isFinite(iterations) || iterations < 1) return false;
    const derived = await pbkdf2Hash(pin, b64ToBytes(saltB64), iterations);
    return timingSafeEqual(derived, b64ToBytes(hashB64));
  }
  // Legacy format: one round of SHA-256 with a fixed prefix.
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`painel-dono-academia:${pin}`),
  );
  const legacy = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const legacyBytes = new TextEncoder().encode(legacy);
  const storedBytes = new TextEncoder().encode(stored);
  return legacyBytes.length === storedBytes.length && timingSafeEqual(legacyBytes, storedBytes);
}

// Brute-force guard state lives in three `settings` counters. The failure
// counter is bumped with a single atomic SQL statement, so simultaneous
// guesses cannot slip past the limit by racing each other.
async function getCounter(ctx: Ctx, key: string): Promise<number> {
  const n = Number(await getSetting(ctx, key));
  return Number.isFinite(n) ? n : 0;
}

async function bumpCounter(ctx: Ctx, key: string): Promise<number> {
  const db = ctx.db<typeof schema>();
  await db.run(
    sql`INSERT INTO settings (key, value) VALUES (${key}, '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1`,
  );
  return getCounter(ctx, key);
}

async function resetGuard(ctx: Ctx) {
  await setSetting(ctx, "pin_fails", "0");
  await setSetting(ctx, "pin_lock_level", "0");
  await setSetting(ctx, "pin_locked_until", "0");
}

type PinCheck =
  | { status: "ok" }
  | { status: "wrong" }
  | { status: "locked"; lockedSeconds: number }
  | { status: "unset" };

// Single PIN-check path for the login action and every data action, so an
// attacker gains nothing by skipping the login screen and guessing PINs
// straight against a data action.
async function checkPin(ctx: Ctx, pin: string): Promise<PinCheck> {
  const stored = await getSetting(ctx, "pin_hash");
  if (!stored) return { status: "unset" };
  const now = Date.now();
  const lockedUntil = await getCounter(ctx, "pin_locked_until");
  if (lockedUntil > now) {
    return { status: "locked", lockedSeconds: Math.ceil((lockedUntil - now) / 1000) };
  }
  const ok = await verifyStoredPin(pin, stored);
  if (ok) {
    if (!stored.startsWith("pbkdf2$")) {
      await setSetting(ctx, "pin_hash", await newPinHash(pin));
    }
    await resetGuard(ctx);
    return { status: "ok" };
  }
  const fails = await bumpCounter(ctx, "pin_fails");
  if (fails >= PIN_MAX_FAILS) {
    const level = await getCounter(ctx, "pin_lock_level");
    const lockMs = PIN_LOCK_MS[Math.min(level, PIN_LOCK_MS.length - 1)] ?? 60_000;
    await setSetting(ctx, "pin_locked_until", String(now + lockMs));
    await setSetting(ctx, "pin_lock_level", String(level + 1));
    await setSetting(ctx, "pin_fails", "0");
    return { status: "locked", lockedSeconds: Math.ceil(lockMs / 1000) };
  }
  return { status: "wrong" };
}

function lockMessage(lockedSeconds: number): string {
  const mins = Math.max(1, Math.ceil(lockedSeconds / 60));
  return `Muitas tentativas com PIN errado. O painel está bloqueado por ${mins} min para proteger os dados dos alunos. Aguarde e tente de novo.`;
}

async function requirePin(ctx: Ctx, pin: string) {
  const check = await checkPin(ctx, pin);
  if (check.status === "unset") throw new Error("O PIN do dono ainda não foi criado.");
  if (check.status === "locked") throw new Error(lockMessage(check.lockedSeconds));
  if (check.status !== "ok") throw new Error("PIN incorreto. Saia e entre de novo.");
}

async function getSetting(ctx: Ctx, key: string): Promise<string> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.settings).where(eq(schema.settings.key, key));
  return rows[0]?.value ?? "";
}

async function setSetting(ctx: Ctx, key: string, value: string) {
  const db = ctx.db<typeof schema>();
  await db
    .insert(schema.settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function generateCode(ctx: Ctx): Promise<string> {
  const db = ctx.db<typeof schema>();
  const buf = new Uint32Array(1);
  for (let i = 0; i < 60; i++) {
    crypto.getRandomValues(buf);
    const code = String(100000 + ((buf[0] ?? 0) % 900000));
    const existing = await db
      .select({ id: schema.students.id })
      .from(schema.students)
      .where(eq(schema.students.code, code));
    if (existing.length === 0) return code;
  }
  throw new Error("Não foi possível gerar um código único. Tente de novo.");
}

type StudentRow = typeof schema.students.$inferSelect;
type PlanRow = typeof schema.plans.$inferSelect;

function studentOut(row: StudentRow, plansById: Map<number, PlanRow>) {
  const plan = row.planId != null ? plansById.get(row.planId) : undefined;
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    code: row.code,
    planId: row.planId,
    planName: plan?.name ?? null,
    planPriceCents: plan?.priceCents ?? null,
    planDurationDays: plan?.durationDays ?? null,
    blocked: row.blocked,
    startsOn: row.startsOn,
    expiresOn: row.expiresOn,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
  };
}

const studentSchema = z.object({
  id: z.number(),
  name: z.string(),
  phone: z.string(),
  code: z.string(),
  planId: z.number().nullable(),
  planName: z.string().nullable(),
  planPriceCents: z.number().nullable(),
  planDurationDays: z.number().nullable(),
  blocked: z.boolean(),
  startsOn: z.string(),
  expiresOn: z.string(),
  notes: z.string(),
  createdAt: z.string(),
});

const planSchema = z.object({
  id: z.number(),
  name: z.string(),
  priceCents: z.number(),
  durationDays: z.number(),
  active: z.boolean(),
});

async function loadPlansById(ctx: Ctx): Promise<Map<number, PlanRow>> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.plans);
  return new Map(rows.map((p) => [p.id, p]));
}

export const Actions = {
  getSetup: defineAction({
    description: "Diz se o PIN do dono já foi criado neste painel.",
    request: z.object({}),
    response: z.object({ hasPin: z.boolean() }),
    async handler(ctx) {
      const hash = await getSetting(ctx, "pin_hash");
      return { hasPin: hash.length > 0 };
    },
  }),

  setPin: defineAction({
    description: "Cria o PIN do dono na primeira vez que o painel é aberto.",
    request: z.object({ pin: newPinField }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const existing = await getSetting(ctx, "pin_hash");
      if (existing) throw new Error("O PIN já foi criado. Entre com ele.");
      await setSetting(ctx, "pin_hash", await newPinHash(args.pin));
      await resetGuard(ctx);
      return { ok: true };
    },
  }),

  verifyPin: defineAction({
    description:
      "Confere o PIN do dono para liberar o painel. Tentativas erradas contam para o bloqueio temporário anti-invasão.",
    request: z.object({ pin: pinField }),
    response: z.object({ ok: z.boolean(), lockedSeconds: z.number() }),
    async handler(ctx, args) {
      const check = await checkPin(ctx, args.pin);
      if (check.status === "locked") return { ok: false, lockedSeconds: check.lockedSeconds };
      return { ok: check.status === "ok", lockedSeconds: 0 };
    },
  }),

  getDashboard: defineAction({
    description:
      "Resumo do painel: alunos ativos, bloqueados, vencidos e vencendo em 7 dias, receita do mês e receita total.",
    request: z.object({ pin: pinField, today: dateField }),
    response: z.object({
      totalStudents: z.number(),
      activeCount: z.number(),
      blockedCount: z.number(),
      expiredCount: z.number(),
      expiringSoonCount: z.number(),
      revenueMonthCents: z.number(),
      revenueTotalCents: z.number(),
    }),
    async handler(ctx, args) {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const students = await db.select().from(schema.students);
      const payments = await db.select().from(schema.payments);
      const soonLimit = addDays(args.today, 7);
      const monthPrefix = args.today.slice(0, 7);
      let activeCount = 0;
      let blockedCount = 0;
      let expiredCount = 0;
      let expiringSoonCount = 0;
      for (const s of students) {
        if (s.blocked) {
          blockedCount++;
        } else if (s.expiresOn < args.today) {
          expiredCount++;
        } else {
          activeCount++;
          if (s.expiresOn <= soonLimit) expiringSoonCount++;
        }
      }
      return {
        totalStudents: students.length,
        activeCount,
        blockedCount,
        expiredCount,
        expiringSoonCount,
        revenueMonthCents: payments
          .filter((p) => p.paidOn.startsWith(monthPrefix))
          .reduce((sum, p) => sum + p.amountCents, 0),
        revenueTotalCents: payments.reduce((sum, p) => sum + p.amountCents, 0),
      };
    },
  }),

  listStudents: defineAction({
    description: "Lista todos os alunos cadastrados pelo dono, com código de acesso, plano e vencimento.",
    request: z.object({ pin: pinField }),
    response: z.object({ students: z.array(studentSchema) }),
    async handler(ctx, args) {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.students).orderBy(asc(schema.students.name));
      const plansById = await loadPlansById(ctx);
      return { students: rows.map((r) => studentOut(r, plansById)) };
    },
  }),

  createStudent: defineAction({
    description:
      "Cadastra um aluno novo, gera o código de acesso de 6 dígitos dele e define o vencimento pela duração do plano.",
    request: z.object({
      pin: pinField,
      name: z.string().trim().min(1, "Informe o nome do aluno.").max(80),
      phone: z.string().trim().max(20).default(""),
      planId: z.number().int().positive().nullable().default(null),
      startsOn: dateField,
      notes: z.string().trim().max(300).default(""),
    }),
    response: z.object({ student: studentSchema }),
    async handler(ctx, args) {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const plansById = await loadPlansById(ctx);
      const plan = args.planId != null ? plansById.get(args.planId) : undefined;
      if (args.planId != null && !plan) throw new Error("Plano não encontrado.");
      const duration = plan?.durationDays ?? 30;
      const code = await generateCode(ctx);
      const [inserted] = await db
        .insert(schema.students)
        .values({
          name: args.name,
          phone: args.phone,
          code,
          planId: args.planId,
          startsOn: args.startsOn,
          expiresOn: addDays(args.startsOn, duration),
          notes: args.notes,
        })
        .returning();
      if (!inserted) throw new Error("Não foi possível cadastrar o aluno.");
      ctx.invalidateQueries();
      return { student: studentOut(inserted, plansById) };
    },
  }),

  updateStudent: defineAction({
    description: "Edita nome, telefone, plano, datas e observações de um aluno.",
    request: z.object({
      pin: pinField,
      id: z.number().int().positive(),
      name: z.string().trim().min(1, "Informe o nome do aluno.").max(80),
      phone: z.string().trim().max(20),
      planId: z.number().int().positive().nullable(),
      startsOn: dateField,
      expiresOn: dateField,
      notes: z.string().trim().max(300),
    }),
    response: z.object({ student: studentSchema }),
    async handler(ctx, args) {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const [updated] = await db
        .update(schema.students)
        .set({
          name: args.name,
          phone: args.phone,
          planId: args.planId,
          startsOn: args.startsOn,
          expiresOn: args.expiresOn,
          notes: args.notes,
        })
        .where(eq(schema.students.id, args.id))
        .returning();
      if (!updated) throw new Error("Aluno não encontrado.");
      ctx.invalidateQueries();
      const plansById = await loadPlansById(ctx);
      return { student: studentOut(updated, plansById) };
    },
  }),

  setStudentBlocked: defineAction({
    description: "Bloqueia ou libera o acesso de um aluno; bloqueado, o código dele para de valer no app.",
    request: z.object({
      pin: pinField,
      id: z.number().int().positive(),
      blocked: z.boolean(),
    }),
    response: z.object({ student: studentSchema }),
    async handler(ctx, args) {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const [updated] = await db
        .update(schema.students)
        .set({ blocked: args.blocked })
        .where(eq(schema.students.id, args.id))
        .returning();
      if (!updated) throw new Error("Aluno não encontrado.");
      ctx.invalidateQueries();
      const plansById = await loadPlansById(ctx);
      return { student: studentOut(updated, plansById) };
    },
  }),

  regenerateCode: defineAction({
    description: "Gera um código de acesso novo de 6 dígitos para um aluno; o código antigo para de valer.",
    request: z.object({ pin: pinField, id: z.number().int().positive() }),
    response: z.object({ student: studentSchema }),
    async handler(ctx, args) {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const code = await generateCode(ctx);
      const [updated] = await db
        .update(schema.students)
        .set({ code })
        .where(eq(schema.students.id, args.id))
        .returning();
      if (!updated) throw new Error("Aluno não encontrado.");
      ctx.invalidateQueries();
      const plansById = await loadPlansById(ctx);
      return { student: studentOut(updated, plansById) };
    },
  }),

  renewStudent: defineAction({
    description:
      "Registra o pagamento da renovação de um aluno e estende o vencimento dele pela duração do plano.",
    request: z.object({
      pin: pinField,
      id: z.number().int().positive(),
      planId: z.number().int().positive().nullable().default(null),
      amountCents: z.number().int().min(0).nullable().default(null),
      today: dateField,
    }),
    response: z.object({ student: studentSchema }),
    async handler(ctx, args) {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.students).where(eq(schema.students.id, args.id));
      const student = rows[0];
      if (!student) throw new Error("Aluno não encontrado.");
      const plansById = await loadPlansById(ctx);
      const planId = args.planId ?? student.planId;
      const plan = planId != null ? plansById.get(planId) : undefined;
      const duration = plan?.durationDays ?? 30;
      const amount = args.amountCents ?? plan?.priceCents ?? 0;
      const base = student.expiresOn >= args.today ? student.expiresOn : args.today;
      const newExpires = addDays(base, duration);
      const [updated] = await db
        .update(schema.students)
        .set({ expiresOn: newExpires, planId: planId ?? null, blocked: false })
        .where(eq(schema.students.id, args.id))
        .returning();
      if (!updated) throw new Error("Aluno não encontrado.");
      if (amount > 0) {
        await db.insert(schema.payments).values({
          studentId: args.id,
          amountCents: amount,
          paidOn: args.today,
          method: "Pix",
          note: plan ? `Renovação ${plan.name}` : "Renovação",
        });
      }
      ctx.invalidateQueries();
      return { student: studentOut(updated, plansById) };
    },
  }),

  deleteStudent: defineAction({
    description: "Remove um aluno do painel junto com o histórico de pagamentos dele.",
    request: z.object({ pin: pinField, id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.payments).where(eq(schema.payments.studentId, args.id)),
        db.delete(schema.students).where(eq(schema.students.id, args.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listPayments: defineAction({
    description: "Lista os pagamentos registrados, do mais recente para o mais antigo, com o nome do aluno.",
    request: z.object({ pin: pinField, limit: z.number().int().positive().max(200).default(50) }),
    response: z.object({
      payments: z.array(
        z.object({
          id: z.number(),
          studentId: z.number(),
          studentName: z.string(),
          amountCents: z.number(),
          paidOn: z.string(),
          method: z.string(),
          note: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.payments)
        .orderBy(desc(schema.payments.id))
        .limit(args.limit);
      const students = await db.select().from(schema.students);
      const nameById = new Map(students.map((s) => [s.id, s.name]));
      return {
        payments: rows.map((p) => ({
          id: p.id,
          studentId: p.studentId,
          studentName: nameById.get(p.studentId) ?? "Aluno removido",
          amountCents: p.amountCents,
          paidOn: p.paidOn,
          method: p.method,
          note: p.note,
        })),
      };
    },
  }),

  listPlans: defineAction({
    description: "Lista os planos de assinatura que o dono vende, com preço e duração.",
    request: z.object({ pin: pinField }),
    response: z.object({ plans: z.array(planSchema) }),
    async handler(ctx, args) {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.plans).orderBy(asc(schema.plans.id));
      return {
        plans: rows.map((p) => ({
          id: p.id,
          name: p.name,
          priceCents: p.priceCents,
          durationDays: p.durationDays,
          active: p.active,
        })),
      };
    },
  }),

  upsertPlan: defineAction({
    description: "Cria um plano de assinatura novo ou atualiza um existente (nome, preço, duração, ativo).",
    request: z.object({
      pin: pinField,
      id: z.number().int().positive().nullable().default(null),
      name: z.string().trim().min(1, "Informe o nome do plano.").max(40),
      priceCents: z.number().int().min(0).max(100000000),
      durationDays: z.number().int().min(1).max(3650),
      active: z.boolean().default(true),
    }),
    response: z.object({ plan: planSchema }),
    async handler(ctx, args) {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const values = {
        name: args.name,
        priceCents: args.priceCents,
        durationDays: args.durationDays,
        active: args.active,
      };
      let row: PlanRow | undefined;
      if (args.id != null) {
        const [updated] = await db
          .update(schema.plans)
          .set(values)
          .where(eq(schema.plans.id, args.id))
          .returning();
        row = updated;
        if (!row) throw new Error("Plano não encontrado.");
      } else {
        const [inserted] = await db.insert(schema.plans).values(values).returning();
        row = inserted;
        if (!row) throw new Error("Não foi possível salvar o plano.");
      }
      ctx.invalidateQueries();
      return {
        plan: {
          id: row.id,
          name: row.name,
          priceCents: row.priceCents,
          durationDays: row.durationDays,
          active: row.active,
        },
      };
    },
  }),

  deletePlan: defineAction({
    description: "Remove um plano de assinatura; alunos que estavam nele ficam sem plano vinculado.",
    request: z.object({ pin: pinField, id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requirePin(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.update(schema.students).set({ planId: null }).where(eq(schema.students.planId, args.id)),
        db.delete(schema.plans).where(eq(schema.plans.id, args.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getSettings: defineAction({
    description: "Lê as configurações de recebimento do dono: chave Pix e nome do recebedor.",
    request: z.object({ pin: pinField }),
    response: z.object({ pixKey: z.string(), pixName: z.string() }),
    async handler(ctx, args) {
      await requirePin(ctx, args.pin);
      return {
        pixKey: await getSetting(ctx, "pix_key"),
        pixName: await getSetting(ctx, "pix_name"),
      };
    },
  }),

  saveSettings: defineAction({
    description: "Salva a chave Pix e o nome do recebedor que o dono usa para receber as assinaturas.",
    request: z.object({
      pin: pinField,
      pixKey: z.string().trim().max(120),
      pixName: z.string().trim().max(80),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requirePin(ctx, args.pin);
      await setSetting(ctx, "pix_key", args.pixKey);
      await setSetting(ctx, "pix_name", args.pixName);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
