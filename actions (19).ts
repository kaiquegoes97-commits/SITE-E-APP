// Actions for the gym app. Two audiences, enforced on the server:
// - Student-facing actions return ONLY the shared workout/meal content,
//   and only to a caller that presents a valid, liberated student access
//   code (or the owner PIN): getState and setCompletion check the
//   credential on the server, so the content cannot be read or changed
//   by someone who merely has the app address. Blocking a student in the
//   owner area makes that code stop validating everywhere.
// - Editing the shared content (exercises and meals) is owner-only: those
//   mutations require the owner PIN, verified on the server. The student
//   UI hiding the edit buttons is NOT the protection — this is.
// - Owner data (subscriber registry with contacts, payments and access
//   codes, plus settings like the Pix key) is only returned or changed by
//   actions that require the owner PIN, verified here against its hash.
// - Brute-force guards: repeated wrong PINs or wrong student codes are
//   counted server-side (settings rows `sec_guard_*`, never returned to
//   any client) and lock further attempts for a cooldown window.
// - The owner PIN is stored as a salted, iterated SHA-256 record
//   (`v2$<salt>$<hash>`, 20k rounds). Records written by the first
//   version (one plain SHA-256) still verify once and are transparently
//   upgraded to v2 on the next successful check.
// No external source: everything is user-entered data in this database.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, eq } from "drizzle-orm";
import * as schema from "./schema";

const weekday = z.number().int().min(0).max(6);
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida");
const timeStr = z.string().regex(/^\d{2}:\d{2}$/, "Horário inválido");

const exerciseOut = z.object({
  id: z.number(),
  weekday: z.number(),
  name: z.string(),
  sets: z.number(),
  reps: z.string(),
  weight: z.string().nullable(),
  notes: z.string().nullable(),
});

const mealOut = z.object({
  id: z.number(),
  name: z.string(),
  foods: z.string(),
  time: z.string(),
  weekdays: z.array(z.number()),
  reminder: z.boolean(),
});

const subscriberOut = z.object({
  id: z.number(),
  name: z.string(),
  contact: z.string().nullable(),
  planName: z.string(),
  amountCents: z.number(),
  status: z.enum(["ativo", "pendente", "inadimplente"]),
  accessEnabled: z.boolean(),
  accessCode: z.string().nullable(),
  startedOn: z.string().nullable(),
  renewsOn: z.string().nullable(),
});

const okResponse = z.object({ ok: z.literal(true) });

const pinStr = z
  .string()
  .regex(/^\d{4,6}$/, "O PIN precisa ter de 4 a 6 números.");
const codeStr = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "O código de acesso tem 6 números.");

const OWNER_PIN_KEY = "owner_pin_hash";
const PIN_GUARD_KEY = "sec_guard_owner_pin";
const CODE_GUARD_KEY = "sec_guard_student_code";
const PIN_MAX_FAILS = 5;
const PIN_LOCK_MS = 15 * 60 * 1000;
const CODE_MAX_FAILS = 15;
const CODE_LOCK_MS = 10 * 60 * 1000;
const PIN_HASH_ROUNDS = 20_000;

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** First-version record: one plain SHA-256. Kept only to verify (and then
 *  upgrade) a PIN created before the v2 format existed. */
async function hashPinLegacy(pin: string): Promise<string> {
  return sha256Hex(`gym-owner:${pin}`);
}

/** Current record: salted SHA-256 stretched over many rounds, so a leaked
 *  record cannot be brute-forced at full hash speed. */
async function hashPinV2(pin: string, saltHex: string): Promise<string> {
  let h = await sha256Hex(`gym-owner-v2:${saltHex}:${pin}`);
  for (let i = 1; i < PIN_HASH_ROUNDS; i++) {
    h = await sha256Hex(`${h}:${saltHex}`);
  }
  return h;
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Constant-time comparison, so a check does not leak how much matched. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function pinMatches(pin: string, stored: string): Promise<boolean> {
  if (stored.startsWith("v2$")) {
    const [, salt, hash] = stored.split("$");
    if (!salt || !hash) return false;
    return timingSafeEqual(await hashPinV2(pin, salt), hash);
  }
  return timingSafeEqual(await hashPinLegacy(pin), stored);
}

async function getSettingValue(ctx: Ctx, key: string): Promise<string | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.key, key));
  return rows[0]?.value ?? null;
}

