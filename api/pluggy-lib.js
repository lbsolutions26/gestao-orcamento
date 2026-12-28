const API = 'https://api.pluggy.ai';

function credentialSets() {
    const sets = [];
    const add = (idName, secretName) => {
        const clientId = process.env[idName];
        const clientSecret = process.env[secretName];
        if (clientId && clientSecret) sets.push({ clientId, clientSecret });
    };
    add('PLUGGY_CLIENT_ID', 'PLUGGY_CLIENT_SECRET');
    add('PLUGGY_CLIENT_ID_2', 'PLUGGY_CLIENT_SECRET_2');
    return sets;
}

function extraItemIds() {
    return [...new Set(String(process.env.PLUGGY_EXTRA_ITEM_IDS || '')
        .split(/[\s,;]+/)
        .map(id => id.trim())
        .filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))];
}

function isExtraItem(itemId) {
    const wanted = String(itemId || '').toLowerCase();
    return extraItemIds().some(id => id.toLowerCase() === wanted);
}

function rowList(data) {
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.results)) return data.results;
    return null;
}

const keyCache = new Map();
const itemKey = new Map();

async function apiKeyFor(creds) {
    const cached = keyCache.get(creds.clientId);
    if (cached && cached.until > Date.now()) return cached.key;
    const authRes = await fetch(API + '/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: creds.clientId, clientSecret: creds.clientSecret })
    });
    const auth = await authRes.json().catch(() => ({}));
    if (!authRes.ok || !auth.apiKey) {
        const err = new Error(auth.message || 'A Pluggy recusou as credenciais.');
        err.status = authRes.status || 401;
        throw err;
    }
    keyCache.set(creds.clientId, { key: auth.apiKey, until: Date.now() + 10 * 60 * 1000 });
    return auth.apiKey;
}

async function callWithKey(apiKey, path, options) {
    const res = await fetch(API + path, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            'X-API-KEY': apiKey,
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

async function pluggy(path, options = {}) {
    const sets = credentialSets();
    if (!sets.length) {
        const err = new Error('Pluggy ainda não está configurada no servidor.');
        err.status = 500;
        throw err;
    }
    return callWithKey(await apiKeyFor(sets[0]), path, options);
}

async function pluggyForItem(itemId, path, options = {}) {
    const sets = credentialSets();
    if (!sets.length) {
        const err = new Error('Pluggy ainda não está configurada no servidor.');
        err.status = 500;
        throw err;
    }
    if (isExtraItem(itemId) && sets.length < 2) {
        const err = new Error('A segunda conta ainda não está configurada no servidor.');
        err.status = 500;
        throw err;
    }
    const preferred = itemKey.get(itemId);
    const base = isExtraItem(itemId) && sets.length > 1
        ? [sets[1], ...sets.filter(set => set !== sets[1])]
        : sets;
    const ordered = preferred
        ? [preferred, ...base.filter(set => set.clientId !== preferred.clientId)]
        : base;
    let lastError = null;
    let lastEmpty = null;
    for (let index = 0; index < ordered.length; index++) {
        const creds = ordered[index];
        try {
            const data = await callWithKey(await apiKeyFor(creds), path, options);
            const rows = rowList(data);
            if (rows && rows.length === 0 && index < ordered.length - 1) {
                lastEmpty = data;
                continue;
            }
            itemKey.set(itemId, creds);
            return data;
        } catch (e) {
            lastError = e;
            if (e.status === 409) {
                itemKey.set(itemId, creds);
                throw e;
            }
        }
    }
    if (lastEmpty) return lastEmpty;
    throw lastError || new Error('Não foi possível ler essa conexão.');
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

module.exports = { pluggy, pluggyForItem, extraItemIds, requireUser };
