import { createSession } from './auth.js';

// ==========================================
// CONFIGURATION
// ==========================================

export const NESAMATE_RETURN_URL =
    'https://nesamate.vercel.app/?screen=challenge';

const DEFAULT_BASE_URL =
    'https://nesamate.vercel.app';

const LOGIN_MESSAGE =
    'Silakan masuk melalui aplikasi NesaMate';

const REQUEST_TIMEOUT = 5000;

const ANIMAL_KEYS = new Set([
    'ayam',
    'rusa_biasa',
    'bebek',
    'iguana',
    'merak',
    'burung_dara',
    'rusa_tutul',
    'angsa'
]);

export function getNesaMateConfig() {
    const baseUrl = (
        process.env.NESAMATE_BASE_URL ||
        DEFAULT_BASE_URL
    ).trim().replace(/\/+$/, '');

    const posKey = (
        process.env.NESAMATE_POS_KEY || ''
    ).trim();

    const postId = Number(
        process.env.NESAMATE_POST_ID || 5
    );

    return {
        baseUrl,
        apiBase: `${baseUrl}/api`,
        posKey,
        postId,
        sendCompletedOnTimeout: true,

        configured: Boolean(
            posKey &&
            baseUrl === DEFAULT_BASE_URL &&
            postId === 5
        )
    };
}

// ==========================================
// NESAMATE API REQUEST
// ==========================================

async function requestNesaMate(
    path,
    method = 'GET',
    body = undefined
) {
    const config = getNesaMateConfig();

    if (!config.configured) {
        throw new Error(
            'Integrasi NesaMate belum dikonfigurasi'
        );
    }

    const headers = {
        'Accept': 'application/json',
        'x-pos-key': config.posKey
    };

    if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
    }

    return fetch(`${config.apiBase}${path}`, {
        method,
        headers,
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT),

        ...(body !== undefined
            ? { body: JSON.stringify(body) }
            : {})
    });
}

// Authoritative Quest status. Reject malformed responses rather than
// treating missing fields as permission to start a new attempt.
export function parseNesaMateStatus(data) {
    if (typeof data?.has_started !== 'boolean' ||
        typeof data?.has_completed !== 'boolean') {
        throw new Error('Invalid NesaMate Quest status');
    }
    const timestamp = value => typeof value === 'string' &&
        Number.isFinite(Date.parse(value));
    if (data.has_started && !timestamp(data.started_at)) {
        throw new Error('Invalid NesaMate started_at');
    }
    if (data.has_completed && (!data.has_started ||
        !timestamp(data.completed_at) ||
        Date.parse(data.completed_at) < Date.parse(data.started_at) ||
        !Number.isInteger(data.completed_score) || data.completed_score < 0 ||
        data.completed_score > 100 || !Number.isInteger(data.completed_duration_s) ||
        data.completed_duration_s < 0 || data.completed_duration_s > 300)) {
        throw new Error('Invalid NesaMate completed result');
    }
    const ids = [data.session_id, data.started_session_id, data.started_payload?.session_id].filter(v => v != null);
    if (data.has_started && (!ids.length || ids.some(v => !validSessionId(v) || v !== ids[0]))) {
        throw new Error('Invalid NesaMate session identity');
    }
    return {
        session_id: data.has_started ? ids[0] : null,
        has_started: data.has_started,
        has_completed: data.has_completed,
        started_at: data.has_started ? data.started_at : null,
        completed_at: data.has_completed ? data.completed_at : null,
        completed_score: data.has_completed ? data.completed_score : null,
        completed_duration_s: data.has_completed ? data.completed_duration_s : null
    };
}

export async function getNesaMateStatus(visitorId) {
    if (!validVisitorId(visitorId)) throw new Error('Invalid visitor ID');
    const response = await requestNesaMate(
        `/pos/status?visitor_id=${encodeURIComponent(visitorId)}`
    );
    if (!response.ok) throw new Error(`Status HTTP ${response.status}`);
    const data = await response.json();
    if (data.success === false ||
        (data.visitor_id !== undefined && data.visitor_id !== visitorId) ||
        (data.post_id !== undefined && data.post_id !== 5)) {
        throw new Error('Invalid NesaMate status identity');
    }
    return parseNesaMateStatus(data);
}

