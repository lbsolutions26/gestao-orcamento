module.exports = async function handler(req, res) {
    if (req.method === 'GET') {
        return res.status(200).json({ ok: true });
    }
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'GET, POST');
        return res.status(405).json({ error: 'Use POST' });
    }

    const event = req.body || {};
    const itemId = event.itemId || (event.item && event.item.id) || '';
    console.log('pluggy webhook', event.event || '', itemId);
    return res.status(200).json({ received: true });
};
