import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Layers,
  ListChecks,
  Lock,
  Plus,
  RefreshCw,
  Undo2,
  Wallet,
} from 'lucide-react';
import { AddModal } from './components/AddModal';
import { CategoryPicker } from './components/CategoryPicker';
import { BudgetView } from './components/BudgetView';
import { LockScreen } from './components/LockScreen';
import { ReviewedSheet } from './components/ReviewedSheet';
import { SplitEditor } from './components/SplitEditor';
import { SwipeCard } from './components/SwipeCard';
import { SAMPLE_SYNC_BATCH } from './data/sampleTransactions';
import { applySplit, applySyncBatch, createEmptySyncState, splitTransaction } from './lib/sync';
import {
  AuthRequiredError,
  categorizeSheetCard,
  fetchServerState,
  fetchSheetCards,
  login as apiLogin,
  logout as apiLogout,
  saveServerState,
  splitSheetCard,
} from './lib/serverApi';
import type { BudgetTransaction, PlaidRawTransaction, SplitPartInput, SyncState } from './types';

const STORAGE_KEY = 'kbo_budget_sync_state_v1';

function loadInitialState(): SyncState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SyncState;
      if (parsed && parsed.transactions) return parsed;
    }
  } catch {
    // Fallback to sample seed data
  }
  return applySyncBatch(createEmptySyncState(), SAMPLE_SYNC_BATCH, 'sample');
}

