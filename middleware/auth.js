import crypto from 'node:crypto';

// ==========================================
// CONFIGURATION
// ==========================================

const COOKIE_NAME =
    process.env.AUTH_COOKIE_NAME || 'animora_session';

const TEST_USER_ID = 'animora_internal_tester_v1';

const RATE_LIMIT = 3;
const RATE_WINDOW_MS = 1000;
const MAX_RATE_ENTRIES = 10000;

const rateCache = new Map();

function getSecret() {
    const secret = process.env.AUTH_SESSION_SECRET;

    if (!secret || secret.length < 32) {
        throw new Error('AUTH_SESSION_SECRET is missing or invalid');
    }

    return secret;
}

function getCookieOptions() {
    return {
        httpOnly: true,
        secure:
            process.env.NODE_ENV === 'production' ||
            process.env.VERCEL === '1',
        sameSite: 'lax',
        path: '/'
    };
}

function getSessionDuration() {
    const days = Number(process.env.AUTH_SESSION_DAYS || 1);

    if (!Number.isInteger(days) || days < 1 || days > 30) {
        throw new Error('Invalid AUTH_SESSION_DAYS');
    }

    return days * 24 * 60 * 60 * 1000;
}

export function isTestEnabled() {
    const production =
        process.env.NODE_ENV === 'production' ||
        Boolean(process.env.VERCEL);

    const testMode =
        process.env.ANIMORA_TEST_MODE === 'true';

    const passwordValid =
        /^[a-f0-9]{64}$/.test(
            process.env.ANIMORA_TEST_PASSWORD || ''
        );

    const productionTestMode =
        process.env.ANIMORA_PRODUCTION_TEST_MODE === 'true';

    const enabled =
        testMode &&
        passwordValid &&
        (!production || productionTestMode);

    console.log('[TESTER_DIAGNOSTIC]', {
        production,
        testMode,
        passwordValid,
        productionTestMode,
        enabled
    });

    return enabled;
}

// ==========================================
// SIGNED TOKEN
// ==========================================

function sign(value) {
    return crypto
        .createHmac('sha256', getSecret())
        .update('animora-auth-v1.' + value)
        .digest('base64url');
}

function createToken(payload) {
    const encoded = Buffer
        .from(JSON.stringify(payload), 'utf8')
        .toString('base64url');

    return `${encoded}.${sign(encoded)}`;
}

function verifyToken(token) {
    if (
        typeof token !== 'string' ||
        token.length > 4096
    ) {
        return null;
    }

    const parts = token.split('.');

    if (parts.length !== 2) {
        return null;
    }

    const [encoded, signature] = parts;

    if (
        !/^[A-Za-z0-9_-]+$/.test(encoded) ||
        !/^[A-Za-z0-9_-]{43}$/.test(signature)
    ) {
        return null;
    }

    const expected = Buffer.from(sign(encoded));
    const received = Buffer.from(signature);

    if (
        expected.length !== received.length ||
        !crypto.timingSafeEqual(expected, received)
    ) {
        return null;
    }

    try {
        const payload = JSON.parse(
            Buffer.from(encoded, 'base64url').toString('utf8')
        );

        if (
            payload.version !== 1 ||
            payload.postId !== 5 ||
            typeof payload.sessionId !== 'string' ||
            !Number.isSafeInteger(payload.exp) ||
            payload.exp <= Date.now() ||
            typeof payload.displayName !== 'string'
        ) {
            return null;
        }

        if (payload.provider === 'test') {
            if (
                !isTestEnabled() ||
                payload.userId !== TEST_USER_ID ||
                payload.visitorId !== null
            ) {
                return null;
            }
        } else if (payload.provider === 'nesamate') {
            if (
                !Number.isSafeInteger(payload.visitorId) ||
                payload.visitorId <= 0 ||
                payload.userId !== String(payload.visitorId)
            ) {
                return null;
            }
        } else {
            return null;
        }

        return payload;

    } catch {
        return null;
    }
}

// ==========================================
// READ COOKIE
// ==========================================

function getSessionToken(req) {
    const cookies = req.headers.cookie || '';

    for (const cookie of cookies.split(';')) {
        const separator = cookie.indexOf('=');

        if (separator === -1) continue;

        const name = cookie
            .slice(0, separator)
            .trim();

        const value = cookie
            .slice(separator + 1)
            .trim();

        if (name === COOKIE_NAME) {
            try {
                return decodeURIComponent(value);
            } catch {
                return null;
            }
        }
    }

    return null;
}

// ==========================================
// CREATE SESSION
// ==========================================

