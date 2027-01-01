import { Fragment, useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { fetchBudgetView } from '../lib/serverApi';
import type { BudgetViewData } from '../types';

type DrillEntry = NonNullable<BudgetViewData['drilldowns']>[string][number];

function monthLabel(month: string | number): string {
  const n = Number(month);
  if (Number.isInteger(n) && n >= 1 && n <= 12) {
    return new Date(Date.UTC(2000, n - 1, 1)).toLocaleString('en-US', {
      month: 'long',
      timeZone: 'UTC',
    });
  }
  return String(month || '—');
}

function shiftLabel(year: number, month: number, offset: number): string {
  const total = year * 12 + (month - 1) + offset;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return `${monthLabel(m)} ${y}`;
}

function DrilldownList({
  entries,
  periodLabels,
}: {
  entries: DrillEntry[] | undefined;
  periodLabels?: Record<string, string>;
}) {
  if (!entries || entries.length === 0) {
    return <div className="budget-drilldown-empty">No matching transactions in Checking.</div>;
  }
  const grouped = entries.some((e) => e.period);
  const groups: Array<{ period: string | undefined; label: string; items: DrillEntry[] }> = [];
  if (grouped) {
    for (const period of ['current', 'previous', 'twoMonthsAgo']) {
      const items = entries.filter((e) => e.period === period);
      if (items.length) groups.push({ period, label: periodLabels?.[period] ?? period, items });
    }
  } else {
    groups.push({ period: undefined, label: '', items: entries });
  }
  return (
    <div className="budget-drilldown">
      {groups.map((group) => (
        <div key={group.period ?? 'all'}>
          {grouped && <div className="budget-drilldown-period">{group.label}</div>}
          {group.items.map((e, i) => (
            <div className="budget-drilldown-row" key={i}>
              <span className="budget-drilldown-date">{e.date}</span>
              <span className="budget-drilldown-desc">{e.description}</span>
              <span className="budget-amount">{e.amount}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Section({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={`budget-section${className ? ` ${className}` : ''}`}>
      <h3 className="budget-section-title">{title}</h3>
      {children}
    </section>
  );
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const fmtCents = (cents: number) => usd.format(cents / 100);

/** Desktop-only grouped bar chart: income vs recorded expenses per month. */
function TrendChart({ trend }: { trend: NonNullable<BudgetViewData['trend']> }) {
  if (!trend || trend.length === 0) {
    return <div className="budget-drilldown-empty">No trend data available.</div>;
  }
  const expensesOf = (t: (typeof trend)[number]) =>
    t.fixedCents + t.variableCents + t.debtCents + t.savingsCents;
  const max = Math.max(
    1,
    ...trend.flatMap((t) => [t.incomeCents, expensesOf(t), Math.abs(t.netCents)])
  );
  const W = 720;
  const H = 190;
  const baseline = H - 30;
  const availH = 150;
  const groupW = W / trend.length;
  const yFor = (v: number) => baseline - (v / max) * availH;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="budget-trend-svg" role="img" aria-label="6-month income versus expenses trend">
        <line x1="0" x2={W} y1={baseline} y2={baseline} stroke="var(--border)" strokeWidth="1" />
        {trend.map((t, i) => {
          const cx = groupW * i + groupW / 2;
          const incH = (t.incomeCents / max) * availH;
          const exp = expensesOf(t);
          const expH = (exp / max) * availH;
          return (
            <g key={`${t.year}-${t.month}`}>
              <rect x={cx - 20} y={baseline - incH} width="16" height={incH} rx="3" fill="#059669">
                <title>{`${t.label} income ${fmtCents(t.incomeCents)}`}</title>
              </rect>
              <rect x={cx + 4} y={baseline - expH} width="16" height={expH} rx="3" fill="#e11d48" opacity="0.75">
                <title>{`${t.label} expenses ${fmtCents(exp)}`}</title>
              </rect>
              <circle cx={cx} cy={yFor(t.netCents)} r="4" fill="#111827">
                <title>{`${t.label} net ${fmtCents(t.netCents)}`}</title>
              </circle>
              <text x={cx} y={H - 10} textAnchor="middle" fontSize="11" fill="var(--text-muted)">
                {t.label.split(' ')[0]}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="budget-trend-legend">
        <span><i className="dot income" /> Income</span>
        <span><i className="dot expense" /> Expenses (recorded)</span>
        <span><i className="dot net" /> Net</span>
      </div>
    </div>
  );
}

function MomTable({ trend }: { trend: NonNullable<BudgetViewData['trend']> }) {
  if (!trend || trend.length < 2) {
    return <div className="budget-drilldown-empty">Need at least two months of data.</div>;
  }
  const cur = trend[trend.length - 1];
  const prev = trend[trend.length - 2];
  const metrics = [
    { label: 'Income', cur: cur.incomeCents, prev: prev.incomeCents },
    { label: 'Fixed expenses', cur: cur.fixedCents, prev: prev.fixedCents },
    { label: 'Variable expenses', cur: cur.variableCents, prev: prev.variableCents },
    { label: 'Debt (recorded)', cur: cur.debtCents, prev: prev.debtCents },
    { label: 'Savings (recorded)', cur: cur.savingsCents, prev: prev.savingsCents },
    { label: 'Net', cur: cur.netCents, prev: prev.netCents },
  ];
  return (
    <div className="budget-table-wrap">
      <table className="budget-table">
        <thead>
          <tr>
            <th>Metric</th>
            <th>{cur.label}</th>
            <th>{prev.label}</th>
            <th>Change</th>
            <th>Change %</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((m) => {
            const change = m.cur - m.prev;
            const pct = m.prev !== 0 ? (change / Math.abs(m.prev)) * 100 : null;
            return (
              <tr key={m.label}>
                <td>{m.label}</td>
                <td>{fmtCents(m.cur)}</td>
                <td>{fmtCents(m.prev)}</td>
                <td className={change > 0 ? 'is-up' : change < 0 ? 'is-down' : ''}>{fmtCents(change)}</td>
                <td className={change > 0 ? 'is-up' : change < 0 ? 'is-down' : ''}>
                  {pct === null ? '—' : `${change >= 0 ? '+' : ''}${pct.toFixed(1)}%`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface DrillRowProps {
  label: string;
  sub?: string;
  amount: string;
  strong?: boolean;
  drillKey?: string;
  expandedKeys: Set<string>;
  onToggle: (key: string) => void;
  drilldowns?: BudgetViewData['drilldowns'];
  periodLabels?: Record<string, string>;
}

function DrillRow({
  label,
  sub,
  amount,
  strong,
  drillKey,
  expandedKeys,
  onToggle,
  drilldowns,
  periodLabels,
}: DrillRowProps) {
  if (!label && !amount) return null;
  const hasDrill = drillKey !== undefined && drilldowns && drillKey in drilldowns;
  const isOpen = drillKey !== undefined && expandedKeys.has(drillKey);
  return (
    <>
      <div className={`budget-row ${strong ? 'is-total' : ''}`}>
        {hasDrill ? (
          <button
            type="button"
            className={`budget-row-button ${isOpen ? 'is-open' : ''}`}
            onClick={() => onToggle(drillKey!)}
            aria-expanded={isOpen}
          >
            <span className="budget-row-label">
              <span>{label || '—'}</span>
              {sub && <span className="budget-row-sub">{sub}</span>}
            </span>
            <ChevronDown size={15} className="budget-chevron" />
          </button>
        ) : (
          <span className="budget-row-label">
            <span>{label || '—'}</span>
            {sub && <span className="budget-row-sub">{sub}</span>}
          </span>
        )}
        <span className="budget-amount">{amount || '—'}</span>
      </div>
      {hasDrill && isOpen && (
        <DrilldownList entries={drilldowns![drillKey!]} periodLabels={periodLabels} />
      )}
    </>
  );
}

export function BudgetView() {
  const [data, setData] = useState<BudgetViewData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [fetchParams, setFetchParams] = useState<{ year: number; month: number } | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchBudgetView(fetchParams?.year, fetchParams?.month)
      .then((budget) => {
        if (!cancelled) setData(budget);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Could not load the Budget tab from Google Sheets.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey, fetchParams]);

  const toggleKey = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const shiftMonth = (offset: number) => {
    const baseYear = fetchParams?.year ?? Number(data?.year);
    const baseMonth = fetchParams?.month ?? Number(data?.month);
    if (!Number.isInteger(baseYear) || !Number.isInteger(baseMonth)) return;
    const total = baseYear * 12 + (baseMonth - 1) + offset;
    setFetchParams({ year: Math.floor(total / 12), month: (total % 12) + 1 });
  };

  if (loading && !data) {
    return <div className="empty-card">Loading your Budget tab from Google Sheets…</div>;
  }

  if (error && !data) {
    return (
      <div className="budget-view">
        <div className="form-error">{error}</div>
        <p className="budget-hint">
          The Budget tab reads your <strong>Budget Sheet - Master</strong> tab in
          Google Sheets (server mode). Check the tab name is
          <code> Budget Sheet - Master </code>
          (or set <code>BUDGET_TAB_NAME</code>) and that the sheet is shared with
          your service account.
        </p>
        <button type="button" className="secondary-btn" onClick={() => setReloadKey((k) => k + 1)}>
          <RefreshCw size={15} /> Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const yearNum = Number(data.year);
  const monthNum = Number(data.month);
  const periodLabels: Record<string, string> = {
    current: `${monthLabel(data.month)} ${data.year}`,
    previous: Number.isInteger(yearNum) && Number.isInteger(monthNum) ? shiftLabel(yearNum, monthNum, -1) : 'Previous',
    twoMonthsAgo:
      Number.isInteger(yearNum) && Number.isInteger(monthNum) ? shiftLabel(yearNum, monthNum, -2) : '2 months ago',
  };

  return (
    <div className="budget-view">
      <div className="budget-head">
        <div>
          <h2 className="budget-title">Budget</h2>
          {error && <p className="form-error budget-inline-error">{error}</p>}
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setReloadKey((k) => k + 1)}
          title="Refresh from Google Sheets"
          aria-label="Refresh from Google Sheets"
        >
          <RefreshCw size={16} />
        </button>
      </div>

      <div className="budget-month-controls">
        <button
          type="button"
          className="icon-btn"
          onClick={() => shiftMonth(-1)}
          aria-label="Previous month"
        >
          <ChevronLeft size={18} />
        </button>
        <div className="budget-month-label">
          <span className="budget-month-name">
            {monthLabel(data.month)} {data.year}
          </span>
          <span className="budget-mode-badge">
            {data.mode === 'computed' ? 'Calculated for this month' : 'From your sheet'}
          </span>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => shiftMonth(1)}
          aria-label="Next month"
        >
          <ChevronRight size={18} />
        </button>
      </div>
      {fetchParams && (
        <button
          type="button"
          className="budget-reset-link"
          onClick={() => setFetchParams(null)}
        >
          Back to month selected in Google Sheet
        </button>
      )}

      <div className="budget-cashflow">
        <span className="budget-cashflow-label">Remaining cash flow</span>
        <span className="budget-cashflow-value">{data.cashFlow.remaining || '—'}</span>
        <div className="budget-cashflow-rows">
          <DrillRow label="Income" amount={data.cashFlow.income} expandedKeys={expandedKeys} onToggle={toggleKey} />
          <DrillRow label="Fixed expenses" amount={data.cashFlow.fixedExpenses} expandedKeys={expandedKeys} onToggle={toggleKey} />
          <DrillRow label="Variable expenses" amount={data.cashFlow.variableExpenses} expandedKeys={expandedKeys} onToggle={toggleKey} />
          <DrillRow label="Debt" amount={data.cashFlow.debt} expandedKeys={expandedKeys} onToggle={toggleKey} />
          <DrillRow label="Savings" amount={data.cashFlow.savings} expandedKeys={expandedKeys} onToggle={toggleKey} />
        </div>
        {data.forecast && (
          <div className="budget-forecast">
            <div className="budget-row is-total">
              <span className="budget-row-label">
                <span>
                  Estimated ending <span className="budget-row-sub">(if no more spending)</span>
                </span>
              </span>
              <span className="budget-amount">{data.forecast.estimatedEnding}</span>
            </div>
            <div className="budget-forecast-note">
              Est. income {data.forecast.estimatedIncome}/mo avg ({data.forecast.estimatedIncomeWindow})
              − spending so far {data.forecast.spendingSoFar}
            </div>
          </div>
        )}
      </div>

      <Section title="6-month trend" className="budget-pc-panel budget-area-trend">
        <TrendChart trend={data.trend ?? []} />
      </Section>

      <Section title="Month over month" className="budget-pc-panel budget-area-mom">
        <MomTable trend={data.trend ?? []} />
      </Section>

      <Section title="Income" className="budget-area-income">
        {data.income.rows.map((r, i) => (
          <DrillRow
            key={i}
            label={r.label}
            sub={r.description}
            amount={r.amount}
            drillKey={r.label ? `income:${r.label}` : undefined}
            expandedKeys={expandedKeys}
            onToggle={toggleKey}
            drilldowns={data.drilldowns}
            periodLabels={periodLabels}
          />
        ))}
        <DrillRow label="Total income" amount={data.income.total} strong expandedKeys={expandedKeys} onToggle={toggleKey} />
      </Section>

      <Section title="Fixed expenses" className="budget-area-fixed">
        {data.fixed.rows.map((r, i) => (
          <DrillRow
            key={i}
            label={r.label}
            sub={r.due}
            amount={r.amount}
            drillKey={r.label ? `fixed:${r.label}` : undefined}
            expandedKeys={expandedKeys}
            onToggle={toggleKey}
            drilldowns={data.drilldowns}
            periodLabels={periodLabels}
          />
        ))}
        <DrillRow label="Total monthly fixed" amount={data.fixed.total} strong expandedKeys={expandedKeys} onToggle={toggleKey} />
      </Section>

      <Section title="Variable expenses — last 3 months" className="budget-area-variable">
        <div className="budget-table-wrap">
          <table className="budget-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>This month</th>
                <th>Prev</th>
                <th>2 mo ago</th>
              </tr>
            </thead>
            <tbody>
              {data.variable.rows.map((r, i) => {
                const key = r.label ? `variable:${r.label}` : undefined;
                const isOpen = key !== undefined && expandedKeys.has(key);
                const hasDrill = key !== undefined && data.drilldowns && key in data.drilldowns;
                return (
                  <Fragment key={i}>
                    <tr
                      key={i}
                      className={hasDrill ? 'budget-clickable-row' : ''}
                      onClick={hasDrill ? () => toggleKey(key!) : undefined}
                    >
                      <td>
                        {r.label}{' '}
                        {hasDrill && <ChevronDown size={13} className={`budget-chevron inline ${isOpen ? 'is-open' : ''}`} />}
                      </td>
                      <td>{r.current}</td>
                      <td>{r.previous}</td>
                      <td>{r.twoMonthsAgo}</td>
                    </tr>
                    {hasDrill && isOpen && (
                      <tr key={`${i}-detail`}>
                        <td colSpan={4}>
                          <DrilldownList entries={data.drilldowns![key!]} periodLabels={periodLabels} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              <tr className="is-total">
                <td>Total</td>
                <td>{data.variable.totals.current}</td>
                <td>{data.variable.totals.previous}</td>
                <td>{data.variable.totals.twoMonthsAgo}</td>
              </tr>
              <tr className="is-total">
                <td>3-month average</td>
                <td>{data.variable.totals.average}</td>
                <td colSpan={2} />
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Debt" className="budget-area-debt">
        <div className="budget-table-wrap">
          <table className="budget-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Due</th>
                <th>Payment</th>
                <th>Rate</th>
                <th>Total owed</th>
                <th>Months left</th>
              </tr>
            </thead>
            <tbody>
              {data.debt.rows.map((r, i) => {
                const key = r.account ? `debt:${r.account}` : undefined;
                const isOpen = key !== undefined && expandedKeys.has(key);
                const hasDrill = key !== undefined && data.drilldowns && key in data.drilldowns;
                return (
                  <Fragment key={i}>
                    <tr
                      key={i}
                      className={hasDrill ? 'budget-clickable-row' : ''}
                      onClick={hasDrill ? () => toggleKey(key!) : undefined}
                    >
                      <td>
                        {r.account}{' '}
                        {hasDrill && <ChevronDown size={13} className={`budget-chevron inline ${isOpen ? 'is-open' : ''}`} />}
                      </td>
                      <td>{r.dueDate}</td>
                      <td>{r.payment}</td>
                      <td>{r.rate}</td>
                      <td>{r.totalOwed}</td>
                      <td>{r.monthsRemaining}</td>
                    </tr>
                    {hasDrill && isOpen && (
                      <tr key={`${i}-detail`}>
                        <td colSpan={6}>
                          <DrilldownList entries={data.drilldowns![key!]} periodLabels={periodLabels} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              <tr className="is-total">
                <td>Total monthly debt</td>
                <td />
                <td>{data.debt.totalMonthly}</td>
                <td colSpan={3} />
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Savings" className="budget-area-savings">
        {data.savings.rows.map((r, i) => (
          <DrillRow
            key={i}
            label={r.label}
            amount={r.amount}
            drillKey={r.label ? `savings:${r.label}` : undefined}
            expandedKeys={expandedKeys}
            onToggle={toggleKey}
            drilldowns={data.drilldowns}
            periodLabels={periodLabels}
          />
        ))}
        <DrillRow label="Savings total" amount={data.savings.total} strong expandedKeys={expandedKeys} onToggle={toggleKey} />
      </Section>

      {data.reflection && (
        <Section title="Reflection" className="budget-area-reflection">
          <p className="budget-reflection">{data.reflection}</p>
        </Section>
      )}

      <p className="budget-hint">
        {data.mode === 'computed'
          ? 'Calculated from your Checking tab for the selected month (same SUMIFS patterns as your sheet, with correct month rollover).'
          : 'Values mirror your Budget Sheet - Master tab for the month/year selected there (cells J1/K5). Use the arrows to calculate other months.'}
      </p>
    </div>
  );
}
