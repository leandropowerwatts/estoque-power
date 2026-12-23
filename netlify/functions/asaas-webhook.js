/* Estoque Fácil — receptor público do webhook do Asaas.
   Não guarda nenhum segredo: só repassa o evento e o token (que veio no header
   do próprio Asaas) para a função do banco, que valida o token antes de agir. */
const SB_URL = 'https://c--c33c571d-29c5-405b-a3f1-0858e64f2c2f-prod.lovable.cloud';
const SB_KEY = 'sb_publishable_Gu2IMFMMwGmylu_xGiEE-g_WHGXNmNV';

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 200, body: JSON.stringify({ ok: true, servico: 'estoque-facil-webhook' }) };
  }
  let payload = null;
  try { payload = JSON.parse(event.body || '{}'); } catch (e) { payload = null; }
  if (!payload) return { statusCode: 200, body: JSON.stringify({ ok: false, erro: 'json_invalido' }) };

  const token = event.headers['asaas-access-token'] || event.headers['Asaas-Access-Token'] || '';
  try {
    const r = await fetch(SB_URL + '/rest/v1/rpc/asaas_webhook', {
      method: 'POST',
      headers: {
        'apikey': SB_KEY,
        'Authorization': 'Bearer ' + SB_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ p_evento: payload, p_token: token })
    });
    const data = await r.json().catch(() => ({}));
    return { statusCode: 200, body: JSON.stringify(data) };
  } catch (e) {
    // Responde 200 mesmo com falha interna para o Asaas não desativar o webhook;
    // a reconciliação periódica do sistema cobre qualquer evento perdido.
    return { statusCode: 200, body: JSON.stringify({ ok: false, erro: 'falha_interna' }) };
  }
};