async function setSettingValue(ctx: Ctx, key: string, value: string): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db
    .insert(schema.settings)
    .values({ key, value })
    .onConflictDoUpdate({
      target: schema.settings.key,
      set: { value },
    });
}

async function getStoredPinHash(ctx: Ctx): Promise<string | null> {
  return getSettingValue(ctx, OWNER_PIN_KEY);
}

async function savePinHash(ctx: Ctx, pin: string): Promise<void> {
  const salt = randomHex(16);
  const record = `v2$${salt}$${await hashPinV2(pin, salt)}`;
  await setSettingValue(ctx, OWNER_PIN_KEY, record);
}

// ------------------------------------------------- brute-force guards
// Failed credential attempts are counted server-side per scope. After the
// limit, every further attempt in that scope is refused for a cooldown —
// including one with the right credential — so an attacker cannot keep
// guessing a 4–6 digit PIN or a 6-digit student code at full speed.

type GuardState = { fails: number; lockedUntil: number };

async function readGuard(ctx: Ctx, key: string): Promise<GuardState> {
  const raw = await getSettingValue(ctx, key);
  if (!raw) return { fails: 0, lockedUntil: 0 };
  try {
    const parsed = JSON.parse(raw) as { fails?: unknown; lockedUntil?: unknown };
    return {
      fails: typeof parsed.fails === "number" ? parsed.fails : 0,
      lockedUntil: typeof parsed.lockedUntil === "number" ? parsed.lockedUntil : 0,
    };
  } catch {
    return { fails: 0, lockedUntil: 0 };
  }
}

async function assertNotLocked(ctx: Ctx, key: string, what: string): Promise<void> {
  const guard = await readGuard(ctx, key);
  const now = Date.now();
  if (guard.lockedUntil > now) {
    const mins = Math.max(1, Math.ceil((guard.lockedUntil - now) / 60000));
    throw new Error(
      `Muitas tentativas erradas de ${what}. Por segurança, aguarde ${mins} min e tente de novo.`,
    );
  }
}

async function registerGuardFailure(
  ctx: Ctx,
  key: string,
  maxFails: number,
  lockMs: number,
): Promise<void> {
  const guard = await readGuard(ctx, key);
  const fails = guard.fails + 1;
  const locked = fails >= maxFails;
  await setSettingValue(
    ctx,
    key,
    JSON.stringify({ fails: locked ? 0 : fails, lockedUntil: locked ? Date.now() + lockMs : 0 }),
  );
}

async function registerGuardSuccess(ctx: Ctx, key: string): Promise<void> {
  await setSettingValue(ctx, key, JSON.stringify({ fails: 0, lockedUntil: 0 }));
}

/** Gate for every owner-data action: the PIN must match the stored record,
 *  wrong attempts feed the brute-force guard, and a legacy (v1) record is
 *  upgraded to the stretched v2 format on the first successful check. */
async function requireOwner(ctx: Ctx, pin: string): Promise<void> {
  const stored = await getStoredPinHash(ctx);
  if (!stored) {
    throw new Error("A área do dono ainda não tem PIN. Crie o PIN para continuar.");
  }
  await assertNotLocked(ctx, PIN_GUARD_KEY, "PIN do dono");
  if (!(await pinMatches(pin, stored))) {
    await registerGuardFailure(ctx, PIN_GUARD_KEY, PIN_MAX_FAILS, PIN_LOCK_MS);
    throw new Error("PIN do dono inválido. Saia e entre de novo na área do dono.");
  }
  await registerGuardSuccess(ctx, PIN_GUARD_KEY);
  if (!stored.startsWith("v2$")) {
    await savePinHash(ctx, pin);
  }
}

/** Looks up the student behind an access code: only an existing student
 *  whose access the owner has liberated counts. */
