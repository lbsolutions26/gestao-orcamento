const { pluggy, requireUser } = require('./pluggy-lib');

module.exports = async function handler(req, res) {
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).json({ error: 'Use GET' });
    }
    try {
        const user = await requireUser(req);
        if (!user) return res.status(401).json({ error: 'Faça login de novo.' });

        const items = [];
        for (let page = 1; page <= 5; page++) {
            const data = await pluggy('/items?pageSize=50&page=' + page);
            const results = Array.isArray(data) ? data : (data.results || []);
            results.forEach(item => {
                if (!item || !item.id) return;
                if (String(item.clientUserId || '') !== String(user.id)) return;
                items.push({ id: item.id, status: item.status || '' });
            });
            const totalPages = Number(data.totalPages || 1);
            if (page >= totalPages || results.length === 0) break;
        }
        return res.status(200).json({ items });
    } catch (e) {
        return res.status(e.status || 500).json({ error: e.message || 'Não foi possível listar as conexões.' });
    }
};
