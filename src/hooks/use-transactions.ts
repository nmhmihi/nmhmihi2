'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useToast } from '@/hooks/use-toast';
import type { Transaction } from '@/lib/types';
import {
  enqueueSheetAction,
  fetchTransactionsFromSheet,
  formatTimeForSheet,
  getPendingWriteCount,
  isGoogleSheetsConfigured,
  toSheetTransaction,
  waitForSheetQueueIdle,
} from '@/lib/google-sheets-sync';

const TRANSACTIONS_KEY = 'transactions_v1';
const DELETED_KEY = 'lastDeletedBatch_v1';
const DELETED_WAS_RESET_KEY = 'lastDeletedWasReset_v1';
const LOCAL_RESTORED_KEY = 'localRestoredTransactions_v1';
const SYNC_INTERVAL_MS = 3_000;
const FOCUS_THROTTLE_MS = 1_000;

interface TransactionFormData {
  senderName: string;
  twdAmount: number;
  feeTwd: number | undefined;
}

function generateTransactionId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `tx_${Date.now()}_${randomPart}`;
}

export function useTransactions(userId?: string, exchangeRate?: number) {
  const { toast } = useToast();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [lastDeletedBatch, setLastDeletedBatch] = useState<Transaction[]>([]);
  const [lastDeletedWasReset, setLastDeletedWasReset] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);

  const transactionsRef = useRef<Transaction[]>([]);
  const lastDeletedBatchRef = useRef<Transaction[]>([]);
  const lastDeletedWasResetRef = useRef<boolean>(false);
  const localRestoredRef = useRef<Transaction[]>([]);
  const mutationVersionRef = useRef<number>(0);
  const isFetchingRef = useRef<boolean>(false);
  const lastFocusSyncAtRef = useRef<number>(0);

  const persistTransactions = useCallback((newTransactions: Transaction[]) => {
    transactionsRef.current = newTransactions;
    setTransactions(newTransactions);
    try {
      localStorage.setItem(TRANSACTIONS_KEY, JSON.stringify(newTransactions));
    } catch (error) {
      console.error('Failed to save transactions to storage', error);
    }
  }, []);

  const persistLocalRestored = useCallback((items: Transaction[]) => {
    localRestoredRef.current = items;
    try {
      localStorage.setItem(LOCAL_RESTORED_KEY, JSON.stringify(items));
    } catch (error) {
      console.error('Failed to save local restored transactions to storage', error);
    }
  }, []);

  const persistDeletedBatch = useCallback(
    (deletedBatch: Transaction[], wasReset: boolean) => {
      lastDeletedBatchRef.current = deletedBatch;
      lastDeletedWasResetRef.current = wasReset;
      setLastDeletedBatch(deletedBatch);
      setLastDeletedWasReset(wasReset);
      try {
        localStorage.setItem(DELETED_KEY, JSON.stringify(deletedBatch));
        localStorage.setItem(DELETED_WAS_RESET_KEY, JSON.stringify(wasReset));
      } catch (error) {
        console.error('Failed to save deleted batch to storage', error);
      }
    },
    []
  );

  const syncFromSheet = useCallback(
    async (options?: { manual?: boolean; waitForQueue?: boolean }) => {
      const manual = options?.manual ?? false;
      const waitForQueue = options?.waitForQueue ?? manual;

      if (!isGoogleSheetsConfigured()) {
        if (manual) {
          toast({
            variant: 'destructive',
            title: 'Chưa liên kết Google Sheet',
            description: 'Vui lòng dán URL Web App Apps Script vào cấu hình.',
            duration: 2000,
          });
        }
        return;
      }

      if (isFetchingRef.current) return;

      if (waitForQueue && getPendingWriteCount() > 0) {
        await waitForSheetQueueIdle();
      } else if (!manual && getPendingWriteCount() > 0) {
        // Avoid overwriting optimistic local updates while write queue is still active
        return;
      }

      isFetchingRef.current = true;
      if (manual) {
        setIsSyncing(true);
      }
      const startVersion = mutationVersionRef.current;

      try {
        const remoteTransactions = await fetchTransactionsFromSheet();

        // Discard stale fetch if local mutations occurred while request was in flight
        if (
          mutationVersionRef.current !== startVersion ||
          getPendingWriteCount() > 0
        ) {
          return;
        }

        const remoteIds = new Set(remoteTransactions.map((t) => t.id));
        const localOnly = localRestoredRef.current.filter((t) => !remoteIds.has(t.id));
        const mergedTransactions = [...localOnly, ...remoteTransactions];

        const hasChanged =
          JSON.stringify(mergedTransactions) !== JSON.stringify(transactionsRef.current);
        if (hasChanged) {
          persistTransactions(mergedTransactions);
        }

        if (manual) {
          toast({
            title: 'Đã đồng bộ',
            description: `Đã tải ${remoteTransactions.length} giao dịch phiên hiện tại.`,
            duration: 600,
          });
        }
      } catch (error) {
        console.error('[GoogleSheetsSync] Read failed:', error);
        if (manual) {
          toast({
            variant: 'destructive',
            title: 'Lỗi đồng bộ',
            description: 'Không thể tải dữ liệu từ Google Sheet.',
            duration: 1500,
          });
        }
      } finally {
        isFetchingRef.current = false;
        if (manual) {
          setIsSyncing(false);
        }
      }
    },
    [persistTransactions, toast]
  );

  // Initial load from localStorage cache, then immediately sync from Google Sheet
  useEffect(() => {
    setIsLoading(true);
    try {
      const storedTransactions = localStorage.getItem(TRANSACTIONS_KEY);
      if (storedTransactions) {
        const parsed = JSON.parse(storedTransactions);
        if (Array.isArray(parsed)) {
          transactionsRef.current = parsed;
          setTransactions(parsed);
        }
      }
      const storedDeleted = localStorage.getItem(DELETED_KEY);
      if (storedDeleted) {
        const parsedDeleted = JSON.parse(storedDeleted);
        if (Array.isArray(parsedDeleted)) {
          lastDeletedBatchRef.current = parsedDeleted;
          setLastDeletedBatch(parsedDeleted);
        }
      }
      const storedWasReset = localStorage.getItem(DELETED_WAS_RESET_KEY);
      if (storedWasReset !== null) {
        const parsedWasReset = JSON.parse(storedWasReset) === true;
        lastDeletedWasResetRef.current = parsedWasReset;
        setLastDeletedWasReset(parsedWasReset);
      }
      const storedLocalRestored = localStorage.getItem(LOCAL_RESTORED_KEY);
      if (storedLocalRestored) {
        const parsedLocalRestored = JSON.parse(storedLocalRestored);
        if (Array.isArray(parsedLocalRestored)) {
          localRestoredRef.current = parsedLocalRestored;
        }
      }
    } catch (error) {
      console.error('Failed to load transactions from storage', error);
    }
    setIsLoading(false);

    // Pull active session from Google Sheet on open
    void syncFromSheet({ manual: false });
  }, [syncFromSheet]);

  // Auto-sync on tab return (visibilitychange / focus) and every 15 seconds
  useEffect(() => {
    if (!isGoogleSheetsConfigured()) return;

    const triggerFocusSync = () => {
      const now = Date.now();
      if (now - lastFocusSyncAtRef.current < FOCUS_THROTTLE_MS) return;
      lastFocusSyncAtRef.current = now;
      void syncFromSheet({ manual: false });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerFocusSync();
      }
    };

    const handleWindowFocus = () => {
      triggerFocusSync();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncFromSheet({ manual: false });
      }
    }, SYNC_INTERVAL_MS);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
      window.clearInterval(intervalId);
    };
  }, [syncFromSheet]);

  const dispatchSheetAction = useCallback(
    (payload: Parameters<typeof enqueueSheetAction>[0]) => {
      void enqueueSheetAction(payload).then((ok) => {
        if (!ok && isGoogleSheetsConfigured()) {
          toast({
            variant: 'destructive',
            title: 'Lỗi đồng bộ Google Sheet',
            description: 'Không thể gửi thay đổi lên Google Sheet. Vui lòng thử tải lại.',
            duration: 2000,
          });
        }
      });
    },
    [toast]
  );

  const addTransaction = useCallback(
    (data: TransactionFormData) => {
      if (exchangeRate === undefined) return;

      const twdAmount = data.twdAmount;
      const newTransaction: Transaction = {
        id: generateTransactionId(),
        senderName: data.senderName,
        twdAmount: twdAmount,
        feeTwd: data.feeTwd || 0,
        vndAmount: twdAmount * exchangeRate,
        timestamp: new Date().toISOString(),
        exchangeRate: exchangeRate,
        tag: 'self',
      };

      mutationVersionRef.current += 1;
      persistTransactions([newTransaction, ...transactionsRef.current]);
      toast({
        title: 'Thành công',
        description: 'Đã thêm giao dịch mới.',
        duration: 500,
      });

      dispatchSheetAction({
        action: 'add',
        transaction: toSheetTransaction(newTransaction),
      });
    },
    [dispatchSheetAction, exchangeRate, persistTransactions, toast]
  );

  const editTransaction = useCallback(
    (id: string, data: TransactionFormData, originalExchangeRate: number) => {
      const twdAmount = data.twdAmount;
      let editedTx: Transaction | null = null;

      const updatedTransactions = transactionsRef.current.map((t) => {
        if (t.id !== id) return t;
        editedTx = {
          ...t,
          senderName: data.senderName,
          twdAmount: twdAmount,
          feeTwd: data.feeTwd !== undefined ? data.feeTwd : t.feeTwd,
          vndAmount: twdAmount * originalExchangeRate,
        };
        return editedTx;
      });

      const isLocalOnly = localRestoredRef.current.some((t) => t.id === id);
      if (isLocalOnly && editedTx) {
        const updatedLocal = localRestoredRef.current.map((t) =>
          t.id === id ? editedTx! : t
        );
        persistLocalRestored(updatedLocal);
      }

      mutationVersionRef.current += 1;
      persistTransactions(updatedTransactions);
      toast({
        title: 'Thành công',
        description: 'Đã cập nhật giao dịch.',
        duration: 500,
      });

      if (editedTx && !isLocalOnly) {
        dispatchSheetAction({
          action: 'edit',
          transaction: toSheetTransaction(editedTx),
        });
      }
    },
    [dispatchSheetAction, persistLocalRestored, persistTransactions, toast]
  );

  const deleteTransaction = useCallback(
    (ids: string[]) => {
      const idSet = new Set(ids);
      const current = transactionsRef.current;
      const transactionsToDelete = current.filter((t) => idSet.has(t.id));
      const newTransactions = current.filter((t) => !idSet.has(t.id));

      if (transactionsToDelete.length > 0) {
        const localOnlyIdSet = new Set(localRestoredRef.current.map((t) => t.id));
        const remainingLocal = localRestoredRef.current.filter((t) => !idSet.has(t.id));
        if (remainingLocal.length !== localRestoredRef.current.length) {
          persistLocalRestored(remainingLocal);
        }

        const sheetIdsToDelete = transactionsToDelete
          .filter((t) => !localOnlyIdSet.has(t.id))
          .map((t) => t.id);

        mutationVersionRef.current += 1;
        persistDeletedBatch(transactionsToDelete, false);
        persistTransactions(newTransactions);
        toast({
          title: 'Thành công',
          description: `Đã xóa ${transactionsToDelete.length} giao dịch.`,
          duration: 500,
        });

        if (sheetIdsToDelete.length > 0) {
          dispatchSheetAction({
            action: 'delete',
            ids: sheetIdsToDelete,
          });
        }
      }
    },
    [dispatchSheetAction, persistDeletedBatch, persistLocalRestored, persistTransactions, toast]
  );

  const toggleTransactionTag = useCallback(
    (id: string) => {
      let toggledTx: Transaction | null = null;
      const updatedTransactions = transactionsRef.current.map((t) => {
        if (t.id !== id) return t;
        const nextTag: 'self' | 'other' = t.tag === 'other' ? 'self' : 'other';
        toggledTx = { ...t, tag: nextTag };
        return toggledTx;
      });

      if (!toggledTx) return;
      const confirmedTx: Transaction = toggledTx;

      const isLocalOnly = localRestoredRef.current.some((t) => t.id === id);
      if (isLocalOnly) {
        const updatedLocal = localRestoredRef.current.map((t) =>
          t.id === id ? confirmedTx : t
        );
        persistLocalRestored(updatedLocal);
      }

      mutationVersionRef.current += 1;
      persistTransactions(updatedTransactions);

      if (!isLocalOnly) {
        dispatchSheetAction({
          action: 'toggleTag',
          id: confirmedTx.id,
          tag: confirmedTx.tag === 'other' ? 'other' : 'self',
          transaction: toSheetTransaction(confirmedTx),
        });
      }
    },
    [dispatchSheetAction, persistLocalRestored, persistTransactions]
  );

  const resetTransactions = useCallback(() => {
    const current = transactionsRef.current;
    if (current.length === 0) return;

    const localOnlyIdSet = new Set(localRestoredRef.current.map((t) => t.id));
    const syncedTransactions = current.filter((t) => !localOnlyIdSet.has(t.id));

    const summary = syncedTransactions.reduce(
      (acc, curr) => {
        acc.totalTwd += curr.twdAmount;
        acc.totalVnd += curr.vndAmount;
        acc.totalFeeTwd += curr.feeTwd;
        return acc;
      },
      { totalTwd: 0, totalVnd: 0, totalFeeTwd: 0 }
    );

    mutationVersionRef.current += 1;
    persistLocalRestored([]);
    persistDeletedBatch([...current], true);
    persistTransactions([]);
    toast({
      title: 'Đã làm mới toàn bộ phiên',
      description:
        syncedTransactions.length > 0
          ? 'Đã chốt dòng TỔNG KẾT trên Google Sheet. Bạn có thể khôi phục nếu cần.'
          : 'Đã làm trống danh sách giao dịch trên web.',
      duration: 600,
    });

    if (syncedTransactions.length > 0) {
      dispatchSheetAction({
        action: 'reset',
        summary: {
          ...summary,
          count: syncedTransactions.length,
          formattedTime: formatTimeForSheet(new Date().toISOString()),
        },
      });
    }
  }, [dispatchSheetAction, persistDeletedBatch, persistLocalRestored, persistTransactions, toast]);

  const restoreLastDeleted = useCallback(() => {
    const batch = lastDeletedBatchRef.current;

    if (batch.length === 0) {
      toast({
        variant: 'destructive',
        title: 'Không có gì để khôi phục',
        duration: 500,
      });
      return;
    }

    const existingIds = new Set(transactionsRef.current.map((t) => t.id));
    const uniqueToRestore = batch.filter((t) => !existingIds.has(t.id));
    const restoredTransactions = [...uniqueToRestore, ...transactionsRef.current];

    const existingLocalIds = new Set(localRestoredRef.current.map((t) => t.id));
    const newlyLocalRestored = uniqueToRestore.filter((t) => !existingLocalIds.has(t.id));

    mutationVersionRef.current += 1;
    persistLocalRestored([...newlyLocalRestored, ...localRestoredRef.current]);
    persistTransactions(restoredTransactions);
    persistDeletedBatch([], false);
    toast({
      title: 'Thành công',
      description: `Đã khôi phục ${batch.length} giao dịch (chỉ hiển thị trên web).`,
      duration: 500,
    });
  }, [persistDeletedBatch, persistLocalRestored, persistTransactions, toast]);

  const refreshFromSheet = useCallback(
    (manual = true) => {
      return syncFromSheet({ manual, waitForQueue: true });
    },
    [syncFromSheet]
  );

  return {
    transactions,
    isLoading,
    isSyncing,
    addTransaction,
    editTransaction,
    deleteTransaction,
    resetTransactions,
    restoreLastDeleted,
    refreshFromSheet,
    lastDeletedBatch,
    lastDeletedWasReset,
    toggleTransactionTag,
  };
}
