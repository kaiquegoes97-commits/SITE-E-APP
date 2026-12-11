// Drizzle schema for the owner panel (Painel do Dono - Academia).
//
// settings: key/value rows — the owner's PIN hash, his Pix key and receiver
// name. plans: subscription plans the owner sells (price + duration).
// students: one row per student the owner registered; `code` is the unique
// 6-digit access code the student types in the student app, `blocked` cuts
// the access off, and `expires_on` is the last day the subscription is paid
// through (dates stored as YYYY-MM-DD text, the owner's local calendar day).
// payments: one row per renewal/payment the owner records.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const plans = sqliteTable("plans", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  priceCents: integer("price_cents").notNull().default(0),
  durationDays: integer("duration_days").notNull().default(30),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const students = sqliteTable("students", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  phone: text("phone").notNull().default(""),
  code: text("code").notNull().unique(),
  planId: integer("plan_id"),
  blocked: integer("blocked", { mode: "boolean" }).notNull().default(false),
  startsOn: text("starts_on").notNull(),
  expiresOn: text("expires_on").notNull(),
  notes: text("notes").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const payments = sqliteTable("payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  studentId: integer("student_id").notNull(),
  amountCents: integer("amount_cents").notNull(),
  paidOn: text("paid_on").notNull(),
  method: text("method").notNull().default("Pix"),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
