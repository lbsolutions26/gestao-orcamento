const { pluggy, extraItemIds, pluggySetup, requireUser } = require('./pluggy-lib');
const { createClient } = require('@supabase/supabase-js');

function admin() {
    return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function cleanIds(list) {
    const source = Array.isArray(list) ? list : [];
    return [...new Set(source
        .map(id => String((id && id.id) || id || ''))
        .filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))];
}

async function readStored(userId) {
    const { data, error } = await admin().auth.admin.getUserById(userId);
    if (error || !data || !data.user) return [];
    const meta = data.user.app_metadata || {};
    return cleanIds(meta.pluggy_items);
}

async function writeStored(userId, ids) {
    const { data } = await admin().auth.admin.getUserById(userId);
    const meta = (data && data.user && data.user.app_metadata) || {};
    const { error } = await admin().auth.admin.updateUserById(userId, {
        app_metadata: { ...meta, pluggy_items: ids }
    });
    if (error) throw error;
}

async function listedItems(userId) {
    const items = [];
    for (let page = 1; page <= 5; page++) {
        const data = await pluggy('/items?pageSize=50&page=' + page);
        const results = Array.isArray(data) ? data : (data.results || []);
        results.forEach(item => {
            if (!item || !item.id) return;
            if (String(item.clientUserId || '') !== String(userId)) return;
            items.push(item.id);
        });
        const totalPages = Number(data.totalPages || 1);
        if (page >= totalPages || results.length === 0) break;
    }
    return cleanIds(items);
}

module.exports = async function handler(req, res) {
    if (req.method === 'GET' && req.query && String(req.query.check || '') === '1') {
        return res.status(200).json(pluggySetup());
    }
    try {
        const user = await requireUser(req);
        if (!user) return res.status(401).json({ error: 'Faça login de novo.' });

        if (req.method === 'POST') {
            const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
            const ids = cleanIds(body.items);
            await writeStored(user.id, ids);
            return res.status(200).json({ items: ids.map(id => ({ id })) });
        }

        if (req.method !== 'GET') {
            res.setHeader('Allow', 'GET, POST');
            return res.status(405).json({ error: 'Use GET ou POST' });
        }

        const stored = await readStored(user.id).catch(() => []);
        const listed = await listedItems(user.id).catch(() => []);
        const merged = cleanIds([...stored, ...listed, ...extraItemIds()]);
        if (merged.join() !== stored.join()) {
            await writeStored(user.id, merged).catch(() => {});
        }
        return res.status(200).json({ items: merged.map(id => ({ id })) });
    } catch (e) {
        return res.status(e.status || 500).json({ error: e.message || 'Não foi possível listar as conexões.' });
    }
};