async function findActiveStudentByCode(ctx: Ctx, code: string) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.subscribers)
    .where(eq(schema.subscribers.accessCode, code));
  const student = rows[0];
  return student && student.accessEnabled === 1 ? student : null;
}

/** Gate for the shared workout/meal content: the caller must present the
 *  owner PIN or a valid, liberated student access code. Wrong codes feed
 *  the student-code brute-force guard. */
async function requireContentAccess(
  ctx: Ctx,
  creds: { code?: string; pin?: string },
): Promise<void> {
  if (creds.pin) {
    await requireOwner(ctx, creds.pin);
    return;
  }
  if (creds.code) {
    await assertNotLocked(ctx, CODE_GUARD_KEY, "código de aluno");
    const student = await findActiveStudentByCode(ctx, creds.code);
    if (!student) {
      await registerGuardFailure(ctx, CODE_GUARD_KEY, CODE_MAX_FAILS, CODE_LOCK_MS);
      throw new Error("Código de acesso inválido ou bloqueado.");
    }
    await registerGuardSuccess(ctx, CODE_GUARD_KEY);
    return;
  }
  throw new Error("Acesso não autorizado: é preciso um código de aluno válido ou o PIN do dono.");
}

async function generateAccessCode(ctx: Ctx): Promise<string> {
  const db = ctx.db<typeof schema>();
  for (let tries = 0; tries < 20; tries++) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const code = String((buf[0] ?? 0) % 1_000_000).padStart(6, "0");
    const existing = await db
      .select()
      .from(schema.subscribers)
      .where(eq(schema.subscribers.accessCode, code));
    if (existing.length === 0) return code;
  }
  throw new Error("Não foi possível gerar um código de acesso. Tente de novo.");
}

function mapSubscriber(r: typeof schema.subscribers.$inferSelect) {
  return {
    id: r.id, name: r.name, contact: r.contact, planName: r.planName,
    amountCents: r.amountCents, status: r.status,
    accessEnabled: r.accessEnabled === 1,
    accessCode: r.accessCode,
    startedOn: r.startedOn, renewsOn: r.renewsOn,
  };
}

