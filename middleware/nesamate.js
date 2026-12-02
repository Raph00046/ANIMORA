import { supabase } from '../supabase.js';
import { createSession } from './auth.js';

export const NESAMATE_RETURN_URL = 'https://nesamate.vercel.app/?screen=challenge';
const DEFAULT_API_BASE = 'https://nesamate.vercel.app/api';
const LOGIN_MESSAGE = 'Silakan masuk melalui aplikasi NesaMate';
const inFlightEvents = new Map();

/**
 * Resolve and validate NesaMate backend configuration from environment variables.
 * Supports NESAMATE_API_BASE (preferred) and legacy NESAMATE_BASE_URL.
 */
export function getNesaMateConfig() {
  const rawApiBase = (process.env.NESAMATE_API_BASE || '').trim().replace(/\/+$/, '');
  const rawBaseUrl = (process.env.NESAMATE_BASE_URL || '').trim().replace(/\/+$/, '');
  const apiBase = rawApiBase || (rawBaseUrl ? `${rawBaseUrl}/api` : '');
  const posKey = (process.env.NESAMATE_POS_KEY || '').trim();
  const postId = Number(process.env.NESAMATE_POST_ID || '5');
  const sendCompletedOnTimeout = process.env.NESAMATE_SEND_COMPLETED_ON_TIMEOUT === 'true';

  const configured = Boolean(
    posKey &&
    apiBase === DEFAULT_API_BASE &&
    postId === 5
  );

  return {
    apiBase,
    posKey,
    postId,
    sendCompletedOnTimeout,
    configured
  };
}

export async function nesamateLogin(req, res) {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  const token = req.body?.token;
  if (typeof token !== 'string' || !/^[A-Za-z0-9._~-]{1,8192}$/.test(token)) {
    return res.status(400).json({ error: LOGIN_MESSAGE });
  }

  const config = getNesaMateConfig();
  if (!config.configured) {
    return res.status(503).json({ error: 'Integrasi NesaMate belum dikonfigurasi.' });
  }

  try {
    const response = await fetch(`${config.apiBase}/pos/verify`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: {
        'Content-Type': 'application/json',
        'x-pos-key': config.posKey
      },
      body: JSON.stringify({ token })
    });

    if ([400, 401, 403, 410, 422].includes(response.status)) {
      return res.status(401).json({
        error: 'Token tidak valid atau kedaluwarsa. Buka kembali Pos 5 melalui NesaMate.'
      });
    }
    if (!response.ok) throw new Error('upstream unavailable');

    const identity = await response.json();
    if (
      identity.valid !== true ||
      identity.post_id !== 5 ||
      !Number.isSafeInteger(identity.visitor_id) ||
      identity.visitor_id <= 0 ||
      typeof identity.display_name !== 'string' ||
      !identity.display_name.trim() ||
      identity.display_name.length > 200
    ) {
      return res.status(401).json({ error: 'Identitas NesaMate tidak valid.' });
    }

    const visitor = identity.visitor_id;
    const name = identity.display_name.trim();
    const find = () =>
      supabase
        .from('users')
        .select('id,role,auth_provider')
        .eq('nesamate_visitor_id', visitor)
        .maybeSingle();

    let { data: user, error } = await find();
    if (error) throw error;

    if (!user) {
      // Email intentionally omitted: never merge legacy accounts by email.
      const result = await supabase
        .from('users')
        .insert({
          id: `nesamate_${visitor}`,
          nesamate_visitor_id: visitor,
          name,
          email: null,
          age: null,
          auth_provider: 'nesamate',
          role: 'user'
        })
        .select('id,role,auth_provider')
        .single();

      if (result.error?.code === '23505') {
        const retry = await find();
        if (retry.error) throw retry.error;
        user = retry.data;
      } else {
        if (result.error) throw result.error;
        user = result.data;
      }
    }

    if (!user || user.auth_provider !== 'nesamate' || user.role !== 'user') {
      return res.status(409).json({
        error: 'Profil NesaMate memerlukan pemeriksaan administrator.'
      });
    }

    const update = await supabase
      .from('users')
      .update({ name, last_active: new Date().toISOString() })
      .eq('id', user.id);
    if (update.error) throw update.error;

    await createSession(user.id, res);
    return res.json({ success: true });
  } catch {
    console.error('[NESAMATE] Verification or session creation failed');
    return res.status(503).json({
      error: 'NesaMate atau database sedang tidak tersedia. Silakan coba kembali.'
    });
  }
}

