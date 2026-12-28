const { pluggyForItem, requireUser } = require('./pluggy-lib');

function accountDisplay(identity, owner) {
    const fallback = String(owner || '').trim();
    const companyByName = /\b(ltda|eireli|epp|empresa|s\.?\s?a\.?)\b/i.test(fallback) || /\bme\b/i.test(fallback);
    if (!identity) return { displayName: fallback, company: companyByName };
    const documentType = String(identity.documentType || '').toUpperCase();
    if (documentType === 'CNPJ') {
        return {
            displayName: String(identity.companyName || identity.fullName || fallback).trim(),
            company: true
        };
    }
    const person = String(identity.fullName || identity.socialName || fallback).trim();
    return { displayName: person, company: false };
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
        const data = await pluggyForItem(itemId, '/accounts?itemId=' + encodeURIComponent(itemId));
        const list = Array.isArray(data) ? data : (data.results || []);
        const [identity, investmentData] = await Promise.all([
            pluggyForItem(itemId, '/identity?itemId=' + encodeURIComponent(itemId)).catch(() => null),
            pluggyForItem(itemId, '/investments?itemId=' + encodeURIComponent(itemId)).catch(() => null)
        ]);
        const accounts = list.map(a => {
            const named = accountDisplay(identity, a.owner || '');
            const digits = String(a.number || '').replace(/\D/g, '');
            return {
                id: a.id,
                name: a.name || a.marketingName || 'Conta',
                displayName: named.displayName,
                company: named.company,
                type: a.type || '',
                suffix: digits.length >= 4 ? digits.slice(-4) : '',
                balance: Number(a.balance || 0),
                currency: a.currencyCode || 'BRL'
            };
        });
        const bank = accounts.filter(a => a.type === 'BANK');
        const chosen = bank.length ? bank : accounts;
        const total = chosen.reduce((sum, a) => sum + a.balance, 0);
        const investmentRows = Array.isArray(investmentData) ? investmentData : ((investmentData && investmentData.results) || []);
        const investments = investmentRows.map(item => ({
            id: item.id,
            name: item.name || 'Investimento',
            type: item.type || 'OTHER',
            balance: Number(item.balance != null ? item.balance : item.amount || 0)
        })).filter(item => item.balance);
        return res.status(200).json({ accounts: chosen, total, investments });
    } catch (e) {
        const status = e.status === 404 ? 404 : (e.status || 500);
        return res.status(status).json({ error: e.message || 'Não foi possível ler o saldo.' });
    }
};
