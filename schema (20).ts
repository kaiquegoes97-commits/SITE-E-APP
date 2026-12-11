// Drizzle schema for the gym app: weekly workout exercises, per-date
// completions, meal plan entries with reminder times, the owner's
// subscriber registry, and owner-editable settings (Pix key, plan prices).

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// One exercise in a weekday's workout list. weekday: 0 = segunda … 6 = domingo.
export const exercises = sqliteTable("exercises", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  weekday: integer("weekday").notNull(),
  name: text("name").notNull(),
  sets: integer("sets").notNull().default(3),
  reps: text("reps").notNull().default("12"),
  weight: text("weight"),
  notes: text("notes"),
  sort: integer("sort").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// One row = the exercise was checked off on that local date (YYYY-MM-DD).
export const completions = sqliteTable("completions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  exerciseId: integer("exercise_id").notNull(),
  date: text("date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// One meal in the food plan. time is local HH:MM; weekdays is a
// comma-separated list of weekday indexes ("" = every day).
export const meals = sqliteTable("meals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  foods: text("foods").notNull(),
  time: text("time").notNull(),
  weekdays: text("weekdays").notNull().default(""),
  reminder: integer("reminder").notNull().default(1),
  sort: integer("sort").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// The owner's private subscriber registry (subscription business area).
export const subscribers = sqliteTable("subscribers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  contact: text("contact"),
  planName: text("plan_name").notNull().default("Mensal"),
  amountCents: integer("amount_cents").notNull().default(0),
  status: text("status", { enum: ["ativo", "pendente", "inadimplente"] })
    .notNull()
    .default("ativo"),
  // 1 = o aluno pode usar a versão do aluno; 0 = acesso bloqueado pelo dono.
  accessEnabled: integer("access_enabled").notNull().default(1),
  // Código individual que o aluno digita uma vez na versão do aluno.
  // Gerado no servidor no cadastro; bloquear o acesso faz o código parar de valer.
  accessCode: text("access_code"),
  startedOn: text("started_on"),
  renewsOn: text("renews_on"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Owner-editable key/value settings: pix_key, plan prices, business notes.
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
