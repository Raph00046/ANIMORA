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
    sameSite: 'strict',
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