export function App() {
  const [syncState, setSyncState] = useState<SyncState>(loadInitialState);
  const [view, setView] = useState<'swipe' | 'sheet' | 'budget'>('swipe');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [lastUndoId, setLastUndoId] = useState<string | null>(null);
  // Snapshot enabling one-tap undo of a split (restores parent, drops parts).
  // Only one of lastUndoId / splitUndo is set at a time (the last action).
  const [splitUndo, setSplitUndo] = useState<{
    parent: BudgetTransaction;
    childIds: string[];
  } | null>(null);

  // 'checking' while probing the API on load; 'sheet' when the Google Sheet
  // (Checking tab) is the source of truth; 'server' when the legacy D1 blob
  // owns persistence; 'local' fallback (plain Vite dev / API unreachable);
  // 'locked' when the server demands a password.
  const [dataMode, setDataMode] = useState<'checking' | 'sheet' | 'server' | 'local' | 'locked'>(
    'checking'
  );
  const [sheetError, setSheetError] = useState<string | null>(null);

  const applySheetCards = (cards: BudgetTransaction[], fetchedAt: string) => {
    setSyncState({
      cursor: null,
      lastSyncedAt: fetchedAt,
      transactions: Object.fromEntries(cards.map((c) => [c.externalId, c])),
    });
    setSheetError(null);
    setLastUndoId(null);
    setSplitUndo(null);
  };

  const refreshSheetCards = async () => {
    try {
      const sheet = await fetchSheetCards();
      applySheetCards(sheet.cards, sheet.fetchedAt);
      setView('swipe');
    } catch (err) {
      if (err instanceof AuthRequiredError) setDataMode('locked');
      else setSheetError(err instanceof Error ? err.message : 'Failed to refresh from Google Sheet');
    }
  };

  // Try the server once on load. Google Sheet cards win when configured;
  // otherwise fall back to the legacy D1 blob, then localStorage.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const sheet = await fetchSheetCards();
        if (cancelled) return;
        setDataMode('sheet');
        applySheetCards(sheet.cards, sheet.fetchedAt);
        return;
      } catch (sheetErr) {
        if (cancelled) return;
        if (sheetErr instanceof AuthRequiredError) {
          setDataMode('locked');
          return;
        }
      }
      try {
        const serverState = await fetchServerState();
        if (cancelled) return;
        setDataMode('server');
        if (serverState) {
          setSyncState(serverState);
        } else {
          await saveServerState(syncState);
        }
      } catch (err) {
        if (cancelled) return;
        setDataMode(err instanceof AuthRequiredError ? 'locked' : 'local');
      }
    })();
    return () => {
      cancelled = true;
    };
    // syncState intentionally captured from first render only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (dataMode === 'server') {
      const timer = setTimeout(() => {
        saveServerState(syncState).catch((err) => {
          if (err instanceof AuthRequiredError) setDataMode('locked');
        });
      }, 400);
      return () => clearTimeout(timer);
    }
    if (dataMode === 'local') {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(syncState));
      } catch {
        // Ignore storage quota errors
      }
    }
    // 'checking'/'locked': persist nothing until mode resolves.
  }, [syncState, dataMode]);

  const handleLogin = async (password: string) => {
    await apiLogin(password);
    try {
      const sheet = await fetchSheetCards();
      setDataMode('sheet');
      applySheetCards(sheet.cards, sheet.fetchedAt);
      return;
    } catch (sheetErr) {
      if (sheetErr instanceof AuthRequiredError) throw sheetErr;
      // Sheets not configured/reachable: fall back to legacy blob mode.
    }
    const serverState = await fetchServerState();
    setDataMode('server');
    if (serverState) {
      setSyncState(serverState);
    } else {
      // First unlocked device: migrate its local state to the server.
      await saveServerState(syncState);
    }
  };

  const handleLogout = async () => {
    await apiLogout();
    setDataMode('locked');
  };

  const allTransactions = useMemo(
    () => Object.values(syncState.transactions),
    [syncState]
  );

  const queue = useMemo(
    () =>
      allTransactions
        .filter((t) => t.status !== 'removed' && t.reviewStatus === 'unreviewed')
        .sort((a, b) => b.date.localeCompare(a.date)),
    [allTransactions]
  );

  const categorizedCount = useMemo(
    () =>
      allTransactions.filter(
        (t) => t.status !== 'removed' && t.reviewStatus === 'categorized'
      ).length,
    [allTransactions]
  );

  const currentTxn = queue[0];
  const nextTxn = queue[1];

  const handleCategorize = (externalId: string, categoryId: string, note = '') => {
    const sheetTxn = syncState.transactions[externalId];
    const isSheetCard = sheetTxn?.source === 'sheet' && sheetTxn.sheetRowNumber != null;
    setSyncState((prev) => {
      const existing = prev.transactions[externalId];
      if (!existing) return prev;
      return {
        ...prev,
        transactions: {
          ...prev.transactions,
          [externalId]: {
            ...existing,
            categoryId,
            note,
            reviewStatus: 'categorized',
            updatedAt: new Date().toISOString(),
          },
        },
      };
    });
    if (isSheetCard && sheetTxn) {
      // Sheet mode: Google Sheets is the record — write the category there
      // (optimistic locally, rollback if the write fails). No undo: the
      // sheet write is intentional and visible to the external agent.
      setLastUndoId(null);
      setSheetError(null);
      categorizeSheetCard({
        rowNumber: sheetTxn.sheetRowNumber as number,
        categoryId,
        note: note.trim() ? note : undefined,
        expected: {
          date: sheetTxn.date,
          amountCents: sheetTxn.amountCents,
          description: sheetTxn.description,
        },
      }).catch((err) => {
        setSyncState((prev) =>
          prev.transactions[externalId]
            ? {
                ...prev,
                transactions: { ...prev.transactions, [externalId]: sheetTxn },
              }
            : prev
        );
        if (err instanceof AuthRequiredError) {
          setDataMode('locked');
        } else {
          setSheetError(
            err instanceof Error ? err.message : 'Failed to update Google Sheet'
          );
        }
      });
    } else {
      setLastUndoId(externalId);
    }
    setSplitUndo(null);
  };

  const handleSkip = (externalId: string) => {
    setSyncState((prev) => {
      const existing = prev.transactions[externalId];
      if (!existing) return prev;
      return {
        ...prev,
        transactions: {
          ...prev.transactions,
          [externalId]: {
            ...existing,
            reviewStatus: 'skipped',
            updatedAt: new Date().toISOString(),
          },
        },
      };
    });
    setLastUndoId(externalId);
    setSplitUndo(null);
  };

  const handleReopen = (externalId: string) => {
    setSyncState((prev) => {
      const existing = prev.transactions[externalId];
      if (!existing) return prev;
      return {
        ...prev,
        transactions: {
          ...prev.transactions,
          [externalId]: {
            ...existing,
            reviewStatus: 'unreviewed',
            updatedAt: new Date().toISOString(),
          },
        },
      };
    });
    if (lastUndoId === externalId) setLastUndoId(null);
    // Reopening a split part makes whole-split undo unsafe, so drop it.
    if (splitUndo?.childIds.includes(externalId)) setSplitUndo(null);
  };

  const handleSplit = (externalId: string, parts: SplitPartInput[]) => {
    const parent = syncState.transactions[externalId];
    if (!parent) return;

    if (parent.source === 'sheet' && parent.sheetRowNumber != null) {
      // Sheet split: part 1 stays on the sheet row, parts 2+ are appended
      // there by the server. Optimistic locally, rollback on failure.
      const children = splitTransaction(parent, parts);
      setSplitOpen(false);
      setSheetError(null);
      setSyncState((prev) => applySplit(prev, externalId, parts));
      setLastUndoId(null);
      setSplitUndo(null);
      splitSheetCard({
        rowNumber: parent.sheetRowNumber,
        parts,
        expected: {
          date: parent.date,
          amountCents: parent.amountCents,
          description: parent.description,
        },
      })
        .then((result) => {
          if (result.startRow) {
            setSyncState((prev) => {
              const transactions = { ...prev.transactions };
              children.forEach((child, i) => {
                if (transactions[child.externalId]) {
                  transactions[child.externalId] = {
                    ...transactions[child.externalId],
                    sheetRowNumber: result.startRow! + i - 1,
                  };
                }
              });
              return { ...prev, transactions };
            });
          }
        })
        .catch((err) => {
          setSyncState((prev) => {
            const transactions = { ...prev.transactions };
            for (const child of children) delete transactions[child.externalId];
            transactions[externalId] = parent;
            return { ...prev, transactions };
          });
          if (err instanceof AuthRequiredError) {
            setDataMode('locked');
          } else {
            setSheetError(
              err instanceof Error ? err.message : 'Failed to split in Google Sheet'
            );
          }
        });
      return;
    }

    const childIds = splitTransaction(parent, parts).map((c) => c.externalId);
    setSyncState((prev) => applySplit(prev, externalId, parts));
    setSplitUndo({ parent, childIds });
    setLastUndoId(null);
    setSplitOpen(false);
  };

  const handleUndoSplit = () => {
    if (!splitUndo) return;
    setSyncState((prev) => {
      const transactions = { ...prev.transactions };
      for (const id of splitUndo.childIds) delete transactions[id];
      transactions[splitUndo.parent.externalId] = splitUndo.parent;
      return { ...prev, transactions };
    });
    setSplitUndo(null);
  };

  const handleImport = (items: PlaidRawTransaction[], source: 'csv' | 'manual') => {
    setSyncState((prev) =>
      applySyncBatch(
        prev,
        {
          next_cursor: `cursor_${source}_${Date.now()}`,
          added: items,
          modified: [],
          removed: [],
        },
        source
      )
    );
    setView('swipe');
  };

  const handleResetDemo = () => {
    const fresh = applySyncBatch(createEmptySyncState(), SAMPLE_SYNC_BATCH, 'sample');
    setSyncState(fresh);
    setLastUndoId(null);
    setSplitUndo(null);
    setSplitOpen(false);
    setView('swipe');
  };

  if (dataMode === 'locked') {
    return (
      <div className="app-shell">
        <div className="phone-frame">
          <LockScreen onLogin={handleLogin} />
        </div>
      </div>
    );
  }

  if (dataMode === 'checking') {
    return (
      <div className="app-shell">
        <div className="phone-frame">
          <div className="lock-screen">
            <p className="lock-subtitle">Loading K-bo Budget…</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div className={`phone-frame${view === 'budget' ? ' is-budget-wide' : ''}`}>
        <header className="top-bar">
          <div>
            <h1 className="brand-title">K-bo Budget</h1>
            <p className="brand-subtitle">
              {queue.length > 0 ? `${queue.length} to swipe` : 'All caught up'}
              {categorizedCount > 0 ? ` · ${categorizedCount} ready` : ''}
              {dataMode === 'sheet' ? ' · Google Sheet' : dataMode === 'server' ? ' · server' : ''}
            </p>
          </div>
          <div className="top-actions">
            {(lastUndoId || splitUndo) && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  if (splitUndo) handleUndoSplit();
                  else if (lastUndoId) handleReopen(lastUndoId);
                }}
                title={splitUndo ? 'Undo split' : 'Undo last swipe'}
                aria-label={splitUndo ? 'Undo split' : 'Undo last swipe'}
              >
                <Undo2 size={18} />
              </button>
            )}
            <button
              type="button"
              className="icon-btn primary-soft"
              onClick={() => setAddOpen(true)}
              title="Import CSV or add transaction"
              aria-label="Add transactions"
            >
              <Plus size={19} />
            </button>
            {(dataMode === 'server' || dataMode === 'sheet') && (
              <button
                type="button"
                className="icon-btn"
                onClick={handleLogout}
                title="Lock (log out)"
                aria-label="Lock (log out)"
              >
                <Lock size={17} />
              </button>
            )}
          </div>
        </header>

        <main className="main-area">
          {sheetError && (
            <button type="button" className="form-error sheet-error" onClick={() => setSheetError(null)} title="Dismiss">
              {sheetError} (tap to dismiss)
            </button>
          )}
          {view === 'swipe' ? (
            currentTxn ? (
              <SwipeCard
                key={currentTxn.externalId}
                transaction={currentTxn}
                nextTransaction={nextTxn}
                onAccept={(note) => {
                  if (currentTxn.suggestedCategoryId) {
                    handleCategorize(
                      currentTxn.externalId,
                      currentTxn.suggestedCategoryId,
                      note ?? currentTxn.note
                    );
                  } else {
                    setPickerOpen(true);
                  }
                }}
                onSkip={() => handleSkip(currentTxn.externalId)}
                onOpenPicker={() => setPickerOpen(true)}
                onSplit={() => setSplitOpen(true)}
              />
            ) : (
              <div className="all-done">
                <CheckCircle2 size={54} className="done-icon" />
                <h2>Queue cleared!</h2>
                <p>
                  {dataMode === 'sheet' ? (
                    <>
                      All uncategorized lines are cleared. Categorized lines have been
                      updated directly in <strong>Master - Budget</strong> (columns A:E).
                    </>
                  ) : (
                    <>
                      All transactions are reviewed. Open the <strong>Sheet</strong> tab to
                      copy them directly into <strong>Master - Budget</strong>.
                    </>
                  )}
                </p>
                <div className="done-actions">
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => setView('sheet')}
                  >
                    Open Sheet View
                  </button>
                  {dataMode === 'sheet' ? (
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={refreshSheetCards}
                    >
                      <RefreshCw size={15} />
                      Refresh from Google Sheet
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={handleResetDemo}
                    >
                      <RefreshCw size={15} />
                      Reload Sample Data
                    </button>
                  )}
                </div>
              </div>
            )
          ) : view === 'budget' ? (
            <BudgetView />
          ) : (
            <ReviewedSheet
              transactions={allTransactions}
              onReopen={handleReopen}
              serverMode={dataMode === 'server'}
              sheetMode={dataMode === 'sheet'}
              onSheetAppended={async () => {
                // Server stamped exportedAt on appended rows; reload so the
                // local cache/synced snapshot matches before next save.
                const serverState = await fetchServerState();
                if (serverState) {
                  setSyncState(serverState);
                }
              }}
            />
          )}
        </main>

        <nav className="bottom-nav" aria-label="Primary navigation">
          <button
            type="button"
            className={`nav-btn ${view === 'swipe' ? 'active' : ''}`}
            onClick={() => setView('swipe')}
          >
            <Layers size={20} />
            <span>Swipe</span>
            {queue.length > 0 && <span className="nav-badge">{queue.length}</span>}
          </button>
          <button
            type="button"
            className={`nav-btn ${view === 'sheet' ? 'active' : ''}`}
            onClick={() => setView('sheet')}
          >
            <ListChecks size={20} />
            <span>Sheet</span>
            {categorizedCount > 0 && (
              <span className="nav-badge emerald">{categorizedCount}</span>
            )}
          </button>
          <button
            type="button"
            className={`nav-btn ${view === 'budget' ? 'active' : ''}`}
            onClick={() => setView('budget')}
          >
            <Wallet size={20} />
            <span>Budget</span>
          </button>
        </nav>

        {pickerOpen && currentTxn && (
          <CategoryPicker
            transaction={currentTxn}
            initialNote={currentTxn.note}
            onSelect={(categoryId, note) => {
              handleCategorize(currentTxn.externalId, categoryId, note);
              setPickerOpen(false);
            }}
            onClose={() => setPickerOpen(false)}
          />
        )}

        {splitOpen && currentTxn && (
          <SplitEditor
            transaction={currentTxn}
            onSave={(parts) => handleSplit(currentTxn.externalId, parts)}
            onClose={() => setSplitOpen(false)}
          />
        )}

        {addOpen && (
          <AddModal
            onImport={handleImport}
            onClose={() => setAddOpen(false)}
          />
        )}
      </div>
    </div>
  );
}

export default App;
