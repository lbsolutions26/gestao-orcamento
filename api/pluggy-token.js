const { pluggy, requireUser } = require('./pluggy-lib');

module.exports = async function handler(req, res) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Use POST' });
    }
    try {
        const user = await requireUser(req);
        if (!user) return res.status(401).json({ error: 'Faça login de novo.' });
        const payload = typeof req.body === 'string'
            ? JSON.parse(req.body || '{}')
            : (req.body || {});
        const webhookUrl = process.env.PLUGGY_WEBHOOK_URL
            || 'https://gestao-orcamento-sigma.vercel.app/api/pluggy-webhook';
        const token = await pluggy('/connect_token', {
            method: 'POST',
            body: JSON.stringify({
                options: {
                    clientUserId: user.id,
                    avoidDuplicates: payload.avoidDuplicates !== false,
                    webhookUrl
                }
            })
        });
        return res.status(200).json({ accessToken: token.accessToken });
    } catch (e) {
        return res.status(e.status || 500).json({ error: e.message || 'Erro ao preparar a conexão.' });
    }
};
