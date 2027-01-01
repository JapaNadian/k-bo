import { jsonResponse } from '../_lib/auth';
import { decodeServiceAccountCredentials, fetchSheetValues } from '../_lib/sheets';
import { parseSheetRow, type SheetRowData } from '../_lib/sheetRows';

// GET /api/budget-view[?year=YYYY&month=M] (session-gated)
//
// No params: mirror the `Budget Sheet - Master` tab exactly as displayed
// (its J1/K5 control cells select the month).
// With year+month: recompute that month from `Checking` using the same
// SUMIFS/MAXIFS patterns the sheet uses (per the Gemini handoff doc),
// including the documented savings sign quirk — except the variable
// 3-month window, which rolls months/years over correctly.
// Either way the response includes:
//   - forecast: Estimated Ending = avg income of the previous 3 months
//     minus spending already recorded in the selected month
//     ("if you didn't spend anymore this month")
//   - drilldowns: underlying Checking lines per category, for tap-to-expand

function budgetTabName(env: any): string {
  return typeof env?.BUDGET_TAB_NAME === 'string' && env.BUDGET_TAB_NAME
    ? env.BUDGET_TAB_NAME
    : 'Budget Sheet - Master';
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents) / 100;
  return `${sign}$${abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function shiftMonth(year: number, month: number, offset: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + offset;
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}

function windowLabel(year: number, month: number): string {
  const first = shiftMonth(year, month, -3);
  const last = shiftMonth(year, month, -1);
  const a = `${MONTHS_SHORT[first.month - 1]} ${first.year}`;
  const b = first.year === last.year ? `${MONTHS_SHORT[last.month - 1]} ${last.year}` : `${MONTHS_SHORT[last.month - 1]} ${last.year}`;
  return first.year === last.year ? `${MONTHS_SHORT[first.month - 1]}–${b}` : `${a}–${b}`;
}

interface CheckingLine {
  categories: string[];
  month: number | null;
  year: number | null;
  amountCents: number | null;
  date: string;
  description: string;
}

function toCheckingLine(data: SheetRowData): CheckingLine {
  return {
    categories: data.categories,
    month: data.month,
    year: data.year,
    amountCents: data.amountCents,
    date: data.date,
    description: data.rawDescription || data.displayDescription,
  };
}

export async function onRequestGet(context: any): Promise<Response> {
  const { env, request } = context;
  if (!env.SPREADSHEET_ID) {
    return jsonResponse({ error: 'SPREADSHEET_ID is not configured' }, 500);
  }
  try {
    decodeServiceAccountCredentials(env);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Google credentials are not configured' },
      500
    );
  }

  const url = new URL(request.url);
  const yearParam = url.searchParams.get('year');
  const monthParam = url.searchParams.get('month');
  const hasParams = yearParam !== null || monthParam !== null;
  let reqYear: number | null = null;
  let reqMonth: number | null = null;
  if (hasParams) {
    reqYear = Number(yearParam);
    reqMonth = Number(monthParam);
    if (
      !Number.isInteger(reqYear) ||
      !Number.isInteger(reqMonth) ||
      reqMonth < 1 ||
      reqMonth > 12 ||
      reqYear < 2000 ||
      reqYear > 2100
    ) {
      return jsonResponse({ error: 'Expected ?year=YYYY&month=M (1-12)' }, 400);
    }
  }

  let budgetRows: unknown[][];
  let checkingRowsRaw: unknown[][];
  try {
    budgetRows = await fetchSheetValues(env, 'A:R', budgetTabName(env));
    checkingRowsRaw = await fetchSheetValues(env, 'A:M');
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to read Google Sheet' },
      502
    );
  }

  const cell = (row1: number, col0: number): string => {
    const value = budgetRows[row1 - 1]?.[col0];
    return value === undefined || value === null ? '' : String(value).trim();
  };
  const range = (fromRow: number, toRow: number) =>
    Array.from({ length: toRow - fromRow + 1 }, (_, i) => fromRow + i);

  const sheetYear = cell(1, 9);
  const sheetMonth = cell(5, 10);
  const effYear = hasParams ? (reqYear as number) : Number(sheetYear);
  const effMonth = hasParams ? (reqMonth as number) : Number(sheetMonth);

  const checking: CheckingLine[] = checkingRowsRaw.map((row, i) => toCheckingLine(parseSheetRow(row, i)));

  const norm = (s: string) => s.trim().toLowerCase();
  const sumCategory = (col: number, label: string, month: number, year: number): number => {
    if (!label || !label.trim()) return 0; // blank allocated rows are not categories
    let sum = 0;
    for (const line of checking) {
      if (line.month === month && line.year === year && norm(line.categories[col] ?? '') === norm(label)) {
        sum += line.amountCents ?? 0;
      }
    }
    return sum;
  };
  const maxCategoryYear = (col: number, label: string, year: number): number => {
    if (!label || !label.trim()) return 0;
    let best: number | null = null;
    for (const line of checking) {
      if (line.year === year && norm(line.categories[col] ?? '') === norm(label) && line.amountCents !== null) {
        best = best === null ? line.amountCents : Math.max(best, line.amountCents);
      }
    }
    return best ?? 0;
  };

  const incomeLabels = range(6, 10).map((r) => ({ label: cell(r, 0), description: cell(r, 1) }));
  const fixedLabels = range(16, 48).map((r) => {
    const dueParts: string[] = [];
    if (cell(r, 1) && cell(r, 1).toLowerCase() !== 'false') dueParts.push('1st–15th');
    if (cell(r, 3) && cell(r, 3).toLowerCase() !== 'false') dueParts.push('16th–31st');
    return { label: cell(r, 0), due: dueParts.join(' · ') };
  });
  const variableLabels = range(6, 21).map((r) => cell(r, 8));
  const debtLabels = range(27, 36).map((r) => cell(r, 8));
  const savingsLabels = range(41, 44).map((r) => cell(r, 8));

  let income: any, fixed: any, variable: any, debt: any, savings: any, cashFlow: any;
  let yearOut = sheetYear;
  let monthOut = sheetMonth;

  if (!hasParams) {
    // Mirror the sheet exactly as displayed (its formulas compute the values).
    income = {
      rows: incomeLabels.map((l, i) => ({ ...l, amount: cell(6 + i, 6) })),
      total: cell(11, 6),
    };
    fixed = {
      rows: fixedLabels.map((l, i) => ({ ...l, amount: cell(16 + i, 5) })),
      total: cell(49, 5),
    };
    variable = {
      rows: variableLabels.map((label, i) => ({
        label,
        current: cell(6 + i, 9),
        previous: cell(6 + i, 11),
        twoMonthsAgo: cell(6 + i, 13),
      })),
      totals: {
        current: cell(22, 9),
        previous: cell(22, 11),
        twoMonthsAgo: cell(22, 13),
        average: cell(23, 9),
      },
    };
    debt = {
      rows: range(27, 36).map((r) => ({
        account: cell(r, 8),
        dueDate: cell(r, 9),
        payment: cell(r, 11),
        rate: cell(r, 13),
        totalOwed: cell(r, 15),
        monthsRemaining: cell(r, 17),
      })),
      totalMonthly: cell(37, 11),
    };
    savings = {
      rows: savingsLabels.map((label, i) => ({ label, amount: cell(41 + i, 11) })),
      total: cell(45, 11),
    };
    cashFlow = {
      income: cell(41, 15),
      fixedExpenses: cell(42, 15),
      variableExpenses: cell(43, 15),
      debt: cell(44, 15),
      savings: cell(45, 15),
      remaining: cell(46, 15),
    };
  } else {
    // Recompute the requested month from Checking (same patterns as the
    // sheet, with correct month/year rollover for the 3-month window).
    yearOut = String(reqYear);
    monthOut = String(reqMonth);
    const y = reqYear as number;
    const m = reqMonth as number;

    const incomeCents = incomeLabels.map((l) => sumCategory(0, l.label, m, y));
    const incomeTotal = incomeCents.reduce((a, b) => a + b, 0);
    income = {
      rows: incomeLabels.map((l, i) => ({ ...l, amount: formatCents(incomeCents[i]) })),
      total: formatCents(incomeTotal),
    };

    const fixedCents = fixedLabels.map((l) => sumCategory(1, l.label, m, y));
    const fixedTotal = -fixedCents.reduce((a, b) => a + b, 0);
    fixed = {
      rows: fixedLabels.map((l, i) => ({ ...l, amount: formatCents(fixedCents[i]) })),
      total: formatCents(fixedTotal),
    };

    const periods = [0, -1, -2].map((off) => shiftMonth(y, m, off));
    const varCentsPerPeriod = periods.map((p) =>
      variableLabels.map((label) => sumCategory(2, label, p.month, p.year))
    );
    const varTotals = varCentsPerPeriod.map((row) => -row.reduce((a, b) => a + b, 0));
    variable = {
      rows: variableLabels.map((label, i) => ({
        label,
        current: formatCents(varCentsPerPeriod[0][i]),
        previous: formatCents(varCentsPerPeriod[1][i]),
        twoMonthsAgo: formatCents(varCentsPerPeriod[2][i]),
      })),
      totals: {
        current: formatCents(varTotals[0]),
        previous: formatCents(varTotals[1]),
        twoMonthsAgo: formatCents(varTotals[2]),
        average: formatCents(Math.round((varTotals[0] + varTotals[1] + varTotals[2]) / 3)),
      },
    };

    const debtCents = debtLabels.map((label) => maxCategoryYear(3, label, y));
    const debtTotal = -debtCents.reduce((a, b) => a + b, 0);
    debt = {
      rows: range(27, 36).map((r, i) => ({
        account: cell(r, 8),
        dueDate: cell(r, 9),
        payment: formatCents(debtCents[i]),
        rate: cell(r, 13),
        totalOwed: cell(r, 15),
        monthsRemaining: cell(r, 17),
      })),
      totalMonthly: formatCents(debtTotal),
    };

    const savingsRaw = savingsLabels.map((label) => sumCategory(4, label, m, y));
    // Mirror the sheet's sign quirk: first savings row negated, rest raw.
    const savingsShown = savingsRaw.map((v, i) => (i === 0 ? -v : v));
    const savingsTotal = savingsShown.reduce((a, b) => a + b, 0);
    savings = {
      rows: savingsLabels.map((label, i) => ({ label, amount: formatCents(savingsShown[i]) })),
      total: formatCents(savingsTotal),
    };

    cashFlow = {
      income: formatCents(incomeTotal),
      fixedExpenses: formatCents(fixedTotal),
      variableExpenses: formatCents(varTotals[0]),
      debt: formatCents(debtTotal),
      savings: formatCents(savingsTotal),
      remaining: formatCents(incomeTotal - fixedTotal - varTotals[0] - debtTotal - savingsTotal),
    };
  }

  // Forecast: Estimated Ending = avg income (previous 3 months)
  // + raw signed spending already recorded in the effective month
  // (fixed + variable-current + debt payments + savings transfers).
  const prevIncomeTotal = (offset: number): number => {
    const p = shiftMonth(effYear, effMonth, offset);
    return incomeLabels.reduce((sum, l) => sum + sumCategory(0, l.label, p.month, p.year), 0);
  };
  const estimatedIncomeCents = Math.round(
    (prevIncomeTotal(-1) + prevIncomeTotal(-2) + prevIncomeTotal(-3)) / 3
  );
  const spendingRawCents =
    fixedLabels.reduce((s, l) => s + sumCategory(1, l.label, effMonth, effYear), 0) +
    variableLabels.reduce((s, l) => s + sumCategory(2, l, effMonth, effYear), 0) +
    debtLabels.reduce((s, l) => s + maxCategoryYear(3, l, effYear), 0) +
    savingsLabels.reduce((s, l) => s + sumCategory(4, l, effMonth, effYear), 0);
  const forecast = {
    estimatedIncome: formatCents(estimatedIncomeCents),
    estimatedIncomeWindow: windowLabel(effYear, effMonth),
    spendingSoFar: formatCents(-spendingRawCents),
    estimatedEnding: formatCents(estimatedIncomeCents + spendingRawCents),
  };

  // Drill-down lines per category (for the effective month; debt = year,
  // matching its MAXIFS-by-year payment; variable spans its 3 months).
  const drilldowns: Record<string, Array<{ date: string; description: string; amount: string; period?: string }>> = {};
  const linesFor = (col: number, label: string, month: number, year: number) =>
    checking
      .filter((l) => l.month === month && l.year === year && norm(l.categories[col] ?? '') === norm(label) && l.amountCents !== null)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((l) => ({ date: l.date, description: l.description, amount: formatCents(l.amountCents as number) }));

  for (const l of incomeLabels) if (l.label) drilldowns[`income:${l.label}`] = linesFor(0, l.label, effMonth, effYear);
  for (const l of fixedLabels) if (l.label) drilldowns[`fixed:${l.label}`] = linesFor(1, l.label, effMonth, effYear);
  for (const label of variableLabels) {
    if (!label) continue;
    const entries: Array<{ date: string; description: string; amount: string; period?: string }> = [];
    (['current', 'previous', 'twoMonthsAgo'] as const).forEach((period, idx) => {
      const p = shiftMonth(effYear, effMonth, -idx);
      for (const e of linesFor(2, label, p.month, p.year)) entries.push({ ...e, period });
    });
    drilldowns[`variable:${label}`] = entries;
  }
  for (const label of debtLabels) {
    if (!label) continue;
    drilldowns[`debt:${label}`] = checking
      .filter((l) => l.year === effYear && norm(l.categories[3] ?? '') === norm(label) && l.amountCents !== null)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((l) => ({ date: l.date, description: l.description, amount: formatCents(l.amountCents as number) }));
  }
  for (const label of savingsLabels) if (label) drilldowns[`savings:${label}`] = linesFor(4, label, effMonth, effYear);

  // Six-month trend ending at the effective month, computed from Checking
  // (debt here is actually recorded that month, unlike the sheet's
  // MAXIFS-by-year payment column used in the Debt section).
  const trend = Array.from({ length: 6 }, (_, idx) => {
    const p = shiftMonth(effYear, effMonth, idx - 5);
    const incomeCents = incomeLabels.reduce(
      (s, l) => s + sumCategory(0, l.label, p.month, p.year),
      0
    );
    const fixedCents = -fixedLabels.reduce(
      (s, l) => s + sumCategory(1, l.label, p.month, p.year),
      0
    );
    const variableCents = -variableLabels.reduce(
      (s, l) => s + sumCategory(2, l, p.month, p.year),
      0
    );
    const debtCents = -debtLabels.reduce(
      (s, l) => s + sumCategory(3, l, p.month, p.year),
      0
    );
    const savingsCents = -savingsLabels.reduce(
      (s, l) => s + sumCategory(4, l, p.month, p.year),
      0
    );
    return {
      year: p.year,
      month: p.month,
      label: `${MONTHS_SHORT[p.month - 1]} ${p.year}`,
      incomeCents,
      fixedCents,
      variableCents,
      debtCents,
      savingsCents,
      netCents: incomeCents - fixedCents - variableCents - debtCents - savingsCents,
    };
  });

  const budget = {
    year: yearOut,
    month: monthOut,
    mode: hasParams ? 'computed' : 'sheet',
    trend,
    income,
    fixed,
    variable,
    debt,
    savings,
    cashFlow,
    forecast,
    drilldowns,
    reflection: cell(48, 8),
  };
  return jsonResponse({ budget });
}
