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

function stillUpdating(item) {
    if (!item) return false;
    const status = String(item.status || '').toUpperCase();
    const execution = String(item.executionStatus || '').toUpperCase();
    if (status === 'UPDATING' || status === 'WAITING_USER_INPUT') return true;
    return /_IN_PROGRESS$|^CREATED$|MERGE/.test(execution);
}

async function readItem(itemId) {
    return pluggyForItem(itemId, '/items/' + encodeURIComponent(itemId));
}

async function syncItem(itemId, start) {
    let item = null;
    if (start) {
        try {
            item = await pluggyForItem(itemId, '/items/' + encodeURIComponent(itemId), {
                method: 'PATCH',
                body: JSON.stringify({})
            });
        } catch (e) {
            if (e.status !== 409) {
                return { updating: false, needsUser: false, syncedAt: '', error: e.message || '' };
            }
            item = { status: 'UPDATING' };
        }
    } else {
        try {
            item = await readItem(itemId);
        } catch (e) {
            return { updating: false, needsUser: false, syncedAt: '', error: '' };
        }
    }
    const status = String((item && item.status) || '').toUpperCase();
    if (status === 'WAITING_USER_INPUT') {
        return {
            updating: false,
            needsUser: true,
            syncedAt: (item && item.lastUpdatedAt) || '',
            error: 'O banco pediu uma confirmação no aplicativo. Autorize e clique em Atualizar de novo.'
        };
    }
    for (let attempt = 0; start && attempt < 3 && stillUpdating(item); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 800));
        try {
            item = await readItem(itemId);
        } catch (e) {
            break;
        }
    }
    if (String((item && item.status) || '').toUpperCase() === 'WAITING_USER_INPUT') {
        return {
            updating: false,
            needsUser: true,
            syncedAt: (item && item.lastUpdatedAt) || '',
            error: 'O banco pediu uma confirmação no aplicativo. Autorize e clique em Atualizar de novo.'
        };
    }
    return {
        updating: stillUpdating(item),
        needsUser: false,
        syncedAt: (item && item.lastUpdatedAt) || '',
        error: ''
    };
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
        const refresh = String((req.query && req.query.refresh) || '') === '1';
        const poll = String((req.query && req.query.poll) || '') === '1';
        const sync = (refresh || poll) ? await syncItem(itemId, refresh) : null;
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
        return res.status(200).json({
            accounts: chosen,
            total,
            investments,
            updating: Boolean(sync && sync.updating),
            needsUser: Boolean(sync && sync.needsUser),
            syncedAt: (sync && sync.syncedAt) || '',
            refreshError: (sync && sync.error) || ''
        });
    } catch (e) {
        const status = e.status === 404 ? 404 : (e.status || 500);
        return res.status(status).json({ error: e.message || 'Não foi possível ler o saldo.' });
    }
};
