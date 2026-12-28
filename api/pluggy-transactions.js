const { pluggyForItem, requireUser } = require('./pluggy-lib');

function signedAmount(tx) {
    const value = Number(tx.amount || 0);
    if (tx.type === 'DEBIT' && value > 0) return -value;
    if (tx.type === 'CREDIT' && value < 0) return Math.abs(value);
    return value;
}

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

        const accountsData = await pluggyForItem(itemId, '/accounts?itemId=' + encodeURIComponent(itemId) + '&type=BANK');
        const accountId = String((req.query && req.query.accountId) || '');
        const accounts = (Array.isArray(accountsData) ? accountsData : (accountsData.results || []))
            .filter(a => !a.type || a.type === 'BANK')
            .filter(a => !accountId || a.id === accountId);
        const from = new Date();
        from.setDate(from.getDate() - 90);
        const dateFrom = from.toISOString().slice(0, 10);

        const batches = await Promise.all(accounts.map(async (account) => {
            const data = await pluggyForItem(itemId,
                '/v2/transactions?accountId=' + encodeURIComponent(account.id) + '&dateFrom=' + dateFrom
            );
            const rows = Array.isArray(data) ? data : (data.results || []);
            return rows.map(tx => ({
                id: tx.id,
                date: String(tx.date || '').slice(0, 10),
                description: tx.description || tx.descriptionRaw || 'Movimentação',
                amount: signedAmount(tx),
                account: account.marketingName || account.name || 'Conta'
            }));
        }));

        const transactions = batches
            .flat()
            .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
            .slice(0, 40);

        return res.status(200).json({ transactions });
    } catch (e) {
        const status = e.status === 404 ? 404 : (e.status || 500);
        return res.status(status).json({ error: e.message || 'Não foi possível ler o extrato.' });
    }
};
