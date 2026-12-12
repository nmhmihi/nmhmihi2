import { NextRequest, NextResponse } from 'next/server';
import {
  GOOGLE_SHEETS_WEBHOOK_URL,
  isGoogleSheetsConfigured,
} from '@/lib/google-sheets-sync';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!isGoogleSheetsConfigured()) {
    return NextResponse.json(
      { ok: false, error: 'Google Sheets webhook URL is not configured' },
      { status: 500 }
    );
  }

  try {
    const baseUrl = GOOGLE_SHEETS_WEBHOOK_URL.trim();
    const separator = baseUrl.includes('?') ? '&' : '?';
    const targetUrl = `${baseUrl}${separator}t=${Date.now()}`;

    const upstream = await fetch(targetUrl, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
    });

    const text = await upstream.text();
    if (!upstream.ok) {
      return NextResponse.json(
        { ok: false, error: `Google Sheet HTTP ${upstream.status}` },
        { status: 502 }
      );
    }

    try {
      const data = JSON.parse(text);
      return NextResponse.json(data, {
        status: 200,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Invalid JSON response from Google Sheet' },
        { status: 502 }
      );
    }
  } catch (error) {
    console.error('[API /api/sheets GET] Failed:', error);
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to read Google Sheet',
      },
      { status: 502 }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!isGoogleSheetsConfigured()) {
    return NextResponse.json(
      { ok: false, error: 'Google Sheets webhook URL is not configured' },
      { status: 500 }
    );
  }

  try {
    const rawBody = await request.text();
    if (!rawBody) {
      return NextResponse.json(
        { ok: false, error: 'Empty request body' },
        { status: 400 }
      );
    }

    // Validate JSON payload before forwarding
    JSON.parse(rawBody);

    const upstream = await fetch(GOOGLE_SHEETS_WEBHOOK_URL.trim(), {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: rawBody,
      redirect: 'follow',
      cache: 'no-store',
    });

    const text = await upstream.text();
    if (!upstream.ok) {
      return NextResponse.json(
        { ok: false, error: `Google Sheet HTTP ${upstream.status}` },
        { status: 502 }
      );
    }

    if (!text) {
      return NextResponse.json({ ok: true });
    }

    try {
      const data = JSON.parse(text);
      return NextResponse.json(data, {
        status: data?.ok === false ? 502 : 200,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Unexpected non-JSON response from Google Sheet' },
        { status: 502 }
      );
    }
  } catch (error) {
    console.error('[API /api/sheets POST] Failed:', error);
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to write to Google Sheet',
      },
      { status: 502 }
    );
  }
}