// ==========================================
// VERIFY VISITOR TOKEN
// ==========================================

export async function nesamateLogin(req, res) {
    res.set({
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer'
    });

    const token = req.body?.token;

    if (
        typeof token !== 'string' ||
        !/^[A-Za-z0-9._~-]{1,8192}$/.test(token)
    ) {
        return res.status(400).json({
            error: LOGIN_MESSAGE
        });
    }

    if (!getNesaMateConfig().configured) {
        return res.status(503).json({
            error: 'Integrasi NesaMate belum dikonfigurasi.'
        });
    }

    try {
        const response = await requestNesaMate(
            '/pos/verify',
            'POST',
            { token }
        );

        if (
            [400, 401, 403, 410, 422]
                .includes(response.status)
        ) {
            return res.status(401).json({
                error:
                    'Token tidak valid atau kedaluwarsa. ' +
                    'Buka kembali Pos 5 melalui NesaMate.'
            });
        }

        if (!response.ok) {
            throw new Error(
                `Verification HTTP ${response.status}`
            );
        }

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
            return res.status(401).json({
                error: 'Identitas NesaMate tidak valid.'
            });
        }

        const questStatus = parseNesaMateStatus(identity);

        await createSession({
            provider: 'nesamate',
            visitor_id: identity.visitor_id,
            display_name: identity.display_name.trim()
        }, res);

        return res.json({
            success: true,
            questStatus,

            visitor: {
                visitor_id: identity.visitor_id,
                display_name: identity.display_name.trim()
            }
        });

    } catch (error) {
        console.error(
            '[NESAMATE] Verification failed:',
            error.name
        );

        return res.status(503).json({
            error:
                'NesaMate sedang tidak tersedia. ' +
                'Silakan coba kembali.'
        });
    }
}

// ==========================================
// EVENT HELPERS
// ==========================================

function validVisitorId(visitorId) {
    return (
        Number.isSafeInteger(visitorId) &&
        visitorId > 0
    );
}

function validSessionId(sessionId) {
    return (
        typeof sessionId === 'string' &&
        /^[A-Za-z0-9_-]{16,100}$/.test(sessionId)
    );
}

function skippedResult() {
    return {
        synced: false,
        skipped: true,
        status: 'skipped',
        eventId: null
    };
}

// ==========================================
// SEND EVENT DIRECTLY
// ==========================================

async function sendEvent(body) {
    const eventId = body.event_id;

    try {
        const response = await requestNesaMate(
            '/pos/event',
            'POST',
            body
        );

        const data = await response.json().catch(() => null);
        if (data?.already_completed === true) {
            return { synced: false, status: 'already_completed', eventId,
                httpStatus: response.status, retryable: false };
        }
        if (!response.ok || data?.success !== true) {
            return {
                synced: false,
                status: 'failed',
                eventId,
                httpStatus: response.status,
                retryable:
                    response.status === 429 ||
                    response.status >= 500,

                error:
                    `Sinkronisasi gagal (HTTP ${response.status}).`
            };
        }

        return {
            synced: true,
            status: 'sent',
            eventId,
            httpStatus: response.status,
            sentAt: new Date().toISOString()
        };

    } catch (error) {
        console.warn(
            '[NESAMATE] Event delivery failed:',
            error.name
        );

        return {
            synced: false,
            status: 'failed',
            eventId,
            retryable: true,

            error:
                error.name === 'TimeoutError'
                    ? 'Timeout koneksi ke NesaMate.'
                    : 'Koneksi ke NesaMate gagal.'
        };
    }
}

// ==========================================
// QUEST STARTED
// ==========================================

export async function ensureNesaMateStartedSynced({
    visitorId,
    exploration
}) {
    if (
        !validVisitorId(visitorId) ||
        exploration?.gameMode !== 'quest' ||
        !exploration?.startedAt
    ) {
        return skippedResult();
    }

    const sessionId = exploration.sessionId;

    if (!validSessionId(sessionId)) {
        return {
            synced: false,
            status: 'failed',
            error: 'Quest session ID tidak valid.'
        };
    }

    return sendEvent({
        visitor_id: visitorId,
        event_id: `animora-start-${sessionId}`,
        event_type: 'started',

        payload: {
            mode: 'quest',
            session_id: sessionId
        }
    });
}

