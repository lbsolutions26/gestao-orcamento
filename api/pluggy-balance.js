const { pluggy, requireUser } = require('./pluggy-lib');

module.exports = async function handler(req, res) {
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).json({ error: 'Use GET' });
    }
    const itemId = String((req.query && req.query.itemId) || '');
    if (!/^[0-9a-f-]{36}$/i.test(itemId)) {
        return res.status(400).json({ error: 'Conexão do banco inválida.' });
    }
    try {
        const user = await requireUser(req);
        if (!user) return res.status(401).json({ error: 'Faça login de novo.' });
        const data = await pluggy('/accounts?itemId=' + encodeURIComponent(itemId));
        const list = Array.isArray(data) ? data : (data.results || []);
        const accounts = list.map(a => ({
            id: a.id,
            name: a.name || a.marketingName || 'Conta',
            type: a.type || '',
            balance: Number(a.balance || 0),
            currency: a.currencyCode || 'BRL'
        }));
        const bank = accounts.filter(a => a.type === 'BANK');
        const chosen = bank.length ? bank : accounts;
        const total = chosen.reduce((sum, a) => sum + a.balance, 0);
        return res.status(200).json({ accounts: chosen, total });
    } catch (e) {
        const status = e.status === 404 ? 404 : (e.status || 500);
        return res.status(status).json({ error: e.message || 'Não foi possível ler o saldo.' });
    }
};
