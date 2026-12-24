import { defineAction, z, type ActionsModule } from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import * as schema from "./schema";

const CURRENCIES = ["د.ل", "$", "€", "£", "ر.س", "ج.م", "د.إ", "د.ت"] as const;
const DEFAULT_CURRENCY = "د.ل";

const transactionFields = {
  type: z.enum(["income", "expense"]),
  amount: z.number().positive().max(1_000_000_000),
  category: z.string().trim().min(1).max(40),
  note: z.string().trim().max(200).default(""),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
};

const transactionOut = z.object({
  id: z.number(),
  type: z.enum(["income", "expense"]),
  amountCents: z.number(),
  category: z.string(),
  note: z.string(),
  date: z.string(),
});

function toCents(amount: number): number {
  const cents = Math.round(amount * 100);
  if (cents <= 0) throw new Error("المبلغ لازم يكون أكبر من صفر");
  return cents;
}

function assertRealDate(date: string): void {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error("التاريخ غير صحيح");
  }
}

// "2026-12" -> the six month keys ending at (and including) that month.
function lastSixMonths(month: string): string[] {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const keys: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    keys.push(d.toISOString().slice(0, 7));
  }
  return keys;
}

export const Actions = {
  getDashboard: defineAction({
    description:
      "Returns the current balance (all-time income minus expenses), the selected month's income/expense/net totals, per-category totals for that month, a six-month income vs expense trend ending at that month, and that month's transactions newest first.",
    request: z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
    }),
    response: z.object({
      currency: z.string(),
      balanceCents: z.number(),
      totalIncomeCents: z.number(),
      totalExpenseCents: z.number(),
      hasAny: z.boolean(),
      month: z.object({
        incomeCents: z.number(),
        expenseCents: z.number(),
        netCents: z.number(),
        count: z.number(),
      }),
      categories: z.array(
        z.object({
          category: z.string(),
          type: z.enum(["income", "expense"]),
          totalCents: z.number(),
          count: z.number(),
        }),
      ),
      trend: z.array(
        z.object({
          month: z.string(),
          incomeCents: z.number(),
          expenseCents: z.number(),
        }),
      ),
      transactions: z.array(transactionOut),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.transactions)
        .orderBy(desc(schema.transactions.date), desc(schema.transactions.id));
      const [currencyRow] = await db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.key, "currency"));

      let totalIncome = 0;
      let totalExpense = 0;
      let monthIncome = 0;
      let monthExpense = 0;
      const categoryMap = new Map<
        string,
        { category: string; type: "income" | "expense"; totalCents: number; count: number }
      >();
      const trendKeys = lastSixMonths(args.month);
      const trendMap = new Map(trendKeys.map((k) => [k, { month: k, incomeCents: 0, expenseCents: 0 }]));
      const monthRows: typeof rows = [];

      for (const row of rows) {
        if (row.type === "income") totalIncome += row.amountCents;
        else totalExpense += row.amountCents;

        const rowMonth = row.date.slice(0, 7);
        const trendEntry = trendMap.get(rowMonth);
        if (trendEntry) {
          if (row.type === "income") trendEntry.incomeCents += row.amountCents;
          else trendEntry.expenseCents += row.amountCents;
        }

        if (rowMonth === args.month) {
          monthRows.push(row);
          if (row.type === "income") monthIncome += row.amountCents;
          else monthExpense += row.amountCents;
          const key = `${row.type}:${row.category}`;
          const entry = categoryMap.get(key) ?? {
            category: row.category,
            type: row.type,
            totalCents: 0,
            count: 0,
          };
          entry.totalCents += row.amountCents;
          entry.count += 1;
          categoryMap.set(key, entry);
        }
      }

      return {
        currency: currencyRow?.value ?? DEFAULT_CURRENCY,
        balanceCents: totalIncome - totalExpense,
        totalIncomeCents: totalIncome,
        totalExpenseCents: totalExpense,
        hasAny: rows.length > 0,
        month: {
          incomeCents: monthIncome,
          expenseCents: monthExpense,
          netCents: monthIncome - monthExpense,
          count: monthRows.length,
        },
        categories: [...categoryMap.values()].sort((a, b) => b.totalCents - a.totalCents),
        trend: trendKeys.map((k) => trendMap.get(k) ?? { month: k, incomeCents: 0, expenseCents: 0 }),
        transactions: monthRows.map((row) => ({
          id: row.id,
          type: row.type,
          amountCents: row.amountCents,
          category: row.category,
          note: row.note,
          date: row.date,
        })),
      };
    },
  }),

  addTransaction: defineAction({
    description:
      "Records one income or expense transaction with an amount, category, optional note, and calendar date (YYYY-MM-DD).",
    request: z.object(transactionFields),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      assertRealDate(args.date);
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.transactions)
        .values({
          type: args.type,
          amountCents: toCents(args.amount),
          category: args.category,
          note: args.note,
          date: args.date,
        })
        .returning();
      if (!inserted) throw new Error("ما قدرناش نسجّلوا الحركة، حاول مرة أخرى");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  updateTransaction: defineAction({
    description:
      "Edits an existing transaction's type, amount, category, note, and date.",
    request: z.object({ id: z.number().int().positive(), ...transactionFields }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      assertRealDate(args.date);
      const db = ctx.db<typeof schema>();
      const updated = await db
        .update(schema.transactions)
        .set({
          type: args.type,
          amountCents: toCents(args.amount),
          category: args.category,
          note: args.note,
          date: args.date,
        })
        .where(eq(schema.transactions.id, args.id))
        .returning();
      if (updated.length === 0) throw new Error("الحركة هذه ما عادش موجودة");
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteTransaction: defineAction({
    description: "Deletes one transaction by id.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const deleted = await db
        .delete(schema.transactions)
        .where(eq(schema.transactions.id, args.id))
        .returning();
      if (deleted.length === 0) throw new Error("الحركة هذه ما عادش موجودة");
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setCurrency: defineAction({
    description: "Sets the currency symbol shown next to amounts.",
    request: z.object({ currency: z.enum(CURRENCIES) }),
    response: z.object({ currency: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.settings)
        .values({ key: "currency", value: args.currency })
        .onConflictDoUpdate({ target: schema.settings.key, set: { value: args.currency } });
      ctx.invalidateQueries();
      return { currency: args.currency };
    },
  }),
} satisfies ActionsModule;
