// Vercel Serverless Function: POST /api/criar-pix
// Gera uma cobrança Pix real no Asaas e devolve o QR Code.
// Requer a variável de ambiente ASAAS_API_KEY (nunca coloque a chave no front-end).

// Catálogo usado para recalcular o total no servidor (o cliente não escolhe o preço).
// Mantenha sincronizado com os preços do index.html.
const PRECO_BASE = { 1: 14, 2: 22, 3: 16, 4: 13, 5: 22, 6: 44, 7: 79, 8: 8, 9: 7, 10: 6, 11: 27.99 };
const ADICIONAL_TAMANHO = [0, 6, 11];       // 300ml, 500ml, 700ml
const PRECO_EXTRAS = [4, 3, 4, 3.5, 3];     // Nutella, Morango, KitKat, Ovomaltine, Ninho em dobro
const TAXA_ENTREGA = 5;

function urlBase(chave) {
  if (process.env.ASAAS_URL) return process.env.ASAAS_URL;
  return chave.includes('_hmlg_')
    ? 'https://api-sandbox.asaas.com/v3'
    : 'https://api.asaas.com/v3';
}

async function asaas(caminho, opcoes = {}) {
  const chave = process.env.ASAAS_API_KEY;
  const r = await fetch(urlBase(chave) + caminho, {
    ...opcoes,
    headers: {
      'Content-Type': 'application/json',
      access_token: chave,
      'User-Agent': 'AcaiExpresso',
    },
  });
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) {
    const erro = new Error(dados?.errors?.[0]?.description || 'Erro na API do Asaas.');
    erro.status = r.status;
    throw erro;
  }
  return dados;
}

function cpfValido(c) {
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  for (let t = 9; t < 11; t++) {
    let soma = 0;
    for (let i = 0; i < t; i++) soma += Number(c[i]) * (t + 1 - i);
    if (((soma * 10) % 11) % 10 !== Number(c[t])) return false;
  }
  return true;
}

function calcularTotal(itens, modo) {
  if (!Array.isArray(itens) || !itens.length || itens.length > 30) throw new Error('Sacola inválida.');
  let total = 0;
  for (const it of itens) {
    const base = PRECO_BASE[it.id];
    const qtd = Number(it.qty);
    const tam = Number(it.s || 0);
    const extras = Array.isArray(it.x) ? it.x : [];
    if (base === undefined || !Number.isInteger(qtd) || qtd < 1 || qtd > 50) throw new Error('Item inválido na sacola.');
    if (!Number.isInteger(tam) || tam < 0 || tam >= ADICIONAL_TAMANHO.length) throw new Error('Tamanho inválido.');
    if (extras.length > 20 || extras.some((k) => !Number.isInteger(k) || k < 0 || k >= PRECO_EXTRAS.length)) {
      throw new Error('Extra inválido.');
    }
    const unitario = base + ADICIONAL_TAMANHO[tam] + extras.reduce((a, k) => a + PRECO_EXTRAS[k], 0);
    total += unitario * qtd;
  }
  if (modo === 'delivery') total += TAXA_ENTREGA;
  return Math.round(total * 100) / 100;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido.' });
  if (!process.env.ASAAS_API_KEY) return res.status(500).json({ erro: 'ASAAS_API_KEY não configurada no servidor.' });

  try {
    const corpo = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const nome = String(corpo.nome || '').trim().slice(0, 100);
    const cpf = String(corpo.cpf || '').replace(/\D/g, '');
    const pedido = /^AE-\d{1,6}$/.test(corpo.pedido || '') ? corpo.pedido : 'AE-0000';

    if (nome.length < 3) return res.status(400).json({ erro: 'Informe o nome completo.' });
    if (!cpfValido(cpf)) return res.status(400).json({ erro: 'CPF inválido.' });
    const valor = calcularTotal(corpo.itens, corpo.modo);

    // 1) cliente (reaproveita se o CPF já existir)
    let cliente = (await asaas(`/customers?cpfCnpj=${cpf}&limit=1`)).data?.[0];
    if (!cliente) {
      cliente = await asaas('/customers', { method: 'POST', body: JSON.stringify({ name: nome, cpfCnpj: cpf }) });
    }

    // 2) cobrança Pix
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const cobranca = await asaas('/payments', {
      method: 'POST',
      body: JSON.stringify({
        customer: cliente.id,
        billingType: 'PIX',
        value: valor,
        dueDate: hoje,
        description: `Pedido ${pedido} - Açaí Expresso`,
        externalReference: pedido,
      }),
    });

    // 3) QR Code
    const qr = await asaas(`/payments/${cobranca.id}/pixQrCode`);
    return res.status(200).json({
      id: cobranca.id,
      qr: qr.encodedImage,
      code: qr.payload,
      exp: qr.expirationDate,
      valor,
    });
  } catch (e) {
    console.error('criar-pix:', e.message);
    const status = e.status && e.status < 500 ? 400 : 500;
    return res.status(status).json({ erro: e.message || 'Erro ao gerar o Pix.' });
  }
};
