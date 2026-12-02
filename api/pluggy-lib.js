const API = 'https://api.pluggy.ai';

async function pluggy(path, options = {}) {
    const clientId = process.env.PLUGGY_CLIENT_ID;
    const clientSecret = process.env.PLUGGY_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
        const err = new Error('Pluggy ainda não está configurada no servidor.');
        err.status = 500;
        throw err;
    }

    const authRes = await fetch(API + '/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, clientSecret })
    });
    const auth = await authRes.json().catch(() => ({}));
    if (!authRes.ok || !auth.apiKey) {
        const err = new Error(auth.message || 'A Pluggy recusou as credenciais.');
        err.status = authRes.status || 401;
        throw err;
    }

    const res = await fetch(API + path, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            'X-API-KEY': auth.apiKey,
            ...(options.headers || {})
        }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const err = new Error(data.message || data.error || 'Erro na Pluggy');
        err.status = res.status;
        throw err;
    }
    return data;
}

async function requireUser(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return null;
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
        const err = new Error('Servidor sem configuração do login.');
        err.status = 500;
        throw err;
    }
    const { createClient } = require('@supabase/supabase-js');
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data || !data.user) return null;
    return data.user;
}

module.exports = { pluggy, requireUser };
