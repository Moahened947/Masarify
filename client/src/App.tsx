import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, setFailureNoticeText } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

setFailureNoticeText(() => "حدث خطأ، حاول مرة أخرى.");

type Dashboard = ApiResponse<typeof api, "getDashboard">;
type Tx = Dashboard["transactions"][number];
type TxType = Tx["type"];

const CURRENCIES = ["د.ل", "$", "€", "£", "ر.س", "ج.م", "د.إ", "د.ت"] as const;

const PRESET_CATEGORIES: Record<TxType, string[]> = {
  expense: [
    "أكل وشرب",
    "مواصلات وبنزين",
    "سكن وفواتير",
    "صحة",
    "تسوق",
    "اتصالات وإنترنت",
    "ترفيه",
    "تعليم",
    "أخرى",
  ],
  income: ["راتب", "عمل حر", "تجارة", "هدية", "أخرى"],
};

const numberFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function fmtAmount(cents: number): string {
  return numberFmt.format(Math.abs(cents) / 100);
}

function signed(cents: number, currency: string): string {
  const sign = cents > 0 ? "+" : cents < 0 ? "−" : "";
  return `${sign}${fmtAmount(cents)} ${currency}`;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function currentMonth(): string {
  return todayStr().slice(0, 7);
}

function shiftMonth(month: string, delta: number): string {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function monthLabel(month: string): string {
  return new Intl.DateTimeFormat("ar", { month: "long", year: "numeric" }).format(
    new Date(`${month}-01T00:00:00`),
  );
}

function monthShort(month: string): string {
  return new Intl.DateTimeFormat("ar", { month: "short" }).format(
    new Date(`${month}-01T00:00:00`),
  );
}

function dayLabel(date: string): string {
  if (date === todayStr()) return "اليوم";
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yStr = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`;
  if (date === yStr) return "أمس";
  return new Intl.DateTimeFormat("ar", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${date}T00:00:00`));
}

function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[٫,]/g, ".")
    .trim();
}

/* ---------- icons ---------- */

