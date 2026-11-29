import { supabase } from '../supabase.js';

export async function requireAdmin(req, res, next) {
    try {
        if (!req.auth?.userId) {
            return res.status(401).json({
                error: 'Authentication required'
            });
        }

        const { data: user, error } = await supabase
            .from('users')
            .select('role')
            .eq('id', req.auth.userId)
            .maybeSingle();

        if (error) throw error;

        if (!user || user.role !== 'admin') {
            return res.status(403).json({
                error: 'Administrator access required'
            });
        }

        next();

    } catch (error) {
        console.error('[ADMIN] Authorization failed:', error.message);

        return res.status(503).json({
            error: 'Authorization service unavailable'
        });
    }
}