export async function getNesaMateSyncStatus(userId) {
  const empty = {
    started: { status: 'not_sent', eventId: null, sentAt: null, lastError: null },
    completed: { status: 'not_sent', eventId: null, sentAt: null, lastError: null }
  };

  try {
    const { data, error } = await supabase
      .from('nesamate_events')
      .select('event_type, event_id, status, sent_at, last_error, attempts')
      .eq('user_id', userId);

    if (error || !Array.isArray(data)) return empty;

    for (const row of data) {
      if (row.event_type === 'started' || row.event_type === 'completed') {
        empty[row.event_type] = {
          status: row.status,
          eventId: row.event_id,
          sentAt: row.sent_at,
          lastError: row.last_error,
          attempts: row.attempts ?? 0
        };
      }
    }
  } catch (err) {
    console.warn('[NESAMATE] Sync status lookup warning:', err.message);
  }
  return empty;
}

async function sendEventIdempotent({
  userId,
  visitorId,
  eventType,
  eventId,
  score,
  durationS,
  payload
}) {
  if (!Number.isSafeInteger(Number(visitorId)) || Number(visitorId) <= 0) {
    return { synced: true, skipped: true, status: 'skipped', eventId: null };
  }

  const numericVisitorId = Number(visitorId);
  const lockKey = `${userId}:${eventType}`;
  if (inFlightEvents.has(lockKey)) {
    return await inFlightEvents.get(lockKey);
  }

  const task = (async () => {
    const nowIso = new Date().toISOString();
    const requestPayload = {
      visitor_id: numericVisitorId,
      event_id: eventId,
      event_type: eventType,
      ...(score !== undefined ? { score } : {}),
      ...(durationS !== undefined ? { duration_s: durationS } : {}),
      ...(payload ? { payload } : {})
    };

    const findExisting = () =>
      supabase
        .from('nesamate_events')
        .select('*')
        .eq('user_id', userId)
        .eq('event_type', eventType)
        .maybeSingle();

    let { data: row, error: fetchErr } = await findExisting();
    if (fetchErr) throw fetchErr;

    if (!row) {
      const insertRes = await supabase
        .from('nesamate_events')
        .insert({
          user_id: userId,
          visitor_id: numericVisitorId,
          event_type: eventType,
          event_id: eventId,
          payload: requestPayload,
          status: 'pending',
          attempts: 0
        })
        .select('*')
        .single();

      if (insertRes.error?.code === '23505') {
        const retry = await findExisting();
        if (retry.error) throw retry.error;
        row = retry.data;
      } else {
        if (insertRes.error) throw insertRes.error;
        row = insertRes.data;
      }
    }

    if (row.status === 'sent') {
      return {
        synced: true,
        status: 'sent',
        eventId: row.event_id,
        sentAt: row.sent_at
      };
    }

    const config = getNesaMateConfig();
    if (!config.configured) {
      await supabase
        .from('nesamate_events')
        .update({
          status: 'failed',
          attempts: (row.attempts ?? 0) + 1,
          last_error: 'Integrasi NesaMate belum dikonfigurasi.',
          updated_at: nowIso
        })
        .eq('id', row.id);

      return {
        synced: false,
        status: 'failed',
        eventId: row.event_id,
        error: 'Integrasi NesaMate belum dikonfigurasi.'
      };
    }

    // Always send the originally persisted body/event_id for idempotent retries
    const outboundBody = row.payload && row.payload.event_id ? row.payload : requestPayload;

    try {
      const response = await fetch(`${config.apiBase}/pos/event`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          'Content-Type': 'application/json',
          'x-pos-key': config.posKey
        },
        body: JSON.stringify(outboundBody)
      });

      if (response.ok) {
        const sentAt = new Date().toISOString();
        await supabase
          .from('nesamate_events')
          .update({
            status: 'sent',
            http_status: response.status,
            attempts: (row.attempts ?? 0) + 1,
            last_error: null,
            sent_at: sentAt,
            updated_at: sentAt
          })
          .eq('id', row.id);

        return {
          synced: true,
          status: 'sent',
          eventId: row.event_id,
          httpStatus: response.status,
          sentAt
        };
      }

      const errText = (await response.text().catch(() => '')).slice(0, 300);
      await supabase
        .from('nesamate_events')
        .update({
          status: 'failed',
          http_status: response.status,
          attempts: (row.attempts ?? 0) + 1,
          last_error: `HTTP ${response.status}${errText ? `: ${errText}` : ''}`,
          updated_at: new Date().toISOString()
        })
        .eq('id', row.id);

      return {
        synced: false,
        status: 'failed',
        eventId: row.event_id,
        httpStatus: response.status,
        error: `Gagal sinkronisasi ke NesaMate (HTTP ${response.status}).`
      };
    } catch (err) {
      const msg = err?.name === 'TimeoutError' ? 'Timeout koneksi ke NesaMate.' : 'Koneksi ke NesaMate gagal.';
      await supabase
        .from('nesamate_events')
        .update({
          status: 'failed',
          attempts: (row.attempts ?? 0) + 1,
          last_error: msg,
          updated_at: new Date().toISOString()
        })
        .eq('id', row.id);

      return {
        synced: false,
        status: 'failed',
        eventId: row.event_id,
        error: msg
      };
    }
  })();

  inFlightEvents.set(lockKey, task);
  try {
    return await task;
  } finally {
    inFlightEvents.delete(lockKey);
  }
}

