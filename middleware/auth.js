import crypto from 'node:crypto';
import { supabase } from '../supabase.js';

// ==========================================
// AUTHENTICATION CONFIGURATION
// ==========================================

const COOKIE_NAME =
    process.env.AUTH_COOKIE_NAME || 'animora_session';

const SESSION_DAYS =
    Number(process.env.AUTH_SESSION_DAYS || 7);

const IS_PRODUCTION =
    process.env.NODE_ENV === 'production' ||
    process.env.VERCEL === '1';

if (!Number.isInteger(SESSION_DAYS) ||
    SESSION_DAYS < 1 || SESSION_DAYS > 30) {
    throw new Error('Invalid AUTH_SESSION_DAYS');
}

const COOKIE_OPTIONS = {
    httpOnly: true,
    secure: IS_PRODUCTION,
    sameSite: 'lax',
    path: '/'
};

// ==========================================
// TOKEN UTILITIES
// ==========================================

function generateToken() {
    return crypto.randomBytes(32).toString('hex');
}

function hashToken(token) {
    return crypto
        .createHash('sha256')
        .update(token)
        .digest('hex');
}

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
            return /^[a-f0-9]{64}$/.test(value)
                ? value
                : null;
        }
    }

    return null;
}

// ==========================================
// CREATE SESSION
// ==========================================

export async function createSession(userId, res) {
    const token = generateToken();
    const tokenHash = hashToken(token);

    const expiresAt = new Date(
        Date.now() +
        SESSION_DAYS * 24 * 60 * 60 * 1000
    );

    const { data, error } = await supabase
        .from('auth_sessions')
        .insert({
            user_id: userId,
            token_hash: tokenHash,
            expires_at: expiresAt.toISOString()
        })
        .select('id, user_id, expires_at')
        .single();

    if (error) throw error;

    res.cookie(COOKIE_NAME, token, {
        ...COOKIE_OPTIONS,
        expires: expiresAt
    });

    return data;
}

// ==========================================
// CLEAR SESSION COOKIE
// ==========================================

export function clearSessionCookie(res) {
    res.clearCookie(COOKIE_NAME, COOKIE_OPTIONS);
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

        const tokenHash = hashToken(token);

        const { data: session, error } = await supabase
            .from('auth_sessions')
            .select('id, user_id, expires_at, profile:users!inner(role,auth_provider,nesamate_visitor_id)')
            .eq('token_hash', tokenHash)
            .is('revoked_at', null)
            .gt('expires_at', new Date().toISOString())
            .maybeSingle();

        if (error) throw error;

        if (!session) {
            clearSessionCookie(res);

            return res.status(401).json({
                error: 'Invalid or expired session'
            });
        }

        req.auth = {
            sessionId: session.id,
            userId: session.user_id,
            expiresAt: session.expires_at,
            profile: session.profile
        };

        next();

    } catch (error) {
        console.error(
            '[AUTH] Session validation failed:',
            error.message
        );

        return res.status(503).json({
            error: 'Authentication service unavailable'
        });
    }
}

// ==========================================
// REVOKE SESSION
// ==========================================

export async function revokeSession(req, res) {
    const token = getSessionToken(req);

    if (token) {
        const tokenHash = hashToken(token);

        const { error } = await supabase
            .from('auth_sessions')
            .update({
                revoked_at: new Date().toISOString()
            })
            .eq('token_hash', tokenHash)
            .is('revoked_at', null);

        if (error) throw error;
    }

    clearSessionCookie(res);
}

// Scanner-only gate: one database round trip, no cached authorization.
export async function validateScannerRequest(req, res, next, allowTest) {
    try {
        const token = getSessionToken(req);
        if (!token) return res.status(401).json({error:'Authentication required'});
        const {data, error} = await supabase.rpc('validate_scanner_request', {
            p_token_hash: hashToken(token), p_allow_test: allowTest === true
        });
        if (error) throw error;
        switch (data?.result) {
            case 'invalid_session':
                clearSessionCookie(res);
                return res.status(401).json({error:'Invalid or expired session'});
            case 'test_disabled':
                return res.status(401).json({error:'Sesi testing dinonaktifkan'});
            case 'provider_denied':
                return res.status(401).json({error:'Silakan masuk melalui aplikasi NesaMate'});
            case 'ended': {
                const exploration = data.exploration;
                const timeout = exploration.status === 'expired' || exploration.completionReason === 'timeout';
                return res.status(409).json({error:timeout?'Waktu eksplorasi telah habis.':'Seluruh misi eksplorasi telah selesai.',code:timeout?'EXPLORATION_EXPIRED':'EXPLORATION_COMPLETED',exploration});
            }
            case 'rate_limited':
                res.setHeader('Retry-After','1');
                return res.status(429).json({error:'Too many AI requests'});
            case 'allowed':
                if (!data.auth?.userId || !data.auth?.sessionId || !data.auth?.profile || !data.exploration) throw new Error('Invalid scanner authorization response');
                req.auth = data.auth;
                req.explorationState = data.exploration;
                req.scanTiming.gate = performance.now() - req.scanTiming.start;
                return next();
            default: throw new Error('Invalid scanner authorization result');
        }
    } catch (error) {
        console.error('[SCANNER AUTH]', error.message);
        return res.status(503).json({error:'Layanan validasi scanner tidak tersedia.'});
    }
}
