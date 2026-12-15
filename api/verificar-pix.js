// Vercel Serverless Function: GET /api/verificar-pix?id=pay_xxxx
// Consulta no Asaas se o Pix já foi pago. A tela chama esta rota a cada 5 segundos.

function urlBase(chave) {
  if (process.env.ASAAS_URL) return process.env.ASAAS_URL;
  return chave.includes('_hmlg_')
    ? 'https://api-sandbox.asaas.com/v3'
    : 'https://api.asaas.com/v3';
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const chave = process.env.ASAAS_API_KEY;
  if (!chave) return res.status(500).json({ erro: 'ASAAS_API_KEY não configurada no servidor.' });

  const id = String(req.query.id || '');
  if (!/^pay_[A-Za-z0-9]+$/.test(id)) return res.status(400).json({ erro: 'Id de pagamento inválido.' });

  try {
    const r = await fetch(`${urlBase(chave)}/payments/${id}`, {
      headers: { access_token: chave, 'User-Agent': 'AcaiExpresso' },
    });
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ erro: dados?.errors?.[0]?.description || 'Erro ao consultar o Asaas.' });

    const status = dados.status; // PENDING, RECEIVED, CONFIRMED, OVERDUE...
    return res.status(200).json({ status, paid: ['RECEIVED', 'CONFIRMED'].includes(status) });
  } catch (e) {
    console.error('verificar-pix:', e.message);
    return res.status(500).json({ erro: 'Erro ao consultar o pagamento.' });
  }
};