function Icon({ d, size = 20 }: { d: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

const PlusIcon = () => <Icon d="M12 5v14M5 12h14" />;
const PencilIcon = () => (
  <Icon size={17} d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
);
const TrashIcon = () => (
  <Icon size={17} d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
);
const ChevronRightIcon = () => <Icon d="m9 6 6 6-6 6" />;
const ChevronLeftIcon = () => <Icon d="m15 6-6 6 6 6" />;
const ArrowUpIcon = () => <Icon size={16} d="M7 17 17 7M8 7h9v9" />;
const ArrowDownIcon = () => <Icon size={16} d="m7 7 10 10M17 8v9H8" />;
const XIcon = () => <Icon d="M18 6 6 18M6 6l12 12" />;

/* ---------- transaction form ---------- */

function TransactionForm({
  editing,
  currency,
  onClose,
  onSaved,
}: {
  editing: Tx | null;
  currency: string;
  onClose: () => void;
  onSaved: (date: string) => void;
}) {
  const queryClient = useQueryClient();
  const initialType: TxType = editing?.type ?? "expense";
  const editingIsPreset = editing
    ? PRESET_CATEGORIES[editing.type].includes(editing.category)
    : false;

  const [type, setType] = useState<TxType>(initialType);
  const [amount, setAmount] = useState(editing ? String(editing.amountCents / 100) : "");
  const [category, setCategory] = useState(
    editing && editingIsPreset ? editing.category : "",
  );
  const [customCategory, setCustomCategory] = useState(
    editing && !editingIsPreset ? editing.category : "",
  );
  const [date, setDate] = useState(editing?.date ?? todayStr());
  const [note, setNote] = useState(editing?.note ?? "");
  const [error, setError] = useState("");


  const save = useMutation({
    mutationFn: async (payload: {
      type: TxType;
      amount: number;
      category: string;
      note: string;
      date: string;
    }) =>
      editing
        ? await api.updateTransaction({ id: editing.id, ...payload })
        : await api.addTransaction(payload),
    onSuccess: (_data, payload) => {
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      onSaved(payload.date);
    },
    onError: () => setError("ما قدرناش نحفظوا الحركة، راجع البيانات وحاول مرة أخرى."),
  });

  function switchType(next: TxType) {
    setType(next);
    if (category && !PRESET_CATEGORIES[next].includes(category)) setCategory("");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = Number(normalizeDigits(amount));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("اكتب مبلغًا أكبر من صفر.");
      return;
    }
    const finalCategory = customCategory.trim() || category;
    if (!finalCategory) {
      setError("اختر تصنيفًا أو اكتبه بنفسك.");
      return;
    }
    if (!date) {
      setError("اختر تاريخ الحركة.");
      return;
    }
    setError("");
    save.mutate({ type, amount: parsed, category: finalCategory, note: note.trim(), date });
  }

  const typeButton = (value: TxType, label: string) => (
    <button
      type="button"
      aria-pressed={type === value}
      onClick={() => switchType(value)}
      className="flex-1 rounded-full py-2.5 text-base font-semibold transition-colors"
      style={
        type === value
          ? {
              backgroundColor: value === "income" ? "var(--income)" : "var(--expense)",
              color: "#fff",
            }
          : { color: "var(--dim)" }
      }
    >
      {label}
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <button
        type="button"
        aria-label="إغلاق"
        onClick={onClose}
        className="absolute inset-0 bg-black/45"
      />
      <form
        onSubmit={submit}
        className="pb-safe relative max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[var(--surface)] px-5 pt-5 text-[var(--text)] shadow-xl sm:rounded-3xl"
      >
        <div className="pb-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold">
              {editing ? "تعديل الحركة" : "حركة جديدة"}
            </h2>
            <button
              type="button"
              aria-label="إغلاق النموذج"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)]"
            >
              <XIcon />
            </button>
          </div>

          <div
            className="mb-5 flex rounded-full border border-[var(--border)] p-1"
            role="group"
            aria-label="نوع الحركة"
          >
            {typeButton("expense", "مصروف")}
            {typeButton("income", "دخل")}
          </div>

          <label htmlFor="tx-amount" className="mb-1 block text-sm font-medium text-[var(--dim)]">
            المبلغ ({currency})
          </label>
          <input
            {...FIELDS.addTransaction.amount}
            id="tx-amount"
            aria-label="المبلغ"
            inputMode="decimal"
            dir="ltr"
            placeholder="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="num mb-5 w-full rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-center text-3xl font-bold outline-none focus:border-[var(--accent)]"
          />

          <p className="mb-2 text-sm font-medium text-[var(--dim)]">التصنيف</p>
          <div className="mb-3 flex flex-wrap gap-2">
            {PRESET_CATEGORIES[type].map((preset) => {
              const selected = category === preset && !customCategory.trim();
              return (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setCategory(preset);
                    setCustomCategory("");
                  }}
                  className="rounded-full border px-3.5 py-2 text-sm font-medium transition-colors"
                  style={
                    selected
                      ? {
                          backgroundColor: "var(--accent)",
                          borderColor: "var(--accent)",
                          color: "var(--on-accent)",
                        }
                      : { borderColor: "var(--border)", color: "var(--text)" }
                  }
                >
                  {preset}
                </button>
              );
            })}
          </div>
          <input
            {...FIELDS.addTransaction.category}
            required={false}
            aria-label="تصنيف آخر"
            placeholder="أو اكتب تصنيفًا آخر…"
            value={customCategory}
            onChange={(e) => setCustomCategory(e.target.value)}
            className="mb-5 w-full rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-base outline-none focus:border-[var(--accent)]"
          />

          <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="tx-date" className="mb-1 block text-sm font-medium text-[var(--dim)]">
                التاريخ
              </label>
              <input
                {...FIELDS.addTransaction.date}
                id="tx-date"
                type="date"
                aria-label="تاريخ الحركة"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-base outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label htmlFor="tx-note" className="mb-1 block text-sm font-medium text-[var(--dim)]">
                ملاحظة (اختيارية)
              </label>
              <input
                {...FIELDS.addTransaction.note}
                id="tx-note"
                aria-label="ملاحظة"
                placeholder="مثال: سوق الأسبوع"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="w-full rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-base outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="mb-4 text-sm font-medium text-[var(--expense)]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={save.isPending}
            className="w-full rounded-full bg-[var(--accent)] py-3.5 text-base font-bold text-[var(--on-accent)] disabled:opacity-60"
          >
            {save.isPending ? "جارٍ الحفظ…" : editing ? "حفظ التعديل" : "تسجيل الحركة"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ---------- app ---------- */

export function App() {
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(currentMonth());
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Tx | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");

  const dashboard = useQuery({
    queryKey: ["dashboard", month],
    queryFn: () => api.getDashboard({ month }),
  });
  const data = dashboard.data;
  const currency = data?.currency ?? "د.ل";

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["dashboard"] });

  const remove = useMutation({
    mutationFn: (id: number) => api.deleteTransaction({ id }),
    onSuccess: () => {
      setConfirmDeleteId(null);
      setNotice("");
      invalidate();
    },
    onError: () => setNotice("ما قدرناش نحذفوا الحركة، حاول مرة أخرى."),
  });

  const changeCurrency = useMutation({
    mutationFn: (value: (typeof CURRENCIES)[number]) =>
      api.setCurrency({ currency: value }),
    onSuccess: invalidate,
    onError: () => setNotice("ما قدرناش نغيّروا العملة، حاول مرة أخرى."),
  });

  function openAdd() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(tx: Tx) {
    setEditing(tx);
    setConfirmDeleteId(null);
    setFormOpen(true);
  }

  const trendMax = Math.max(
    1,
    ...(data?.trend.flatMap((t) => [t.incomeCents, t.expenseCents]) ?? [1]),
  );
  const expenseCats = data?.categories.filter((c) => c.type === "expense") ?? [];
  const incomeCats = data?.categories.filter((c) => c.type === "income") ?? [];

  const dayGroups: { date: string; items: Tx[]; net: number }[] = [];
  for (const tx of data?.transactions ?? []) {
    const last = dayGroups[dayGroups.length - 1];
    const signedCents = tx.type === "income" ? tx.amountCents : -tx.amountCents;
    if (last && last.date === tx.date) {
      last.items.push(tx);
      last.net += signedCents;
    } else {
      dayGroups.push({ date: tx.date, items: [tx], net: signedCents });
    }
  }

  const categoryGroup = (
    title: string,
    cats: Dashboard["categories"],
    total: number,
    color: string,
  ) =>
    cats.length > 0 && (
      <div className="mb-5">
        <h3 className="mb-2 text-sm font-semibold text-[var(--dim)]">{title}</h3>
        <ul className="space-y-3">
          {cats.map((cat) => {
            const pct = total > 0 ? Math.round((cat.totalCents / total) * 100) : 0;
            return (
              <li key={`${cat.type}:${cat.category}`}>
                <div className="mb-1 flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate font-medium">
                    {cat.category}
                    {cat.count > 1 && (
                      <span className="text-sm text-[var(--dim)]"> ×{cat.count}</span>
                    )}
                  </span>
                  <span className="num shrink-0 text-sm">
                    <span className="font-semibold">{fmtAmount(cat.totalCents)}</span>{" "}
                    <span className="text-[var(--dim)]">
                      {currency} · {pct}%
                    </span>
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--border)]">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.max(pct, 2)}%`, backgroundColor: color }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    );

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />

      <main className="mx-auto w-full max-w-2xl px-4 pb-32">
        {/* Balance */}
        <section className="pt-6">
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-sm font-semibold text-[var(--dim)]">الرصيد الحالي</h1>
            <label className="flex items-center gap-2 text-sm text-[var(--dim)]">
              العملة
              <select
                aria-label="العملة"
                value={currency}
                onChange={(e) => {
                  const value = CURRENCIES.find((c) => c === e.target.value);
                  if (value) changeCurrency.mutate(value);
                }}
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-semibold text-[var(--text)]"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {dashboard.isPending ? (
            <p className="py-8 text-[var(--dim)]">جارٍ التحميل…</p>
          ) : dashboard.isError ? (
            <div className="py-8">
              <p className="mb-3 font-medium text-[var(--expense)]">
                ما قدرناش نحمّلوا بياناتك.
              </p>
              <button
                type="button"
                onClick={() => dashboard.refetch()}
                className="rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)]"
              >
                إعادة المحاولة
              </button>
            </div>
          ) : (
            data && (
              <>
                <p
                  className="num mt-1 text-5xl font-bold leading-tight"
                  style={{
                    color: data.balanceCents < 0 ? "var(--expense)" : "var(--text)",
                  }}
                >
                  {data.balanceCents < 0 ? "−" : ""}
                  {fmtAmount(data.balanceCents)}{" "}
                  <span className="text-xl font-semibold text-[var(--dim)]">{currency}</span>
                </p>
                <p className="num mt-1 text-sm text-[var(--dim)]">
                  إجمالي الدخل{" "}
                  <span className="font-semibold text-[var(--income)]">
                    +{fmtAmount(data.totalIncomeCents)}
                  </span>{" "}
                  · إجمالي المصاريف{" "}
                  <span className="font-semibold text-[var(--expense)]">
                    −{fmtAmount(data.totalExpenseCents)}
                  </span>
                </p>
              </>
            )
          )}
        </section>

        {notice && (
          <p role="alert" className="mt-4 text-sm font-medium text-[var(--expense)]">
            {notice}
          </p>
        )}

        {data && !data.hasAny && (
          <section className="mt-10 rounded-3xl border border-[var(--border)] bg-[var(--surface)] px-6 py-10 text-center">
            <p className="mb-2 text-lg font-bold">ما فيش حركات مسجلة بعد</p>
            <p className="mx-auto mb-6 max-w-sm text-[var(--dim)]">
              سجّل أول دخل أو مصروف، وحيظهر رصيدك وملخصك الشهري هنا.
            </p>
            <button
              type="button"
              onClick={openAdd}
              className="rounded-full bg-[var(--accent)] px-6 py-3 font-bold text-[var(--on-accent)]"
            >
              سجّل أول حركة
            </button>
          </section>
        )}

        {data && data.hasAny && (
          <>
            {/* Month navigation + summary */}
            <section className="mt-6 border-t border-[var(--border)] pt-4">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  aria-label="الشهر السابق"
                  onClick={() => setMonth(shiftMonth(month, -1))}
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)]"
                >
                  <ChevronRightIcon />
                </button>
                <div className="text-center">
                  <h2 className="text-lg font-bold">{monthLabel(month)}</h2>
                  {month !== currentMonth() && (
                    <button
                      type="button"
                      onClick={() => setMonth(currentMonth())}
                      className="text-sm font-medium text-[var(--accent)]"
                    >
                      ارجع للشهر الحالي
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="الشهر التالي"
                  onClick={() => setMonth(shiftMonth(month, 1))}
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)]"
                >
                  <ChevronLeftIcon />
                </button>
              </div>

              <div className="mt-4 grid grid-cols-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] px-2 py-4 text-center">
                <div>
                  <p className="text-sm text-[var(--dim)]">الدخل</p>
                  <p className="num mt-0.5 text-lg font-bold text-[var(--income)]">
                    +{fmtAmount(data.month.incomeCents)}
                  </p>
                </div>
                <div className="border-x border-[var(--border)]">
                  <p className="text-sm text-[var(--dim)]">المصاريف</p>
                  <p className="num mt-0.5 text-lg font-bold text-[var(--expense)]">
                    −{fmtAmount(data.month.expenseCents)}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-[var(--dim)]">الصافي</p>
                  <p
                    className="num mt-0.5 text-lg font-bold"
                    style={{
                      color:
                        data.month.netCents < 0
                          ? "var(--expense)"
                          : data.month.netCents > 0
                            ? "var(--income)"
                            : "var(--text)",
                    }}
                  >
                    {data.month.netCents > 0 ? "+" : data.month.netCents < 0 ? "−" : ""}
                    {fmtAmount(data.month.netCents)}
                  </p>
                </div>
              </div>
              <p className="mt-2 text-center text-sm text-[var(--dim)]">
                {data.month.count === 0
                  ? "لا حركات في هذا الشهر"
                  : `${data.month.count} ${data.month.count === 1 ? "حركة" : "حركة"} في هذا الشهر`}
              </p>
            </section>

            {/* Six-month trend */}
            <section className="mt-8">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-bold">آخر 6 أشهر</h2>
                <p className="flex items-center gap-4 text-sm text-[var(--dim)]">
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: "var(--income)" }}
                    />
                    دخل
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: "var(--expense)" }}
                    />
                    مصاريف
                  </span>
                </p>
              </div>
              <div dir="ltr" className="flex items-end gap-2">
                {data.trend.map((t) => (
                  <div key={t.month} className="flex flex-1 flex-col items-center gap-1.5">
                    <div className="flex h-28 items-end gap-1">
                      <div
                        title={`دخل ${monthLabel(t.month)}: ${fmtAmount(t.incomeCents)} ${currency}`}
                        className="w-3 rounded-t-md sm:w-4"
                        style={{
                          height: `${Math.max((t.incomeCents / trendMax) * 100, t.incomeCents > 0 ? 3 : 0)}%`,
                          backgroundColor: "var(--income)",
                          opacity: t.month === month ? 1 : 0.45,
                        }}
                      />
                      <div
                        title={`مصاريف ${monthLabel(t.month)}: ${fmtAmount(t.expenseCents)} ${currency}`}
                        className="w-3 rounded-t-md sm:w-4"
                        style={{
                          height: `${Math.max((t.expenseCents / trendMax) * 100, t.expenseCents > 0 ? 3 : 0)}%`,
                          backgroundColor: "var(--expense)",
                          opacity: t.month === month ? 1 : 0.45,
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      aria-label={`عرض شهر ${monthLabel(t.month)}`}
                      aria-pressed={t.month === month}
                      onClick={() => setMonth(t.month)}
                      className="px-1 text-xs"
                      style={{
                        color: t.month === month ? "var(--text)" : "var(--dim)",
                        fontWeight: t.month === month ? 700 : 400,
                      }}
                    >
                      {monthShort(t.month)}
                    </button>
                  </div>
                ))}
              </div>
            </section>

            {/* Categories */}
            {data.categories.length > 0 && (
              <section className="mt-8 border-t border-[var(--border)] pt-5">
                <h2 className="mb-4 font-bold">تصنيفات {monthLabel(month)}</h2>
                {categoryGroup(
                  "المصاريف حسب التصنيف",
                  expenseCats,
                  data.month.expenseCents,
                  "var(--expense)",
                )}
                {categoryGroup(
                  "الدخل حسب التصنيف",
                  incomeCats,
                  data.month.incomeCents,
                  "var(--income)",
                )}
              </section>
            )}

            {/* Transactions */}
            <section className="mt-8 border-t border-[var(--border)] pt-5">
              <h2 className="mb-2 font-bold">حركات الشهر</h2>
              {dayGroups.length === 0 ? (
                <p className="py-6 text-center text-[var(--dim)]">
                  لا حركات في {monthLabel(month)}.
                </p>
              ) : (
                dayGroups.map((group) => (
                  <div key={group.date} className="mt-4">
                    <div className="flex items-baseline justify-between">
                      <h3 className="text-sm font-semibold text-[var(--dim)]">
                        {dayLabel(group.date)}
                      </h3>
                      <span
                        className="num text-sm font-medium"
                        style={{
                          color:
                            group.net < 0
                              ? "var(--expense)"
                              : group.net > 0
                                ? "var(--income)"
                                : "var(--dim)",
                        }}
                      >
                        {signed(group.net, currency)}
                      </span>
                    </div>
                    <ul>
                      {group.items.map((tx) => (
                        <li
                          key={tx.id}
                          className="flex items-center gap-3 border-b border-[var(--border)] py-3 last:border-b-0"
                        >
                          <span
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                            style={{
                              color:
                                tx.type === "income" ? "var(--income)" : "var(--expense)",
                              backgroundColor: `color-mix(in srgb, ${
                                tx.type === "income" ? "var(--income)" : "var(--expense)"
                              } 14%, transparent)`,
                            }}
                          >
                            {tx.type === "income" ? <ArrowDownIcon /> : <ArrowUpIcon />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{tx.category}</p>
                            {tx.note && (
                              <p className="truncate text-sm text-[var(--dim)]">{tx.note}</p>
                            )}
                          </div>
                          {confirmDeleteId === tx.id ? (
                            <span className="flex shrink-0 items-center gap-2">
                              <span className="text-sm font-medium">تحذفها؟</span>
                              <button
                                type="button"
                                aria-label={`تأكيد حذف ${tx.category}`}
                                disabled={remove.isPending}
                                onClick={() => remove.mutate(tx.id)}
                                className="rounded-full bg-[var(--expense)] px-3.5 py-1.5 text-sm font-bold text-white disabled:opacity-60"
                              >
                                حذف
                              </button>
                              <button
                                type="button"
                                aria-label="إلغاء الحذف"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-full border border-[var(--border)] px-3.5 py-1.5 text-sm font-medium"
                              >
                                إلغاء
                              </button>
                            </span>
                          ) : (
                            <>
                              <span
                                className="num shrink-0 font-bold"
                                style={{
                                  color:
                                    tx.type === "income"
                                      ? "var(--income)"
                                      : "var(--expense)",
                                }}
                              >
                                {signed(
                                  tx.type === "income" ? tx.amountCents : -tx.amountCents,
                                  currency,
                                )}
                              </span>
                              <button
                                type="button"
                                aria-label={`تعديل ${tx.category}`}
                                onClick={() => openEdit(tx)}
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
                              >
                                <PencilIcon />
                              </button>
                              <button
                                type="button"
                                aria-label={`حذف ${tx.category}`}
                                onClick={() => setConfirmDeleteId(tx.id)}
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
                              >
                                <TrashIcon />
                              </button>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </section>
          </>
        )}
      </main>

      {data?.hasAny && (
        <button
          type="button"
          onClick={openAdd}
          className="bottom-safe-offset-5 fixed left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full bg-[var(--accent)] px-6 py-3.5 text-base font-bold text-[var(--on-accent)] shadow-lg"
        >
          <PlusIcon />
          حركة جديدة
        </button>
      )}

      {formOpen && (
        <TransactionForm
          editing={editing}
          currency={currency}
          onClose={() => setFormOpen(false)}
          onSaved={(date) => {
            setFormOpen(false);
            setEditing(null);
            setMonth(date.slice(0, 7));
          }}
        />
      )}
    </div>
  );
}