export async function ensureNesaMateStartedSynced({ userId, visitorId, exploration, firstAnimal = null }) {
  if (!visitorId) return { synced: true, skipped: true, status: 'skipped' };
  const startedEpoch = exploration?.startedAt
    ? Math.floor(new Date(exploration.startedAt).getTime() / 1000)
    : Math.floor(Date.now() / 1000);
  const eventId = `animora-${visitorId}-started-${startedEpoch}`;

  return await sendEventIdempotent({
    userId,
    visitorId,
    eventType: 'started',
    eventId,
    payload: {
      source: 'animora',
      post_id: 5,
      ...(firstAnimal ? { first_animal: firstAnimal } : {})
    }
  });
}

export async function ensureNesaMateCompletedSynced({ userId, visitorId, exploration }) {
  if (!visitorId) return { synced: true, skipped: true, status: 'skipped' };

  // A completed database session may represent a timeout.
  const status = exploration?.status;
  const timedOut = status === 'expired' || exploration?.completionReason === 'timeout';
  const ended = status === 'completed' || status === 'expired';
  if (!ended || (timedOut && !getNesaMateConfig().sendCompletedOnTimeout)) {
    return { synced: false, skipped: true, status: 'skipped' };
  }

  // Ensure started event was delivered first if possible
  if (exploration?.startedAt) {
    await ensureNesaMateStartedSynced({ userId, visitorId, exploration }).catch(() => {});
  }

  const internalScore = Math.min(160, Math.max(0, Number(exploration?.totalPoints) || 0));
  const normalizedScore = Math.round((internalScore / 160) * 100);
  const durationS = Math.max(1, Number(exploration?.durationSeconds) || 1);
  const endedEpoch = exploration?.endedAt
    ? Math.floor(new Date(exploration.endedAt).getTime() / 1000)
    : Math.floor(Date.now() / 1000);
  const eventId = `animora-${visitorId}-completed-${endedEpoch}`;
  const completedAnimals = Array.isArray(exploration?.completedAnimals) ? exploration.completedAnimals : [];

  return await sendEventIdempotent({
    userId,
    visitorId,
    eventType: 'completed',
    eventId,
    score: normalizedScore,
    durationS,
    payload: {
      source: 'animora',
      post_id: 5,
      internal_score: internalScore,
      max_score: 160,
      hewan_terbuka: exploration?.completedCount ?? completedAnimals.length,
      scanned_animals: completedAnimals
    }
  });
}