export async function createSession(identity, res) {
    const isTest = identity?.provider === 'test';

    if (isTest && !isTestEnabled()) {
        throw new Error('Testing session is disabled');
    }

    const visitorId = isTest
        ? null
        : identity?.visitor_id;

    if (
        !isTest &&
        (
            !Number.isSafeInteger(visitorId) ||
            visitorId <= 0
        )
    ) {
        throw new Error('Invalid visitor identity');
    }

    const displayName = isTest
        ? 'ANIMORA Tester'
        : String(identity.display_name || '').trim();

    if (!displayName || displayName.length > 200) {
        throw new Error('Invalid display name');
    }

    const now = Date.now();
    const expiresAt = now + (isTest ? Math.min(getSessionDuration(), 60 * 60 * 1000) : getSessionDuration());

    const payload = {
        version: 1,
        postId: 5,

        sessionId: crypto.randomUUID(),

        userId: isTest
            ? TEST_USER_ID
            : String(visitorId),

        visitorId,
        displayName,

        provider: isTest
            ? 'test'
            : 'nesamate',

        iat: now,
        exp: expiresAt
    };

    const token = createToken(payload);

    res.cookie(COOKIE_NAME, token, {
        ...getCookieOptions(),
        expires: new Date(expiresAt)
    });

    return {
        id: payload.sessionId,
        user_id: payload.userId,
        visitor_id: payload.visitorId,
        display_name: payload.displayName,
        expires_at: new Date(expiresAt).toISOString()
    };
}

// ==========================================
// CLEAR SESSION
// ==========================================

export function clearSessionCookie(res) {
    res.clearCookie(
        COOKIE_NAME,
        getCookieOptions()
    );
}

// ==========================================
// VALIDATE SESSION
// ==========================================

export async function requireAuth(req, res, next) {
    try {
        const token = getSessionToken(req);

        if (!token) {
            return res.status(401).json({
                error: 'Authentication required'
            });
        }

        const session = verifyToken(token);

        if (!session) {
            clearSessionCookie(res);

            return res.status(401).json({
                error: 'Invalid or expired session'
            });
        }

        req.auth = {
            sessionId: session.sessionId,
            userId: session.userId,

            visitorId: session.visitorId,
            displayName: session.displayName,

            expiresAt: new Date(
                session.exp
            ).toISOString(),

            profile: {
                id: session.userId,
                name: session.displayName,
                display_name: session.displayName,
                role: 'user',
                auth_provider: session.provider,
                nesamate_visitor_id: session.visitorId
            }
        };

        return next();

    } catch (error) {
        console.error(
            '[AUTH]',
            error.message
        );

        return res.status(503).json({
            error: 'Authentication service unavailable'
        });
    }
}

// ==========================================
// LOGOUT
// ==========================================

export async function revokeSession(req, res) {
    clearSessionCookie(res);
}

// ==========================================
// IN-MEMORY RATE LIMIT
// ==========================================

let lastCleanup = 0;

function cleanupRateCache(now) {
    if (now - lastCleanup < 1000) {
        return;
    }

    lastCleanup = now;

    for (const [key, timestamps] of rateCache) {
        const active = timestamps.filter(
            time => now - time < RATE_WINDOW_MS
        );

        if (active.length === 0) {
            rateCache.delete(key);
        } else {
            rateCache.set(key, active);
        }
    }
}

export function consumeRateLimit(key) {
    const now = Date.now();

    cleanupRateCache(now);

    const timestamps = (
        rateCache.get(key) || []
    ).filter(
        time => now - time < RATE_WINDOW_MS
    );

    if (timestamps.length >= RATE_LIMIT) {
        return false;
    }

    if (
        !rateCache.has(key) &&
        rateCache.size >= MAX_RATE_ENTRIES
    ) {
        return false;
    }

    timestamps.push(now);

    rateCache.set(key, timestamps);

    return true;
}

export function limitAI(req, res, next) {
    if (!req.auth?.userId) {
        return res.status(401).json({
            error: 'Authentication required'
        });
    }

    const key = `ai:${req.auth.userId}`;

    if (!consumeRateLimit(key)) {
        res.setHeader('Retry-After', '1');

        return res.status(429).json({
            error: 'Too many AI requests',
            code: 'RATE_LIMITED'
        });
    }

    return next();
}

// ==========================================
// SCANNER AUTHORIZATION
// ==========================================

export async function validateScannerRequest(
    req,
    res,
    next,
    allowTest = false
) {
    return requireAuth(req, res, () => {
        const profile = req.auth.profile;

        if (
            profile.auth_provider === 'test' &&
            !allowTest
        ) {
            return res.status(401).json({
                error: 'Sesi testing dinonaktifkan'
            });
        }

        if (
            profile.auth_provider !== 'nesamate' &&
            profile.auth_provider !== 'test'
        ) {
            return res.status(401).json({
                error: 'Silakan masuk melalui NesaMate'
            });
        }

        return limitAI(req, res, () => {
            if (req.scanTiming) {
                req.scanTiming.gate =
                    performance.now() -
                    req.scanTiming.start;
            }

            return next();
        });
    });
}