// ==========================================
// QUEST COMPLETED
// ==========================================

export async function ensureNesaMateCompletedSynced({
    visitorId,
    exploration
}) {
    if (
        !validVisitorId(visitorId) ||
        exploration?.gameMode !== 'quest' ||
        !exploration?.startedAt
    ) {
        return skippedResult();
    }

    if (
        !['completed', 'expired']
            .includes(exploration.status)
    ) {
        return skippedResult();
    }

    const sessionId = exploration.sessionId;

    if (!validSessionId(sessionId)) {
        return {
            synced: false,
            status: 'failed',
            error: 'Quest session ID tidak valid.'
        };
    }

    const points = exploration.totalPoints;

    if (
        !Number.isInteger(points) ||
        points < 0 ||
        points > 60 ||
        points % 10 !== 0
    ) {
        return {
            synced: false,
            status: 'failed',
            error: 'Poin Quest tidak valid.'
        };
    }

    const startedAt = Date.parse(
        exploration.startedAt
    );

    const endedAt = Date.parse(
        exploration.endedAt
    );

    if (
        !Number.isFinite(startedAt) ||
        !Number.isFinite(endedAt) ||
        endedAt < startedAt
    ) {
        return {
            synced: false,
            status: 'failed',
            error: 'Durasi Quest tidak valid.'
        };
    }

    const durationS = Math.min(
        300,
        Math.max(
            1,
            Math.ceil((endedAt - startedAt) / 1000)
        )
    );

    const completedAnimals =
        exploration.completedAnimals;

    if (
        !Array.isArray(completedAnimals) ||
        completedAnimals.length > 3 ||
        new Set(completedAnimals).size !==
            completedAnimals.length ||
        completedAnimals.some(
            key => !ANIMAL_KEYS.has(key)
        )
    ) {
        return {
            synced: false,
            status: 'failed',
            error: 'Daftar target Quest tidak valid.'
        };
    }

    if (
        exploration.status === 'completed' &&
        completedAnimals.length !== 3
    ) {
        return {
            synced: false,
            status: 'failed',
            error: 'Target Quest belum lengkap.'
        };
    }

    const normalizedScore = Math.round(
        (points / 60) * 100
    );


    // Ensure started is delivered before completed.
    // Repeated requests use the same event ID.

    // Never recreate a started event during completion.
    const official = await getNesaMateStatus(visitorId);
    if (!official.has_started || official.has_completed || official.session_id !== sessionId) {
        return {synced:false,status:official.has_completed ? 'already_completed' : 'failed',retryable:false,error:'Sesi resmi tidak cocok atau telah selesai.'};
    }

    return sendEvent({
        visitor_id: visitorId,
        event_id: `animora-done-${sessionId}`,
        event_type: 'completed',

        score: normalizedScore,
        duration_s: durationS,

        payload: {
            mode: 'quest',
            session_id: sessionId,
            raw_points: points,
            completed_animals: completedAnimals
        }
    });
}

// ==========================================
// SYNC STATUS
// ==========================================

// Compatibility helper.
// Status is no longer retrieved from a database.
// The new frontend will store synchronization
// receipts alongside its local Quest state.

export async function getNesaMateSyncStatus(
    userId,
    receipts = {}
) {
    const empty = () => ({
        status: 'not_sent',
        eventId: null,
        sentAt: null,
        lastError: null
    });

    return {
        started: receipts.started || empty(),
        completed: receipts.completed || empty()
    };
}

// ==========================================
// OPTIONAL LEADERBOARD BOOTSTRAP
// ==========================================

export async function getNesaMateBootstrap() {
    const response = await requestNesaMate(
        '/pos/bootstrap',
        'GET'
    );

    if (!response.ok) {
        throw new Error(
            `Bootstrap HTTP ${response.status}`
        );
    }

    const data = await response.json();

    if (
        typeof data.supabase_url !== 'string' ||
        typeof data.supabase_anon_key !== 'string'
    ) {
        throw new Error(
            'Invalid NesaMate bootstrap response'
        );
    }

    const url = new URL(data.supabase_url);

    if (url.protocol !== 'https:') {
        throw new Error(
            'Invalid NesaMate database URL'
        );
    }

    return {
        supabase_url: url.origin,
        supabase_anon_key: data.supabase_anon_key
    };
}