export const Actions = {
  getState: defineAction({
    description:
      "Workout/meal content only (exercises by weekday, check-offs for one date, meals with reminder times), and only for a caller with a valid liberated student access code or the owner PIN. Never returns subscribers, payments or owner settings.",
    request: z.object({ date: dateStr, code: codeStr.optional(), pin: pinStr.optional() }),
    response: z.object({
      exercises: z.array(exerciseOut),
      doneExerciseIds: z.array(z.number()),
      meals: z.array(mealOut),
    }),
    async handler(ctx, args) {
      await requireContentAccess(ctx, { code: args.code, pin: args.pin });
      const db = ctx.db<typeof schema>();
      const [exRows, compRows, mealRows] = await Promise.all([
        db.select().from(schema.exercises).orderBy(asc(schema.exercises.weekday), asc(schema.exercises.sort), asc(schema.exercises.id)),
        db.select().from(schema.completions).where(eq(schema.completions.date, args.date)),
        db.select().from(schema.meals).orderBy(asc(schema.meals.time), asc(schema.meals.id)),
      ]);
      return {
        exercises: exRows.map((r) => ({
          id: r.id, weekday: r.weekday, name: r.name, sets: r.sets, reps: r.reps,
          weight: r.weight, notes: r.notes,
        })),
        doneExerciseIds: compRows.map((r) => r.exerciseId),
        meals: mealRows.map((r) => ({
          id: r.id, name: r.name, foods: r.foods, time: r.time,
          weekdays: r.weekdays === "" ? [] : r.weekdays.split(",").map(Number),
          reminder: r.reminder === 1,
        })),
      };
    },
  }),

  getOwnerState: defineAction({
    description:
      "Owner-only data (subscriber registry with contacts, payments, access codes and owner settings). Requires the owner PIN, verified on the server.",
    request: z.object({ pin: pinStr }),
    response: z.object({
      subscribers: z.array(subscriberOut),
      settings: z.record(z.string(), z.string()),
    }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const [subRows, setRows] = await Promise.all([
        db.select().from(schema.subscribers).orderBy(asc(schema.subscribers.name)),
        db.select().from(schema.settings),
      ]);
      const settings: Record<string, string> = {};
      for (const row of setRows) {
        // O registro do PIN do dono e o estado interno dos bloqueios
        // anti-força-bruta nunca saem do servidor.
        if (row.key === OWNER_PIN_KEY || row.key.startsWith("sec_")) continue;
        settings[row.key] = row.value;
      }
      return {
        subscribers: subRows.map(mapSubscriber),
        settings,
      };
    },
  }),

  validateStudentAccess: defineAction({
    description:
      "Checks one student's 6-digit access code: valid only while that student exists and the owner has their access liberated. Blocking the student makes this return ok:false.",
    request: z.object({ code: codeStr }),
    response: z.object({
      ok: z.boolean(),
      name: z.string().nullable(),
      planName: z.string().nullable(),
      renewsOn: z.string().nullable(),
    }),
    async handler(ctx, args) {
      // Durante um bloqueio anti-força-bruta a resposta é o erro de
      // espera (não um ok:false), para o app do aluno não apagar o
      // código salvo de quem só está aguardando o desbloqueio.
      await assertNotLocked(ctx, CODE_GUARD_KEY, "código de aluno");
      const student = await findActiveStudentByCode(ctx, args.code);
      if (!student) {
        await registerGuardFailure(ctx, CODE_GUARD_KEY, CODE_MAX_FAILS, CODE_LOCK_MS);
        return { ok: false, name: null, planName: null, renewsOn: null };
      }
      await registerGuardSuccess(ctx, CODE_GUARD_KEY);
      return {
        ok: true,
        name: student.name,
        planName: student.planName,
        renewsOn: student.renewsOn,
      };
    },
  }),

  addExercise: defineAction({
    description: "Owner only (PIN required): adds one exercise to a weekday's workout list.",
    request: z.object({
      pin: pinStr,
      weekday,
      name: z.string().trim().min(1).max(80),
      sets: z.number().int().min(1).max(20),
      reps: z.string().trim().min(1).max(20),
      weight: z.string().trim().max(30).optional(),
      notes: z.string().trim().max(200).optional(),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const siblings = await db.select().from(schema.exercises).where(eq(schema.exercises.weekday, args.weekday));
      const [row] = await db.insert(schema.exercises).values({
        weekday: args.weekday,
        name: args.name,
        sets: args.sets,
        reps: args.reps,
        weight: args.weight ? args.weight : null,
        notes: args.notes ? args.notes : null,
        sort: siblings.length,
      }).returning();
      if (!row) throw new Error("Não foi possível salvar o exercício.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateExercise: defineAction({
    description: "Owner only (PIN required): edits one workout exercise (name, sets, reps, weight, notes).",
    request: z.object({
      pin: pinStr,
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(80),
      sets: z.number().int().min(1).max(20),
      reps: z.string().trim().min(1).max(20),
      weight: z.string().trim().max(30).optional(),
      notes: z.string().trim().max(200).optional(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      await db.update(schema.exercises).set({
        name: args.name, sets: args.sets, reps: args.reps,
        weight: args.weight ? args.weight : null,
        notes: args.notes ? args.notes : null,
      }).where(eq(schema.exercises.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteExercise: defineAction({
    description: "Owner only (PIN required): removes one workout exercise and its check-offs.",
    request: z.object({ pin: pinStr, id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.completions).where(eq(schema.completions.exerciseId, args.id)),
        db.delete(schema.exercises).where(eq(schema.exercises.id, args.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  setCompletion: defineAction({
    description: "Marks or unmarks one exercise as done on a given date. Requires a valid liberated student access code or the owner PIN, so nobody outside can flip other people's check-offs.",
    request: z.object({
      exerciseId: z.number().int().positive(),
      date: dateStr,
      done: z.boolean(),
      code: codeStr.optional(),
      pin: pinStr.optional(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireContentAccess(ctx, { code: args.code, pin: args.pin });
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.completions).where(
        and(eq(schema.completions.exerciseId, args.exerciseId), eq(schema.completions.date, args.date)),
      );
      if (args.done && existing.length === 0) {
        await db.insert(schema.completions).values({ exerciseId: args.exerciseId, date: args.date });
      } else if (!args.done && existing.length > 0) {
        await db.delete(schema.completions).where(
          and(eq(schema.completions.exerciseId, args.exerciseId), eq(schema.completions.date, args.date)),
        );
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  addMeal: defineAction({
    description: "Owner only (PIN required): adds one meal to the food plan, with its reminder time and weekdays.",
    request: z.object({
      pin: pinStr,
      name: z.string().trim().min(1).max(60),
      foods: z.string().trim().min(1).max(400),
      time: timeStr,
      weekdays: z.array(weekday).max(7),
      reminder: z.boolean(),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const [row] = await db.insert(schema.meals).values({
        name: args.name,
        foods: args.foods,
        time: args.time,
        weekdays: args.weekdays.join(","),
        reminder: args.reminder ? 1 : 0,
      }).returning();
      if (!row) throw new Error("Não foi possível salvar a refeição.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateMeal: defineAction({
    description: "Owner only (PIN required): edits one meal in the food plan.",
    request: z.object({
      pin: pinStr,
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(60),
      foods: z.string().trim().min(1).max(400),
      time: timeStr,
      weekdays: z.array(weekday).max(7),
      reminder: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      await db.update(schema.meals).set({
        name: args.name, foods: args.foods, time: args.time,
        weekdays: args.weekdays.join(","), reminder: args.reminder ? 1 : 0,
      }).where(eq(schema.meals.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteMeal: defineAction({
    description: "Owner only (PIN required): removes one meal from the food plan.",
    request: z.object({ pin: pinStr, id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.meals).where(eq(schema.meals.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  addSubscriber: defineAction({
    description: "Owner only (PIN required): registers one student and generates their individual access code.",
    request: z.object({
      pin: pinStr,
      name: z.string().trim().min(1).max(80),
      contact: z.string().trim().max(60).optional(),
      planName: z.string().trim().min(1).max(40),
      amountCents: z.number().int().min(0).max(100000000),
      status: z.enum(["ativo", "pendente", "inadimplente"]),
      accessEnabled: z.boolean().optional(),
      startedOn: dateStr.optional(),
      renewsOn: dateStr.optional(),
    }),
    response: z.object({ id: z.number(), accessCode: z.string() }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const accessCode = await generateAccessCode(ctx);
      const [row] = await db.insert(schema.subscribers).values({
        name: args.name,
        contact: args.contact ? args.contact : null,
        planName: args.planName,
        amountCents: args.amountCents,
        status: args.status,
        accessEnabled: args.accessEnabled === false ? 0 : 1,
        accessCode,
        startedOn: args.startedOn ?? null,
        renewsOn: args.renewsOn ?? null,
      }).returning();
      if (!row) throw new Error("Não foi possível salvar o aluno.");
      ctx.invalidateQueries();
      return { id: row.id, accessCode };
    },
  }),

  updateSubscriber: defineAction({
    description: "Owner only (PIN required): edits one student (plan, amount, payment status, renewal date, access).",
    request: z.object({
      pin: pinStr,
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(80),
      contact: z.string().trim().max(60).optional(),
      planName: z.string().trim().min(1).max(40),
      amountCents: z.number().int().min(0).max(100000000),
      status: z.enum(["ativo", "pendente", "inadimplente"]),
      accessEnabled: z.boolean().optional(),
      startedOn: dateStr.optional(),
      renewsOn: dateStr.optional(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      await db.update(schema.subscribers).set({
        name: args.name,
        contact: args.contact ? args.contact : null,
        planName: args.planName,
        amountCents: args.amountCents,
        status: args.status,
        accessEnabled: args.accessEnabled === false ? 0 : 1,
        startedOn: args.startedOn ?? null,
        renewsOn: args.renewsOn ?? null,
      }).where(eq(schema.subscribers.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteSubscriber: defineAction({
    description: "Owner only (PIN required): removes one student from the registry; their access code stops working.",
    request: z.object({ pin: pinStr, id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.subscribers).where(eq(schema.subscribers.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  setSubscriberAccess: defineAction({
    description: "Owner only (PIN required): liberates or blocks one student's access; a blocked student's code fails validation in the student version.",
    request: z.object({
      pin: pinStr,
      id: z.number().int().positive(),
      accessEnabled: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      await db.update(schema.subscribers).set({
        accessEnabled: args.accessEnabled ? 1 : 0,
      }).where(eq(schema.subscribers.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  regenerateStudentCode: defineAction({
    description: "Owner only (PIN required): issues a new access code for one student; the old code stops working immediately.",
    request: z.object({
      pin: pinStr,
      id: z.number().int().positive(),
    }),
    response: z.object({ accessCode: z.string() }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.pin);
      const db = ctx.db<typeof schema>();
      const accessCode = await generateAccessCode(ctx);
      await db.update(schema.subscribers).set({ accessCode }).where(eq(schema.subscribers.id, args.id));
      ctx.invalidateQueries();
      return { accessCode };
    },
  }),

  getOwnerGate: defineAction({
    description: "Tells the client whether the owner PIN has been created yet (never returns the PIN or its hash).",
    request: z.object({}),
    response: z.object({ hasPin: z.boolean() }),
    async handler(ctx) {
      const stored = await getStoredPinHash(ctx);
      return { hasPin: stored !== null && stored !== "" };
    },
  }),

  setupOwnerPin: defineAction({
    description: "Creates the owner's access PIN the first time (fails if a PIN already exists).",
    request: z.object({ pin: pinStr }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const stored = await getStoredPinHash(ctx);
      if (stored) throw new Error("Já existe um PIN de dono. Use o PIN atual para entrar.");
      await savePinHash(ctx, args.pin);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  verifyOwnerPin: defineAction({
    description: "Checks an owner PIN attempt on the server and reports whether it matches. Wrong attempts feed the brute-force guard; during the lockout this throws the wait message instead of answering.",
    request: z.object({ pin: pinStr }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const stored = await getStoredPinHash(ctx);
      if (!stored) return { ok: false };
      await assertNotLocked(ctx, PIN_GUARD_KEY, "PIN do dono");
      if (!(await pinMatches(args.pin, stored))) {
        await registerGuardFailure(ctx, PIN_GUARD_KEY, PIN_MAX_FAILS, PIN_LOCK_MS);
        return { ok: false };
      }
      await registerGuardSuccess(ctx, PIN_GUARD_KEY);
      if (!stored.startsWith("v2$")) {
        await savePinHash(ctx, args.pin);
      }
      return { ok: true };
    },
  }),

  changeOwnerPin: defineAction({
    description: "Changes the owner's PIN after confirming the current one (guarded against brute force like every PIN check).",
    request: z.object({ currentPin: pinStr, newPin: pinStr }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const stored = await getStoredPinHash(ctx);
      if (!stored) throw new Error("Ainda não há PIN de dono. Crie um primeiro.");
      await assertNotLocked(ctx, PIN_GUARD_KEY, "PIN do dono");
      if (!(await pinMatches(args.currentPin, stored))) {
        await registerGuardFailure(ctx, PIN_GUARD_KEY, PIN_MAX_FAILS, PIN_LOCK_MS);
        throw new Error("PIN atual incorreto.");
      }
      await registerGuardSuccess(ctx, PIN_GUARD_KEY);
      await savePinHash(ctx, args.newPin);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  saveSetting: defineAction({
    description: "Owner only (PIN required): saves one owner setting (Pix key, plan price or business note) by key.",
    request: z.object({
      pin: pinStr,
      key: z.string().trim().min(1).max(40),
      value: z.string().max(1000),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireOwner(ctx, args.pin);
      if (args.key === OWNER_PIN_KEY || args.key.startsWith("sec_")) {
        throw new Error("Essa configuração é protegida pelo PIN do dono.");
      }
      const db = ctx.db<typeof schema>();
      await db.insert(schema.settings)
        .values({ key: args.key, value: args.value })
        .onConflictDoUpdate({ target: schema.settings.key, set: { value: args.value } });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),
} satisfies ActionsModule;
