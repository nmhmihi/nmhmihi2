import { format, parseISO } from 'date-fns';
import type { Transaction } from '@/lib/types';

/**
 * URL Web App của Google Apps Script dùng cho đồng bộ 2 chiều Google Sheets.
 */
export const GOOGLE_SHEETS_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbwmuKxO0SWgBFjAkAyZFbmeTX8x1Cspob_hspyMgIWwvQsxx4yf6svm9Mps_MaimiZ2tw/exec';

export function isGoogleSheetsConfigured(): boolean {
  const url = GOOGLE_SHEETS_WEBHOOK_URL.trim();
  return (
    url.length > 0 &&
    !url.includes('[DÁN LINK') &&
    (url.startsWith('https://script.google.com/') || url.startsWith('https://'))
  );
}

export function formatTimeForSheet(isoTimestamp?: string): string {
  try {
    const date = isoTimestamp ? parseISO(isoTimestamp) : new Date();
    if (isNaN(date.getTime())) {
      return format(new Date(), 'dd/MM/yy HH:mm');
    }
    return format(date, 'dd/MM/yy HH:mm');
  } catch {
    return format(new Date(), 'dd/MM/yy HH:mm');
  }
}

export interface SheetTransactionPayload extends Transaction {
  formattedTime: string;
}

export type SheetSyncPayload =
  | {
      action: 'add';
      transaction: SheetTransactionPayload;
    }
  | {
      action: 'edit';
      transaction: SheetTransactionPayload;
    }
  | {
      action: 'toggleTag';
      id: string;
      tag: 'self' | 'other';
      transaction: SheetTransactionPayload;
    }
  | {
      action: 'delete';
      ids: string[];
    }
  | {
      action: 'restore';
      transactions: SheetTransactionPayload[];
      wasReset: boolean;
    }
  | {
      action: 'reset';
      summary: {
        totalTwd: number;
        totalVnd: number;
        totalFeeTwd: number;
        count: number;
        formattedTime: string;
      };
    };

export function toSheetTransaction(tx: Transaction): SheetTransactionPayload {
  return {
    ...tx,
    tag: tx.tag === 'other' ? 'other' : 'self',
    formattedTime: formatTimeForSheet(tx.timestamp),
  };
}

// Sequential FIFO queue for all write operations (Web -> Sheet)
let writeQueueChain: Promise<void> = Promise.resolve();
let pendingWriteCount = 0;

export function getPendingWriteCount(): number {
  return pendingWriteCount;
}

export function waitForSheetQueueIdle(): Promise<void> {
  return writeQueueChain;
}

async function postToSheetWithRetry(
  payload: SheetSyncPayload,
  maxRetries = 1
): Promise<boolean> {
  if (!isGoogleSheetsConfigured()) return false;

  let attempt = 0;
  while (attempt <= maxRetries) {
    try {
      const response = await fetch(GOOGLE_SHEETS_WEBHOOK_URL.trim(), {
        method: 'POST',
        // text/plain avoids CORS OPTIONS preflight against Google Apps Script
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body: JSON.stringify(payload),
        redirect: 'follow',
        cache: 'no-store',
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const text = await response.text();
      if (text) {
        try {
          const json = JSON.parse(text);
          if (json && json.ok === false) {
            throw new Error(json.error || 'Apps Script returned error');
          }
        } catch (parseErr) {
          // Only rethrow if it was an explicit Apps Script error
          if (
            parseErr instanceof Error &&
            parseErr.message !== 'Unexpected end of JSON input' &&
            !parseErr.message.includes('JSON')
          ) {
            throw parseErr;
          }
        }
      }
      return true;
    } catch (error) {
      attempt += 1;
      if (attempt > maxRetries) {
        console.error('[GoogleSheetsSync] Write failed:', payload.action, error);
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
    }
  }
  return false;
}

export function enqueueSheetAction(payload: SheetSyncPayload): Promise<void> {
  if (!isGoogleSheetsConfigured()) {
    return Promise.resolve();
  }

  pendingWriteCount += 1;

  const task = writeQueueChain.then(async () => {
    try {
      await postToSheetWithRetry(payload, 1);
    } finally {
      pendingWriteCount = Math.max(0, pendingWriteCount - 1);
    }
  });

  // Ensure queue never stays in rejected state
  writeQueueChain = task.catch(() => {});
  return writeQueueChain;
}

export interface SheetGetResponse {
  ok: boolean;
  transactions: Transaction[];
  syncedAt?: string;
  error?: string;
}

export async function fetchTransactionsFromSheet(): Promise<Transaction[]> {
  if (!isGoogleSheetsConfigured()) {
    throw new Error('NOT_CONFIGURED');
  }

  const baseUrl = GOOGLE_SHEETS_WEBHOOK_URL.trim();
  const separator = baseUrl.includes('?') ? '&' : '?';
  const requestUrl = `${baseUrl}${separator}t=${Date.now()}`;

  const response = await fetch(requestUrl, {
    method: 'GET',
    redirect: 'follow',
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = (await response.json()) as SheetGetResponse;
  if (!data || data.ok === false || !Array.isArray(data.transactions)) {
    throw new Error(data?.error || 'Invalid response from Google Sheet');
  }

  return data.transactions.map((item) => ({
    id: String(item.id),
    senderName: String(item.senderName ?? ''),
    twdAmount: Number(item.twdAmount) || 0,
    vndAmount: Number(item.vndAmount) || 0,
    feeTwd: Number(item.feeTwd) || 0,
    exchangeRate: Number(item.exchangeRate) || 0,
    timestamp: String(item.timestamp || new Date().toISOString()),
    tag: item.tag === 'other' ? 'other' : 'self',
  }));
}
