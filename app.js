'use strict';
/* Estoque Fácil — app web multi-empresa (dados no servidor, Supabase) */
const SB_URL = 'https://c--c33c571d-29c5-405b-a3f1-0858e64f2c2f-prod.lovable.cloud';
const SB_KEY = 'sb_publishable_Gu2IMFMMwGmylu_xGiEE-g_WHGXNmNV';
const DIA = 24 * 60 * 60 * 1000;
const SESS_KEY = 'ef_sessao_v3';

let sessao = null;        // {token, email} — sessão própria do sistema (token no servidor)
let situacao = null;      // minha_situacao()
let produtos = [];
let pedidos = [];
let movimentosMes = [];
let avisos = [];
let movTipo = 'saida';
let movProdutoId = null;
let filtroAtual = 'todos';
let html5Qr = null;
let deferredInstall = null;
let etiquetaProduto = null;
let ultimoMovimentoFeito = null;
let relatorio = null;         // relatorio_mes() do mês selecionado
let relAno = null, relMes = null;
let colaboradoresInfo = null; // listar_colaboradores() (só o dono)
let fotoNova = null;          // data URL da foto escolhida no cadastro (null = sem mudança)
let fotoGrandeNova = null;    // data URL da versão GRANDE da foto escolhida (pra ampliação)
let fotoRemovida = false;     // true = tirar a foto atual ao salvar

/* ---------- utilidades ---------- */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(msg, ms = 2800){
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._h); toast._h = setTimeout(() => t.classList.add('hidden'), ms);
}
function showError(msg){
  const bar = $('errorBar');
  if(!msg){ bar.classList.add('hidden'); bar.textContent = ''; return; }
  bar.textContent = '⚠️ ' + msg; bar.classList.remove('hidden');
}
function fmtBRL(v){ return 'R$ ' + Number(v || 0).toFixed(2).replace('.', ','); }
function fmtData(d){
  if(!d) return '—';
  const dt = new Date(d + (String(d).length === 10 ? 'T12:00:00' : ''));
  return isNaN(dt) ? '—' : dt.toLocaleDateString('pt-BR');
}
function msgErro(e){
  const m = (e && e.message) ? String(e.message) : 'Erro inesperado.';
  if(/invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
  if(/failed to fetch|networkerror/i.test(m)) return 'Sem conexão com o servidor. Confira a internet e tente de novo.';
  return m.replace(/^ERROR:\s*/i, '').split('\n')[0];
}

/* ---------- sessão / API ---------- */
function salvarSessao(){ try{ localStorage.setItem(SESS_KEY, JSON.stringify(sessao)); }catch(e){} }
function carregarSessao(){
  try{ sessao = JSON.parse(localStorage.getItem(SESS_KEY) || 'null'); }catch(e){ sessao = null; }
  if(sessao && !sessao.token) sessao = null;
}
function limparSessao(){ sessao = null; try{ localStorage.removeItem(SESS_KEY); }catch(e){} }

const RPC_PUBLICAS = ['setup_disponivel', 'setup_admin', 'cadastrar_empresa', 'login', 'logout'];
async function sbFetch(path, { method = 'GET', body = null } = {}){
  const headers = { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY };
  if(body !== null) headers['Content-Type'] = 'application/json';
  let r;
  try{
    r = await fetch(SB_URL + path, { method, headers, body: body !== null ? JSON.stringify(body) : undefined });
  }catch(e){
    throw new Error('Sem conexão com o servidor. Confira a internet e tente de novo.');
  }
  const txt = await r.text();
  let data = null;
  try{ data = txt ? JSON.parse(txt) : null; }catch(e){ data = txt; }
  if(!r.ok){
    const m = (data && (data.message || data.msg || data.error_description || data.error)) || ('Erro ' + r.status);
    throw new Error(m);
  }
  return data;
}
function rpc(nome, params = {}){
  const p = { ...params };
  if(sessao && sessao.token && !RPC_PUBLICAS.includes(nome) && p.p_token === undefined) p.p_token = sessao.token;
  return sbFetch('/rest/v1/rpc/' + nome, { method: 'POST', body: p });
}

/* ---------- telas ---------- */
function mostrarTela(id){
  document.querySelectorAll('.tela').forEach(t => t.classList.toggle('active', t.id === id));
  window.scrollTo({ top: 0 });
  showError('');
  // o chat de suporte só aparece na área logada do usuário
  const logado = (id === 'tela-app' || id === 'tela-renovacao');
  $('chatBtn').classList.toggle('hidden', !logado);
  if(!logado) $('chatPanel').classList.add('hidden');
}
function carregando(on){ $('carregando').classList.toggle('hidden', !on); }

/* ---------- entrada / roteamento ---------- */
async function entrar(email, senha){
  const j = await rpc('login', { p_email: email.trim().toLowerCase(), p_senha: senha });
  if(!j || !j.token) throw new Error('Não foi possível entrar.');
  sessao = { token: j.token, email: email.trim().toLowerCase() };
  salvarSessao();
}
async function sair(){
  try{ if(sessao && sessao.token) await rpc('logout', { p_token: sessao.token }); }catch(e){}
  limparSessao(); situacao = null; produtos = []; pedidos = []; movimentosMes = []; avisos = [];
  relatorio = null; relAno = null; relMes = null; colaboradoresInfo = null; limparFotoForm();
  mostrarTela('tela-login');
  verificarSetup();
}
async function rotear(){
  carregando(true);
  try{
    situacao = await rpc('minha_situacao');
  }catch(e){
    carregando(false);
    if(!sessao){ mostrarTela('tela-login'); verificarSetup(); return; }
    showError(msgErro(e));
    mostrarTela('tela-login');
    return;
  }
  carregando(false);
  if(!situacao || !situacao.papel){ limparSessao(); mostrarTela('tela-login'); verificarSetup(); return; }
  if(situacao.papel === 'admin'){ mostrarTela('tela-admin'); carregarAdmin(); return; }
  const est = situacao.assinatura ? situacao.assinatura.estado : 'pendente';
  if(est === 'pendente'){
    $('aguardandoTitulo').textContent = 'Cadastro em análise';
    $('aguardandoTexto').textContent = 'Seu cadastro foi recebido e está aguardando aprovação. Assim que for aprovado, entre de novo — seu teste grátis de 30 dias começa na aprovação.';
    mostrarTela('tela-aguardando'); return;
  }
  if(est === 'recusada'){
    $('aguardandoTitulo').textContent = 'Cadastro não aprovado';
    $('aguardandoTexto').textContent = 'Seu cadastro não foi aprovado desta vez. Se achar que houve um engano, fale com o suporte.';
    mostrarTela('tela-aguardando'); return;
  }
  if(est === 'pausada' || est === 'cancelada'){ mostrarTela('tela-renovacao'); carregarRenovacao(); return; }
  // trial ou ativa
  $('appEmpresaNome').textContent = situacao.empresa ? situacao.empresa.nome_empresa : '';
  // a área de Colaboradores só existe para o dono da empresa
  $('tabBtnColaboradores').classList.toggle('hidden', situacao.tipo === 'colaborador');
  const faixa = $('faixaTrial');
  if(est === 'trial' && situacao.assinatura.dias_trial_restantes != null){
    const d = situacao.assinatura.dias_trial_restantes;
    faixa.textContent = '🎁 Teste grátis: faltam ' + d + ' dia(s) — termina em ' + fmtData(situacao.assinatura.trial_fim) + '.';
    faixa.classList.remove('hidden');
  } else faixa.classList.add('hidden');
  mostrarTela('tela-app');
  trocarAba('inicio');
  await recarregarTudo();
}

/* login */
$('formLogin').addEventListener('submit', async e => {
  e.preventDefault();
  const erro = $('loginErro'); erro.classList.add('hidden');
  try{
    await entrar($('loginEmail').value, $('loginSenha').value);
    await rotear();
  }catch(err){ erro.textContent = '⚠️ ' + msgErro(err); erro.classList.remove('hidden'); }
});
$('btnIrCadastro').addEventListener('click', () => mostrarTela('tela-cadastro'));
$('btnVoltarLogin1').addEventListener('click', () => mostrarTela('tela-login'));
$('btnVoltarLogin2').addEventListener('click', () => mostrarTela('tela-login'));
$('linkSetup').addEventListener('click', () => mostrarTela('tela-setup'));
$('btnSairAguardando').addEventListener('click', sair);
$('btnSairApp').addEventListener('click', sair);
$('btnSairAdmin').addEventListener('click', sair);
$('btnSairRenovacao').addEventListener('click', sair);

async function verificarSetup(){
  try{
    const disp = await rpc('setup_disponivel');
    $('linkSetup').classList.toggle('hidden', disp !== true);
  }catch(e){ $('linkSetup').classList.add('hidden'); }
}
$('formSetup').addEventListener('submit', async e => {
  e.preventDefault();
  const erro = $('setupErro'); erro.classList.add('hidden');
  try{
    await rpc('setup_admin', { p_email: $('setupEmail').value, p_senha: $('setupSenha').value, p_nome: $('setupNome').value });
    await entrar($('setupEmail').value, $('setupSenha').value);
    toast('✅ Conta de gestão criada.');
    await rotear();
  }catch(err){ erro.textContent = '⚠️ ' + msgErro(err); erro.classList.remove('hidden'); }
});

/* cadastro de empresa */
$('formCadastroEmpresa').addEventListener('submit', async e => {
  e.preventDefault();
  const erro = $('cadEmpresaErro'); erro.classList.add('hidden');
  try{
    await rpc('cadastrar_empresa', {
      p_nome_empresa: $('cadEmpresa').value, p_responsavel: $('cadResponsavel').value,
      p_whatsapp: $('cadWhatsapp').value, p_email: $('cadEmail').value,
      p_senha: $('cadSenha').value, p_documento: $('cadDocumento').value
    });
    $('formCadastroEmpresa').classList.add('hidden');
    $('cadSucesso').classList.remove('hidden');
  }catch(err){ erro.textContent = '⚠️ ' + msgErro(err); erro.classList.remove('hidden'); }
});

/* ---------- dados do app ---------- */
async function recarregarTudo(){
  try{
    const [prods, peds, movs, avs] = await Promise.all([
      rpc('listar_produtos'),
      rpc('listar_pedidos'),
      rpc('listar_movimentos_mes'),
      rpc('listar_avisos')
    ]);
    produtos = (prods || []).slice().sort((a, b) => a.codigo.localeCompare(b.codigo, undefined, { numeric: true }));
    pedidos = peds || [];
    movimentosMes = movs || [];
    avisos = avs || [];
    renderAll();
    // relatório e colaboradores são complementos: se falharem, o app segue
    carregarRelatorio().catch(() => {});
    if(situacao && situacao.tipo !== 'colaborador') carregarColaboradores().catch(() => {});
  }catch(e){
    if(/Sessão expirada/i.test(e.message || '')){ limparSessao(); mostrarTela('tela-login'); verificarSetup(); return; }
    showError(msgErro(e));
  }
}
function diasSemMovimento(p){
  const base = p.ultimo_movimento_em || p.criado_em;
  return Math.max(0, Math.floor((Date.now() - new Date(base).getTime()) / DIA));
}
function produtosPromocao(){ return produtos.filter(p => p.qtd > 0 && diasSemMovimento(p) >= 30); }
function badges(){
  $('pedidosBadge').textContent = pedidos.length;
  $('pedidosBadge').classList.toggle('hidden', !pedidos.length);
  const promo = produtosPromocao().length;
  $('promoBadge').textContent = promo;
  $('promoBadge').classList.toggle('hidden', !promo);
  $('avisosBadge').textContent = avisos.length;
  $('avisosBadge').classList.toggle('hidden', !avisos.length);
}
function statusTags(p){
  let tags = '';
  if(p.qtd === 0) tags += '<span class="tag sem">SEM ESTOQUE</span> ';
  else if(p.qtd <= p.minimo) tags += '<span class="tag minimo">NO MÍNIMO</span> ';
  if(p.qtd > 0 && diasSemMovimento(p) >= 30) tags += '<span class="tag parado">PARADO +' + diasSemMovimento(p) + ' DIAS</span> ';
  return tags;
}
function renderEstoque(){
  const q = ($('busca').value || '').trim().toLowerCase();
  let lista = produtos.slice();
  if(filtroAtual === 'sem') lista = lista.filter(p => p.qtd === 0);
  if(filtroAtual === 'com') lista = lista.filter(p => p.qtd > 0);
  if(filtroAtual === 'parado') lista = lista.filter(p => p.qtd > 0 && diasSemMovimento(p) >= 30);
  if(q) lista = lista.filter(p => p.nome.toLowerCase().includes(q) || p.codigo.toLowerCase().includes(q));
  const box = $('listaProdutos');
  if(!lista.length){ box.innerHTML = '<div class="card"><p class="hint">Nenhum produto encontrado.</p></div>'; return; }
  box.innerHTML = lista.map(p => `
    <div class="produto ${p.qtd === 0 ? 'sem' : (p.qtd <= p.minimo ? 'minimo' : '')}">
      <div class="top"><span class="ident">${p.foto ? `<img class="foto-mini" data-pid="${p.id}" src="${esc(p.foto)}" alt="">` : ''}<span><span class="cod">${esc(p.codigo)}</span> <span class="nome">${esc(p.nome)}</span></span></span><span class="qtd">${p.qtd} ${esc(p.unidade || 'un')}</span></div>
      <div class="meta">Mín: ${p.minimo} · Máx: ${p.maximo} · Último movimento: há ${diasSemMovimento(p)} dia(s) ${statusTags(p)}</div>
      <div class="desc">${esc(p.descricao)}</div>
      <div class="acoes">
        <button class="btn" data-action="editar" data-id="${p.id}">✏️ Editar</button>
        <button class="btn" data-action="etiqueta" data-id="${p.id}">🏷️ Etiqueta/QR</button>
        <button class="btn" data-action="excluir" data-id="${p.id}">🗑️ Excluir</button>
      </div>
    </div>`).join('');
}
function renderPedidos(){
  const box = $('listaPedidos');
  if(!pedidos.length){ box.innerHTML = '<div class="card"><p>✅ Nenhum pedido de estoque no momento. Quando um produto bater no mínimo, o pedido aparece aqui sozinho.</p></div>'; return; }
  box.innerHTML = pedidos.map(pd => {
    const p = pd.produto || produtos.find(x => x.id === pd.produto_id);
    if(!p) return '';
    return `<div class="produto pedido">
      <div class="top"><span><span class="cod">${esc(p.codigo)}</span> <span class="nome">${esc(p.nome)}</span></span><span class="qtd">${pd.qtd_pedir} ${esc(p.unidade || 'un')}</span></div>
      <div class="meta">Pedido automático de ${fmtData(pd.criado_em)} · Estoque atual: ${p.qtd} · Mín: ${p.minimo} · Máx: ${p.maximo}</div>
      <div class="desc">${esc(p.descricao)}</div>
      <div class="acoes"><button class="btn confirm" data-action="peca-pronta" data-id="${pd.id}">✅ PEÇA PRONTA (entrar no estoque)</button></div>
    </div>`;
  }).join('');
}
function renderPainel(){
  const soma = tipo => movimentosMes.filter(m => m.tipo === tipo).reduce((s, m) => s + m.qtd, 0);
  $('kpiEntradas').textContent = soma('entrada');
  $('kpiSaidas').textContent = soma('saida');
  $('kpiProduzidas').textContent = soma('producao');
  const porProduto = {};
  for(const m of movimentosMes){
    const nome = m.produto ? m.produto.nome : '(produto excluído)';
    porProduto[nome] = porProduto[nome] || { nome, entrada: 0, saida: 0, producao: 0 };
    porProduto[nome][m.tipo] += m.qtd;
  }
  const arr = Object.values(porProduto);
  const camp = (campo, rotulo) => {
    const best = arr.slice().sort((a, b) => b[campo] - a[campo])[0];
    return best && best[campo] > 0 ? `<p><strong>${rotulo}:</strong> ${esc(best.nome)} — ${best[campo]} un</p>` : `<p><strong>${rotulo}:</strong> —</p>`;
  };
  $('campeoes').innerHTML = camp('saida', '📤 Mais saiu') + camp('entrada', '📥 Mais entrou') + camp('producao', '🏭 Mais produzida');
  const maxVal = Math.max(1, ...arr.flatMap(a => [a.entrada, a.saida, a.producao]));
  $('grafico').innerHTML = arr.length ? arr.map(a => `
    <p style="margin:10px 0 2px"><strong>${esc(a.nome)}</strong></p>
    <div class="bar-row"><span>Saída</span><div class="bar out" style="width:${Math.round(a.saida / maxVal * 100)}%"></div><b>${a.saida}</b></div>
    <div class="bar-row"><span>Entrada</span><div class="bar in" style="width:${Math.round(a.entrada / maxVal * 100)}%"></div><b>${a.entrada}</b></div>
    <div class="bar-row"><span>Produção</span><div class="bar prod" style="width:${Math.round(a.producao / maxVal * 100)}%"></div><b>${a.producao}</b></div>
  `).join('') : '<p class="hint">Sem movimentos neste mês ainda.</p>';
}
function renderPromocao(){
  const lista = produtosPromocao();
  const box = $('listaPromocao');
  if(!lista.length){ box.innerHTML = '<div class="card"><p>✅ Nenhum produto parado há 30+ dias com estoque. Tudo girando!</p></div>'; return; }
  box.innerHTML = lista.map(p => `
    <div class="produto">
      <div class="top"><span><span class="cod">${esc(p.codigo)}</span> <span class="nome">${esc(p.nome)}</span></span><span class="qtd">${p.qtd} un</span></div>
      <div class="meta">⏰ Parado há ${diasSemMovimento(p)} dias — candidato a promoção</div>
      <div class="desc">${esc(p.descricao)}</div>
    </div>`).join('');
}
function renderInicio(){
  $('iniProdutos').textContent = produtos.length;
  $('iniPedidos').textContent = pedidos.length;
  $('iniParados').textContent = avisos.length;
}
function renderAvisos(){
  const box = $('listaAvisos');
  if(!avisos.length){ box.innerHTML = '<div class="card"><p>✅ Nenhum produto parado há 90 dias ou mais. Tudo vendendo!</p></div>'; return; }
  box.innerHTML = avisos.map(a => `
    <div class="produto aviso">
      <div class="top"><span><span class="cod">${esc(a.codigo)}</span> <span class="nome">${esc(a.nome)}</span></span><span class="tag parado">⏰ ${a.dias_sem_saida} DIAS</span></div>
      <div class="meta">🔔 Nenhuma saída há ${a.dias_sem_saida} dias · Estoque atual: ${a.qtd} ${esc(a.unidade || 'un')}</div>
      <div class="desc">💡 Produto parado é dinheiro parado: ele não vende há 3 meses ou mais. Sugestão: faça uma <strong>promoção</strong> para girar, <strong>retrabalhe</strong> o produto — ou <strong>pare de manter estoque</strong> dele, porque não está vendendo.</div>
      <div class="acoes">
        <button class="btn" data-action="ver-produto" data-codigo="${esc(a.codigo)}">📦 Ver produto</button>
        <button class="btn" data-action="dispensar-aviso" data-id="${a.produto_id}">🔕 Dispensar aviso</button>
      </div>
    </div>`).join('');
}
function verProdutoEstoque(codigo){
  filtroAtual = 'todos';
  document.querySelectorAll('.chip').forEach(x => x.classList.toggle('active', x.dataset.filter === 'todos'));
  $('busca').value = codigo;
  trocarAba('estoque');
  renderEstoque();
}
async function dispensarAviso(produtoId){
  try{
    await rpc('dispensar_aviso', { p_produto: produtoId });
    await recarregarTudo();
    toast('🔕 Aviso dispensado. Ele só volta se passarem mais 30 dias sem saída.');
  }catch(err){ showError(msgErro(err)); }
}
function renderAll(){ renderInicio(); renderEstoque(); renderPedidos(); renderPainel(); renderPromocao(); renderAvisos(); badges(); }

/* ---------- Relatório do mês ---------- */
const MESES_NOMES = ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
function mesAtualRef(){ const d = new Date(); return { ano: d.getFullYear(), mes: d.getMonth() + 1 }; }
async function carregarRelatorio(){
  if(relAno === null){ const a = mesAtualRef(); relAno = a.ano; relMes = a.mes; }
  relatorio = await rpc('relatorio_mes', { p_ano: relAno, p_mes: relMes });
  renderRelatorio();
}
function renderRelatorio(){
  $('relRotulo').textContent = MESES_NOMES[relMes - 1] + ' de ' + relAno;
  const a = mesAtualRef();
  $('relSeguinte').disabled = relAno > a.ano || (relAno === a.ano && relMes >= a.mes);
  if(!relatorio) return;
  $('relEntradas').textContent = relatorio.total_entradas || 0;
  $('relSaidas').textContent = relatorio.total_saidas || 0;
  $('relProducao').textContent = relatorio.total_producao || 0;
  const top = relatorio.top_saidas || [];
  $('relTopSaidas').innerHTML = top.length ? top.map((t, i) => `
    <div class="rel-linha">
      <span class="rel-pos">${i + 1}º</span>
      ${t.foto ? `<img class="foto-mini" data-pid="${t.produto_id}" src="${esc(t.foto)}" alt="">` : ''}
      <span class="info"><span class="cod">${esc(t.codigo)}</span> <span class="nome">${esc(t.nome)}</span><br><small class="hint">${t.num_saidas} saída(s) no mês</small></span>
      <span class="num">${t.total_saida} ${esc(t.unidade || 'un')}</span>
    </div>`).join('') : '<p class="hint">Nenhuma saída neste mês.</p>';
  const sem = relatorio.sem_movimento || [];
  $('relSemMovimento').innerHTML = sem.length ? sem.map(p => `
    <div class="rel-linha">
      ${p.foto ? `<img class="foto-mini" data-pid="${p.produto_id}" src="${esc(p.foto)}" alt="">` : ''}
      <span class="info"><span class="cod">${esc(p.codigo)}</span> <span class="nome">${esc(p.nome)}</span><br><small class="hint">Último movimento: há ${diasSemMovimento({ ultimo_movimento_em: p.ultimo_movimento_em, criado_em: p.ultimo_movimento_em })} dia(s)</small></span>
      <span class="num">${p.qtd} ${esc(p.unidade || 'un')}</span>
    </div>`).join('') : '<p class="hint">Todos os produtos se moveram neste mês. 🎉</p>';
}
$('relAnterior').addEventListener('click', () => {
  relMes--; if(relMes < 1){ relMes = 12; relAno--; }
  carregarRelatorio().catch(e => showError(msgErro(e)));
});
$('relSeguinte').addEventListener('click', () => {
  const a = mesAtualRef();
  if(relAno === a.ano && relMes >= a.mes) return;
  relMes++; if(relMes > 12){ relMes = 1; relAno++; }
  carregarRelatorio().catch(e => showError(msgErro(e)));
});

/* ---------- Colaboradores (só o dono) ---------- */
async function carregarColaboradores(){
  colaboradoresInfo = await rpc('listar_colaboradores');
  renderColaboradores();
}
function renderColaboradores(){
  const box = $('listaColaboradores');
  if(!colaboradoresInfo){ box.innerHTML = ''; $('colContagem').textContent = ''; return; }
  $('colContagem').textContent = 'Usuários da empresa: ' + colaboradoresInfo.total + ' de ' + colaboradoresInfo.limite + ' (você + colaboradores).';
  const lista = colaboradoresInfo.colaboradores || [];
  if(!lista.length){
    box.innerHTML = '<div class="card"><p class="hint">Nenhum colaborador ainda. Cadastre o primeiro no formulário abaixo.</p></div>';
    return;
  }
  box.innerHTML = lista.map(c => `
    <div class="produto">
      <div class="top"><span class="nome">${esc(c.nome)}</span><span class="tag minimo">COLABORADOR</span></div>
      <div class="meta">👤 Login: ${esc(c.email)}</div>
      <div class="acoes">
        <button class="btn" data-action="senha-colaborador" data-id="${c.id}">🔑 Trocar senha</button>
        <button class="btn" data-action="remover-colaborador" data-id="${c.id}">🗑️ Remover</button>
      </div>
    </div>`).join('');
}
$('formColaborador').addEventListener('submit', async e => {
  e.preventDefault();
  const erro = $('colErro'); erro.classList.add('hidden');
  try{
    await rpc('criar_colaborador', {
      p_nome: $('colNome').value, p_email: $('colEmail').value, p_senha: $('colSenha').value
    });
    $('formColaborador').reset();
    await carregarColaboradores();
    toast('👥 Colaborador adicionado. Ele já pode entrar com o e-mail e a senha criados.');
  }catch(err){ erro.textContent = '⚠️ ' + msgErro(err); erro.classList.remove('hidden'); }
});
async function removerColaborador(id){
  const c = (colaboradoresInfo && colaboradoresInfo.colaboradores || []).find(x => x.id === id); if(!c) return;
  if(!confirm('Remover o colaborador "' + c.nome + '" (' + c.email + ')? Ele perde o acesso na hora.')) return;
  try{
    await rpc('remover_colaborador', { p_usuario: id });
    await carregarColaboradores();
    toast('Colaborador removido.');
  }catch(err){ showError(msgErro(err)); }
}
async function trocarSenhaColaborador(id){
  const c = (colaboradoresInfo && colaboradoresInfo.colaboradores || []).find(x => x.id === id); if(!c) return;
  const nova = prompt('Nova senha para "' + c.nome + '" (pelo menos 6 caracteres):');
  if(!nova) return;
  try{
    await rpc('trocar_senha_colaborador', { p_usuario: id, p_senha: nova });
    toast('🔑 Senha trocada. O colaborador entra de novo com a senha nova.');
  }catch(err){ showError(msgErro(err)); }
}

/* ---------- Cadastro de produto ---------- */
function validarCadastro(){
  const codigo = $('fCodigo').value.trim();
  const nome = $('fNome').value.trim();
  const descricao = $('fDescricao').value.trim();
  const qtd = parseInt($('fQtd').value, 10);
  const min = parseInt($('fMin').value, 10);
  const max = parseInt($('fMax').value, 10);
  const erro = $('cadErro');
  const falhar = msg => { erro.textContent = '⚠️ ' + msg; erro.classList.remove('hidden'); return null; };
  if(!codigo) return falhar('Informe o código do produto.');
  if(!nome) return falhar('Informe o nome/modelo.');
  if(!descricao) return falhar('Informe a descrição completa de produção.');
  if([qtd, min, max].some(v => isNaN(v) || v < 0)) return falhar('Quantidade atual, mínimo e máximo precisam ser números de 0 para cima.');
  if(max <= min) return falhar('O MÁXIMO precisa ser maior que o MÍNIMO.');
  erro.classList.add('hidden');
  return { codigo, nome, descricao, qtd, min, max, idEdicao: $('fId').value || null };
}
/* foto do produto: gera DUAS versões no aparelho antes de enviar —
   a miniatura (máx. 200px, JPEG leve, é a que a lista carrega) e a GRANDE
   (até ~1000px, pra foto ampliada ter detalhe de verdade). Se a grande
   passar do teto do servidor (600 mil caracteres), o aparelho reduz a
   qualidade e o tamanho até caber; se mesmo assim não couber, fica sem
   a grande e a ampliação usa a miniatura. */
function reduzirFoto(img, max, qualidade){
  const escala = Math.min(1, max / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * escala));
  const h = Math.max(1, Math.round(img.height * escala));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  cv.getContext('2d').drawImage(img, 0, 0, w, h);
  return cv.toDataURL('image/jpeg', qualidade);
}
function processarFotoProduto(file){
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const mini = reduzirFoto(img, 200, 0.72);
      let grande = '';
      const tentativas = [[1000, 0.8], [1000, 0.68], [850, 0.68], [700, 0.62], [550, 0.6], [400, 0.6]];
      for(const [max, q] of tentativas){
        grande = reduzirFoto(img, max, q);
        if(grande.length <= 590000) break;
      }
      if(grande.length > 590000) grande = '';
      URL.revokeObjectURL(url);
      resolve({ mini, grande });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não consegui ler essa imagem.')); };
    img.src = url;
  });
}
function mostrarFotoPreview(src){
  if(src){ $('fotoPreview').src = src; $('fotoBox').classList.remove('hidden'); }
  else { $('fotoPreview').removeAttribute('src'); $('fotoBox').classList.add('hidden'); }
}
/* ===== Foto ampliada (lightbox): tocar numa miniatura do Estoque/Relatório abre a foto quase em tela cheia.
   Abre já com a miniatura e busca a versão GRANDE daquele produto no servidor
   (a lista não carrega a grande, pra continuar leve); quando ela chega, troca.
   Produto sem foto grande fica com a miniatura mesmo. ===== */
let fotoAmpliadaPid = null;
function abrirFotoAmpliada(src, pid){
  if(!src) return;
  fotoAmpliadaPid = pid || null;
  $('fotoLightboxImg').src = src;
  $('fotoLightbox').classList.remove('hidden');
  if(pid){
    rpc('foto_grande_produto', { p_id: pid }).then(r => {
      if(fotoAmpliadaPid === pid && r && r.foto_grande) $('fotoLightboxImg').src = r.foto_grande;
    }).catch(() => {});
  }
}
function fecharFotoAmpliada(){
  fotoAmpliadaPid = null;
  $('fotoLightbox').classList.add('hidden');
  $('fotoLightboxImg').removeAttribute('src');
}
document.addEventListener('click', e => {
  const mini = e.target && e.target.closest ? e.target.closest('img.foto-mini') : null;
  if(mini) abrirFotoAmpliada(mini.getAttribute('src'), mini.getAttribute('data-pid'));
});
$('fotoLightboxFechar').addEventListener('click', fecharFotoAmpliada);
$('fotoLightbox').addEventListener('click', e => { if(e.target === e.currentTarget) fecharFotoAmpliada(); });
function limparFotoForm(){
  fotoNova = null; fotoGrandeNova = null; fotoRemovida = false;
  $('fFoto').value = '';
  mostrarFotoPreview(null);
}
$('fFoto').addEventListener('change', async e => {
  const f = e.target.files[0]; if(!f) return;
  try{
    const r = await processarFotoProduto(f);
    fotoNova = r.mini; fotoGrandeNova = r.grande;
    fotoRemovida = false;
    mostrarFotoPreview(fotoNova);
  }catch(err){ toast('⚠️ ' + err.message, 3600); }
  e.target.value = '';
});
$('btnRemoverFoto').addEventListener('click', () => {
  fotoNova = null; fotoGrandeNova = null; fotoRemovida = true;
  $('fFoto').value = '';
  mostrarFotoPreview(null);
});
$('formCadastro').addEventListener('submit', async e => {
  e.preventDefault();
  const v = validarCadastro(); if(!v) return;
  try{
    const prod = await rpc('salvar_produto', {
      p_id: v.idEdicao, p_codigo: v.codigo, p_nome: v.nome, p_descricao: v.descricao,
      p_unidade: $('fUnidade').value, p_qtd: v.qtd, p_min: v.min, p_max: v.max
    });
    // foto é um complemento: se ela falhar, o produto continua salvo
    if(fotoNova || fotoRemovida){
      try{ await rpc('salvar_fotos_produto', { p_id: prod.id, p_foto: fotoNova || '', p_foto_grande: fotoNova ? (fotoGrandeNova || '') : '' }); }
      catch(errFoto){ toast('⚠️ Produto salvo, mas a foto não entrou: ' + msgErro(errFoto), 4200); }
    }
    await recarregarTudo();
    mostrarEtiqueta(prod);
    toast('💾 Produto "' + prod.nome + '" salvo. Etiqueta pronta abaixo.');
    $('formCadastro').reset(); $('fId').value = ''; $('btnCancelarEdicao').classList.add('hidden');
    limparFotoForm();
  }catch(err){
    const erro = $('cadErro'); erro.textContent = '⚠️ ' + msgErro(err); erro.classList.remove('hidden');
  }
});
function editarProduto(id){
  const p = produtos.find(x => x.id === id); if(!p) return;
  $('fId').value = p.id; $('fCodigo').value = p.codigo; $('fNome').value = p.nome;
  $('fDescricao').value = p.descricao; $('fQtd').value = p.qtd; $('fMin').value = p.minimo; $('fMax').value = p.maximo;
  $('fUnidade').value = p.unidade || 'un';
  fotoNova = null; fotoGrandeNova = null; fotoRemovida = false; $('fFoto').value = '';
  mostrarFotoPreview(p.foto || null);
  $('btnCancelarEdicao').classList.remove('hidden');
  trocarAba('cadastro'); window.scrollTo({ top: 0, behavior: 'smooth' });
}
$('btnCancelarEdicao').addEventListener('click', () => { $('formCadastro').reset(); $('fId').value = ''; $('btnCancelarEdicao').classList.add('hidden'); limparFotoForm(); });
async function excluirProduto(id){
  const p = produtos.find(x => x.id === id); if(!p) return;
  if(!confirm('Excluir "' + p.nome + '" do estoque? Essa ação não tem volta (o histórico dele também sai).')) return;
  try{
    await rpc('excluir_produto', { p_id: id });
    await recarregarTudo();
    toast('Produto excluído.');
  }catch(err){ showError(msgErro(err)); }
}
async function pecaPronta(pedidoId){
  try{
    const r = await rpc('peca_pronta', { p_pedido: pedidoId });
    await recarregarTudo();
    toast('✅ ' + r.qtd + ' un de "' + (r.produto ? r.produto.nome : 'produto') + '" entraram no estoque.');
  }catch(err){ showError(msgErro(err)); }
}

/* ---------- Etiqueta 50×30 mm (Nelko PM260) ---------- */
/* Geração 100% local com a biblioteca qr.js. A imagem sai em 788×472 px
   (2× de 394×236 px @203 dpi), preto no branco, QR desenhado módulo a módulo
   sem suavização — pronta pra compartilhar com o app da Nelko (Bluetooth). */
function criarQr(texto){
  if(typeof qrcode !== 'function') throw new Error('qr.js não carregou');
  const qr = qrcode(0, 'M');
  qr.addData(String(texto));
  qr.make();
  return qr;
}
function gerarQrSvg(texto){
  const qr = criarQr(texto);
  return qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
}
function desenharQrCanvas(ctx, texto, x, y, tamanho){
  const qr = criarQr(texto);
  const n = qr.getModuleCount();
  const quiet = 4;
  const total = n + quiet * 2;
  const cell = Math.max(1, Math.floor(tamanho / total));
  const real = cell * total;
  ctx.fillStyle = '#fff'; ctx.fillRect(x, y, real, real);
  ctx.fillStyle = '#000';
  for(let rI = 0; rI < n; rI++){
    for(let cI = 0; cI < n; cI++){
      if(qr.isDark(rI, cI)) ctx.fillRect(x + (cI + quiet) * cell, y + (rI + quiet) * cell, cell, cell);
    }
  }
  return real;
}
function quebrarTexto(ctx, texto, larguraMax, maxLinhas){
  const palavras = String(texto || '').split(/\s+/).filter(Boolean);
  const linhas = [];
  let atual = '';
  for(const p of palavras){
    const teste = atual ? atual + ' ' + p : p;
    if(ctx.measureText(teste).width <= larguraMax || !atual){ atual = teste; }
    else { linhas.push(atual); atual = p; if(linhas.length === maxLinhas) break; }
  }
  if(atual && linhas.length < maxLinhas) linhas.push(atual);
  if(linhas.length === maxLinhas){
    let ultima = linhas[maxLinhas - 1];
    while(ultima.length > 3 && ctx.measureText(ultima + '…').width > larguraMax) ultima = ultima.slice(0, -1);
    if(ctx.measureText(ultima).width > larguraMax || palavras.join(' ').length > linhas.join(' ').length)
      linhas[maxLinhas - 1] = ultima.replace(/\s*\S*$/, '') + '…';
  }
  return linhas;
}
function desenharEtiqueta(p){
  const cv = $('etiquetaCanvas');
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height; // 788×472
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';
  const margem = 26;
  let qrOk = true, qrSize = 0;
  try{ qrSize = desenharQrCanvas(ctx, p.codigo, margem, margem, H - margem * 2); }
  catch(e){ qrOk = false; }
  $('qrAviso').classList.toggle('hidden', qrOk);
  const x0 = margem + (qrOk ? qrSize : 0) + 24;
  const largura = W - x0 - margem;
  let y = margem + 6;
  // código — a maior fonte que couber
  let fs = 128;
  ctx.textBaseline = 'top';
  do { ctx.font = '900 ' + fs + 'px Arial, Helvetica, sans-serif'; fs -= 6; }
  while(ctx.measureText(p.codigo).width > largura && fs > 30);
  ctx.fillText(p.codigo, x0, y);
  y += fs * 1.08 + 14;
  // nome — até 2 linhas
  ctx.font = '700 47px Arial, Helvetica, sans-serif';
  const linhasNome = quebrarTexto(ctx, p.nome, largura, 2);
  for(const l of linhasNome){ ctx.fillText(l, x0, y); y += 56; }
  y += 4;
  // descrição resumida — até 3 linhas, se couber
  ctx.font = '400 31px Arial, Helvetica, sans-serif';
  const linhasDesc = quebrarTexto(ctx, p.descricao, largura, 3);
  for(const l of linhasDesc){
    if(y + 38 > H - margem - 44) break;
    ctx.fillText(l, x0, y); y += 38;
  }
  // marca: nome da empresa
  const empresa = (situacao && situacao.empresa && situacao.empresa.nome_empresa) || 'ESTOQUE FÁCIL';
  ctx.font = '800 30px Arial, Helvetica, sans-serif';
  ctx.fillText(quebrarTexto(ctx, empresa.toUpperCase(), largura, 1)[0] || '', x0, H - margem - 36);
}
function mostrarEtiqueta(p){
  etiquetaProduto = p;
  $('etiquetaBox').classList.remove('hidden');
  try{ desenharEtiqueta(p); }catch(e){ $('qrAviso').classList.remove('hidden'); }
  $('etiquetaBox').scrollIntoView({ behavior: 'smooth' });
}
function verEtiqueta(id){
  trocarAba('cadastro');
  const p = produtos.find(x => x.id === id);
  if(p) mostrarEtiqueta(p);
}
function blobEtiqueta(){
  return new Promise(res => $('etiquetaCanvas').toBlob(res, 'image/png'));
}
$('btnBaixarEtiqueta').addEventListener('click', async () => {
  if(!etiquetaProduto) return;
  const blob = await blobEtiqueta(); if(!blob) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'etiqueta-' + etiquetaProduto.codigo + '-50x30.png';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('⬇️ Imagem da etiqueta baixada (50×30 mm).');
});
$('btnCompartilharEtiqueta').addEventListener('click', async () => {
  if(!etiquetaProduto) return;
  const blob = await blobEtiqueta(); if(!blob) return;
  const nome = 'etiqueta-' + etiquetaProduto.codigo + '-50x30.png';
  const file = new File([blob], nome, { type: 'image/png' });
  if(navigator.canShare && navigator.canShare({ files: [file] })){
    try{ await navigator.share({ files: [file], title: 'Etiqueta ' + etiquetaProduto.codigo }); return; }
    catch(e){ if(e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('⬇️ Imagem baixada. Abra o app da Nelko e importe a imagem para imprimir.');
});
$('btnImprimir').addEventListener('click', () => {
  const p = etiquetaProduto; if(!p) return;
  let qrSvg = '';
  try{ qrSvg = gerarQrSvg(p.codigo); }catch(e){ qrSvg = ''; }
  const empresa = (situacao && situacao.empresa && situacao.empresa.nome_empresa) || 'ESTOQUE FÁCIL';
  $('printArea').innerHTML = `<div class="etiqueta etiqueta-print"><div class="etiqueta-qr">${qrSvg}</div><div class="etiqueta-info"><div class="etiqueta-codigo">${esc(p.codigo)}</div><div class="etiqueta-nome">${esc(p.nome)}</div><div class="etiqueta-marca">${esc(empresa.toUpperCase())}</div></div></div>`;
  window.print();
});

/* ---------- Tirar / Colocar ---------- */
function setMovTipo(tipo){
  movTipo = tipo;
  $('btnSaida').classList.toggle('active', tipo === 'saida');
  $('btnEntrada').classList.toggle('active', tipo === 'entrada');
  validarMovimento();
}
$('btnSaida').addEventListener('click', () => setMovTipo('saida'));
$('btnEntrada').addEventListener('click', () => setMovTipo('entrada'));
function selecionarProdutoMov(p){
  movProdutoId = p.id;
  const box = $('movProduto');
  box.classList.remove('hidden');
  box.innerHTML = `<div class="nome">${esc(p.codigo)} — ${esc(p.nome)}</div><div>Estoque atual: <strong>${p.qtd} ${esc(p.unidade || 'un')}</strong> · Mín: ${p.minimo} · Máx: ${p.maximo}</div>`;
  validarMovimento();
}
function buscarPorCodigo(codigo){
  const p = produtos.find(x => x.codigo.toLowerCase() === String(codigo).trim().toLowerCase());
  if(!p){
    movProdutoId = null; $('movProduto').classList.add('hidden');
    $('movAviso').textContent = '⚠️ Nenhum produto com o código "' + codigo + '". Confira a etiqueta ou cadastre o produto.';
    $('movAviso').classList.remove('hidden'); $('btnConfirmarMov').disabled = true;
    $('movPreview').classList.add('hidden');
    return;
  }
  $('movAviso').classList.add('hidden');
  selecionarProdutoMov(p);
}
$('btnBuscarCodigo').addEventListener('click', () => buscarPorCodigo($('movCodigo').value));
$('movCodigo').addEventListener('change', () => buscarPorCodigo($('movCodigo').value));
document.querySelectorAll('.qty-btn').forEach(b => b.addEventListener('click', () => {
  const v = Math.max(1, (parseInt($('movQtd').value, 10) || 1) + parseInt(b.dataset.delta, 10));
  $('movQtd').value = v; validarMovimento();
}));
$('movQtd').addEventListener('input', validarMovimento);
function validarMovimento(){
  const aviso = $('movAviso');
  const qtd = parseInt($('movQtd').value, 10);
  const p = produtos.find(x => x.id === movProdutoId);
  const btn = $('btnConfirmarMov');
  const preview = $('movPreview');
  btn.classList.toggle('saida', movTipo === 'saida');
  btn.classList.toggle('entrada', movTipo === 'entrada');
  let problema = '';
  if(!p) problema = 'Primeiro escolha o produto (digite o código ou leia o QR).';
  else if(isNaN(qtd) || qtd < 1) problema = 'A quantidade precisa ser de 1 para cima.';
  else if(movTipo === 'saida' && qtd > p.qtd) problema = '⚠️ Não dá para tirar ' + qtd + ' — só há ' + p.qtd + ' em estoque. Confira a quantidade.';
  aviso.textContent = problema; aviso.classList.toggle('hidden', !problema);
  btn.disabled = !!problema;
  if(p && !problema){
    const novo = movTipo === 'saida' ? p.qtd - qtd : p.qtd + qtd;
    const un = p.unidade || 'un';
    preview.textContent = p.qtd + ' ' + (movTipo === 'saida' ? '−' : '+') + ' ' + qtd + ' = ' + novo + ' ' + un + ' em estoque';
    preview.classList.remove('hidden');
    btn.textContent = movTipo === 'saida' ? '✅ CONFIRMAR SAÍDA DE ' + qtd + ' ' + un.toUpperCase() : '✅ CONFIRMAR ENTRADA DE ' + qtd + ' ' + un.toUpperCase();
  } else {
    preview.classList.add('hidden');
    btn.textContent = '✅ CONFIRMAR';
  }
}
$('btnConfirmarMov').addEventListener('click', async () => {
  const p = produtos.find(x => x.id === movProdutoId); if(!p) return;
  const qtd = parseInt($('movQtd').value, 10);
  const btn = $('btnConfirmarMov'); btn.disabled = true;
  try{
    const r = await rpc('movimentar', { p_codigo: p.codigo, p_tipo: movTipo, p_qtd: qtd });
    ultimoMovimentoFeito = { id: r.movimento_id, texto: 'Última movimentação: ' + (movTipo === 'saida' ? 'SAÍDA' : 'ENTRADA') + ' de ' + qtd + ' ' + (p.unidade || 'un') + ' de "' + p.nome + '".' };
    $('desfazerInfo').textContent = ultimoMovimentoFeito.texto;
    $('desfazerBox').classList.remove('hidden');
    await recarregarTudo();
    const atualizado = produtos.find(x => x.id === p.id);
    if(atualizado) selecionarProdutoMov(atualizado);
    toast(movTipo === 'saida' ? '📤 Saída registrada: ' + qtd + ' un de "' + p.nome + '". Estoque agora: ' + (atualizado ? atualizado.qtd : '') + '.' :
                                '📥 Entrada registrada: ' + qtd + ' un de "' + p.nome + '". Estoque agora: ' + (atualizado ? atualizado.qtd : '') + '.');
    if(r.pedido_gerado) toast('🏭 Pedido de estoque gerado na aba Pedidos: fabricar ' + r.qtd_pedido + ' un de "' + p.nome + '".', 4200);
  }catch(err){
    $('movAviso').textContent = '⚠️ ' + msgErro(err); $('movAviso').classList.remove('hidden');
  }finally{ validarMovimento(); }
});
$('btnDesfazer').addEventListener('click', async () => {
  if(!ultimoMovimentoFeito) return;
  try{
    const r = await rpc('desfazer_movimento', { p_movimento: ultimoMovimentoFeito.id });
    ultimoMovimentoFeito = null;
    $('desfazerBox').classList.add('hidden');
    await recarregarTudo();
    if(r.produto){
      const p = produtos.find(x => x.id === r.produto.id);
      if(p) selecionarProdutoMov(p);
      toast('↩️ Movimentação desfeita. Estoque de "' + r.produto.nome + '" agora: ' + r.produto.qtd + '.');
    }
  }catch(err){ toast('⚠️ ' + msgErro(err), 3600); }
});

/* QR (câmera) — falha cai para o código manual */
$('btnModoCodigo').addEventListener('click', () => setModoMov('codigo'));
$('btnModoQr').addEventListener('click', () => setModoMov('qr'));
function setModoMov(modo){
  $('btnModoCodigo').classList.toggle('active', modo === 'codigo');
  $('btnModoQr').classList.toggle('active', modo === 'qr');
  $('modoCodigo').classList.toggle('hidden', modo !== 'codigo');
  $('modoQr').classList.toggle('hidden', modo !== 'qr');
  if(modo === 'qr') iniciarQr(); else pararQr();
}
function iniciarQr(){
  const erro = $('qrErro'); erro.classList.add('hidden');
  if(!window.Html5Qrcode){
    erro.textContent = '⚠️ A câmera/leitor de QR não carregou (sem internet?). Use a opção "Digitar código" — funciona do mesmo jeito.';
    erro.classList.remove('hidden'); return;
  }
  pararQr();
  html5Qr = new Html5Qrcode('qrReader');
  html5Qr.start({ facingMode: 'environment' }, { fps: 10, qrbox: 220 },
    decoded => { pararQr(); $('movCodigo').value = decoded; buscarPorCodigo(decoded); toast('📷 Código lido: ' + decoded); },
    () => {}
  ).then(() => { $('btnPararQr').classList.remove('hidden'); })
   .catch(err => {
     erro.textContent = '⚠️ Não consegui abrir a câmera (' + err + '). Use a opção "Digitar código".';
     erro.classList.remove('hidden');
   });
}
function pararQr(){
  if(html5Qr){ html5Qr.stop().then(() => html5Qr.clear()).catch(() => {}); html5Qr = null; }
  $('btnPararQr').classList.add('hidden');
}
$('btnPararQr').addEventListener('click', pararQr);

/* ---------- Backup ---------- */
$('btnExportar').addEventListener('click', async () => {
  try{
    const dados = await rpc('exportar_dados');
    const blob = new Blob([JSON.stringify(dados, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'estoque-facil-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click(); URL.revokeObjectURL(a.href);
    $('backupMsg').textContent = '✅ Backup exportado com ' + produtos.length + ' produto(s).';
  }catch(err){ $('backupMsg').textContent = '❌ ' + msgErro(err); }
});
$('btnExportarTexto').addEventListener('click', async () => {
  try{
    const dados = await rpc('exportar_dados');
    const t = $('exportTexto'); t.value = JSON.stringify(dados, null, 2); t.classList.remove('hidden'); t.select();
    $('backupMsg').textContent = 'Texto do backup pronto para copiar (' + produtos.length + ' produto(s)).';
  }catch(err){ $('backupMsg').textContent = '❌ ' + msgErro(err); }
});
async function importarDados(texto){
  const msg = $('backupMsg');
  let parsed;
  try{ parsed = JSON.parse(texto); }
  catch(e){ msg.textContent = '❌ Importação cancelada: o arquivo/texto não é um backup válido (erro: ' + e.message + '). Nada foi alterado.'; return; }
  if(!parsed || !Array.isArray(parsed.produtos) || !parsed.produtos.every(p => p && p.codigo && p.nome && typeof p.qtd === 'number')){
    msg.textContent = '❌ Importação cancelada: faltam dados de produtos no backup (código, nome ou quantidade). Nada foi alterado.'; return;
  }
  const antes = produtos.length, depois = parsed.produtos.length;
  if(!confirm('Importar backup com ' + depois + ' produto(s)? Isso SUBSTITUI os ' + antes + ' produto(s) atuais da sua empresa.')){
    msg.textContent = 'Importação cancelada por você. Nada foi alterado.'; return;
  }
  try{
    const r = await rpc('importar_backup', { p_dados: parsed });
    await recarregarTudo();
    msg.textContent = '✅ Backup importado: de ' + r.antes + ' para ' + r.depois + ' produto(s).';
  }catch(err){ msg.textContent = '❌ ' + msgErro(err); }
}
$('fileImport').addEventListener('change', e => {
  const f = e.target.files[0]; if(!f) return;
  const r = new FileReader();
  r.onload = () => importarDados(String(r.result));
  r.onerror = () => { $('backupMsg').textContent = '❌ Não consegui ler o arquivo. Nada foi alterado.'; };
  r.readAsText(f); e.target.value = '';
});
$('btnImportarTexto').addEventListener('click', () => {
  const t = $('importTexto').value.trim();
  if(!t){ $('backupMsg').textContent = 'Cole o texto do backup na caixa antes de importar.'; return; }
  importarDados(t);
});

/* ---------- Ações das listas / navegação ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]');
  if(!b) return;
  const { action, id } = b.dataset;
  if(action === 'editar') editarProduto(id);
  else if(action === 'etiqueta') verEtiqueta(id);
  else if(action === 'excluir') excluirProduto(id);
  else if(action === 'peca-pronta') pecaPronta(id);
  else if(action === 'ver-produto') verProdutoEstoque(b.dataset.codigo);
  else if(action === 'dispensar-aviso') dispensarAviso(id);
  else if(action === 'remover-colaborador') removerColaborador(id);
  else if(action === 'senha-colaborador') trocarSenhaColaborador(id);
});
document.addEventListener('click', e => {
  const g = e.target.closest('[data-goto]');
  if(g) trocarAba(g.dataset.goto);
});
function trocarAba(nome){
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === nome));
  document.querySelectorAll('.tab-page').forEach(s => s.classList.toggle('active', s.id === 'tab-' + nome));
  if(nome !== 'mover') pararQr();
  if(nome === 'relatorio') carregarRelatorio().catch(() => {});
  if(nome === 'colaboradores') carregarColaboradores().catch(() => {});
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => trocarAba(b.dataset.tab)));
$('busca').addEventListener('input', renderEstoque);
document.querySelectorAll('.chip').forEach(c => c.addEventListener('click', () => {
  document.querySelectorAll('.chip').forEach(x => x.classList.remove('active'));
  c.classList.add('active'); filtroAtual = c.dataset.filter; renderEstoque();
}));

/* ---------- Renovação ---------- */
async function carregarRenovacao(){
  try{
    const info = await rpc('renovacao_info');
    if(!info.precisa){ rotear(); return; }
    $('renovValor').innerHTML = fmtBRL(info.valor) + '<span style="font-size:1rem">/mês</span>';
    const aviso = $('renovAviso');
    const cob = info.cobranca;
    if(!info.gateway_configurado){
      $('renovCarregando').textContent = 'A cobrança automática está sendo configurada. Fale com o suporte para liberar seu acesso.';
      $('renovCopiaCola').classList.add('hidden'); $('pixQrCanvas').classList.add('hidden');
      aviso.classList.add('hidden');
      return;
    }
    if(info.sem_documento){
      aviso.textContent = '⚠️ Falta o CNPJ/CPF no seu cadastro para gerar o Pix. Fale com o suporte.';
      aviso.classList.remove('hidden');
    } else aviso.classList.add('hidden');
    if(cob && cob.pix_payload){
      $('renovCarregando').classList.add('hidden');
      try{
        const cv = $('pixQrCanvas');
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
        desenharQrCanvas(ctx, cob.pix_payload, 0, 0, cv.width);
        cv.classList.remove('hidden');
      }catch(e){ $('pixQrCanvas').classList.add('hidden'); }
      $('pixPayload').textContent = cob.pix_payload;
      $('renovCopiaCola').classList.remove('hidden');
      const link = $('pixFaturaLink');
      if(cob.fatura_url){ link.href = cob.fatura_url; link.classList.remove('hidden'); }
      else link.classList.add('hidden');
    } else {
      $('renovCarregando').textContent = 'Gerando seu Pix… ele aparece aqui em instantes. Toque em "Recarregar".';
      $('renovCarregando').classList.remove('hidden');
      $('renovCopiaCola').classList.add('hidden'); $('pixQrCanvas').classList.add('hidden');
    }
  }catch(err){ showError(msgErro(err)); }
}
$('btnRecarregarRenov').addEventListener('click', carregarRenovacao);
$('btnCopiarPix').addEventListener('click', async () => {
  const txt = $('pixPayload').textContent;
  try{ await navigator.clipboard.writeText(txt); toast('📋 Código Pix copiado.'); }
  catch(e){
    const ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta);
    ta.select(); document.execCommand('copy'); ta.remove(); toast('📋 Código Pix copiado.');
  }
});
$('btnJaPaguei').addEventListener('click', async () => {
  try{
    await rpc('reconciliarcobrancas');
    toast('🔎 Conferindo seu pagamento…');
    await new Promise(r => setTimeout(r, 2500));
    await rpc('reconciliarcobrancas');
    situacao = await rpc('minha_situacao');
    const est = situacao.assinatura ? situacao.assinatura.estado : '';
    if(est === 'ativa' || est === 'trial'){ toast('✅ Pagamento confirmado! Acesso liberado.'); rotear(); }
    else { toast('Ainda não apareceu a confirmação. Se você acabou de pagar, aguarde um instante e toque de novo.', 4200); carregarRenovacao(); }
  }catch(err){ showError(msgErro(err)); }
});

/* ---------- Painel de gestão ---------- */
function pillEstado(estado){
  return '<span class="status-pill ' + esc(estado) + '">' + esc(estado).toUpperCase() + '</span>';
}
async function carregarAdmin(){
  try{
    const r = await rpc('admin_resumo');
    $('admTotal').textContent = r.contadores.total;
    $('admTrial').textContent = r.contadores.trial;
    $('admAtivas').textContent = r.contadores.ativas;
    $('admPendentes').textContent = r.contadores.pendentes;
    $('admPausadas').textContent = r.contadores.pausadas;
    $('admPreco').value = Number(r.preco_mensal).toFixed(2);
    $('admGatewayStatus').textContent = r.gateway.configurado
      ? '✅ Configurado (chave termina em ' + esc(r.gateway.ultimos4 || '····') + ')'
      : '❌ Não configurado — cole a chave de produção abaixo';
    const pend = $('admListaPendentes');
    if(!r.pendentes.length) pend.innerHTML = '<p class="hint">Nenhum cadastro aguardando. 🎉</p>';
    else pend.innerHTML = r.pendentes.map(e => `
      <div class="produto">
        <div class="top"><span class="nome">${esc(e.nome_empresa)}</span><span>${pillEstado('pendente')}</span></div>
        <div class="meta">${esc(e.responsavel || '')} · ${esc(e.email || '')}${e.whatsapp ? ' · 📱 ' + esc(e.whatsapp) : ''}${e.documento ? ' · Doc: ' + esc(e.documento) : ''}<br>Cadastro de ${fmtData(e.criado_em)}</div>
        <div class="acoes">
          <button class="btn confirm" style="width:auto;padding:10px 14px;font-size:.95rem" data-adm="aprovar" data-id="${e.id}">✅ Aprovar (30 dias grátis)</button>
          <button class="btn" data-adm="recusar" data-id="${e.id}">Recusar</button>
        </div>
      </div>`).join('');
    $('admListaEmpresas').innerHTML = !r.empresas.length ? '<p class="hint">Nenhuma empresa cadastrada ainda.</p>' : `
      <table class="lista"><thead><tr><th>Empresa</th><th>Status</th><th>Validade</th><th>Ações</th></tr></thead><tbody>
      ${r.empresas.map(e => `<tr>
        <td><strong>${esc(e.nome_empresa)}</strong><br><small>${esc(e.responsavel || '')} · ${esc(e.email || '')}<br>${e.total_produtos} produto(s) · desde ${fmtData(e.criado_em)}</small></td>
        <td>${pillEstado(e.status_cadastro === 'aprovada' ? e.estado : e.status_cadastro)}</td>
        <td><small>${e.estado === 'trial' ? 'Teste até ' + fmtData(e.trial_fim) : (e.proximo_vencimento ? 'Vence ' + fmtData(e.proximo_vencimento) : '—')}${e.liberado_ate ? '<br>Liberado até ' + fmtData(e.liberado_ate) : ''}</small></td>
        <td><div class="admin-acoes">
          <button class="btn" data-adm="liberar" data-id="${e.id}">Liberar 30d</button>
          <button class="btn" data-adm="bloquear" data-id="${e.id}">Bloquear</button>
          <button class="btn" data-adm="catalogo" data-id="${e.id}">Importar 56 produtos</button>
        </div></td></tr>`).join('')}
      </tbody></table>`;
  }catch(err){ showError(msgErro(err)); }
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-adm]');
  if(!b) return;
  const { adm, id } = b.dataset;
  try{
    if(adm === 'aprovar'){ await rpc('aprovar_empresa', { p_empresa: id }); toast('✅ Empresa aprovada — teste de 30 dias iniciado.'); }
    else if(adm === 'recusar'){ if(!confirm('Recusar este cadastro?')) return; await rpc('recusar_empresa', { p_empresa: id }); toast('Cadastro recusado.'); }
    else if(adm === 'liberar'){ await rpc('liberar_empresa', { p_empresa: id, p_dias: 30 }); toast('✅ Empresa liberada por 30 dias.'); }
    else if(adm === 'bloquear'){ if(!confirm('Bloquear o acesso desta empresa? Os dados ficam guardados.')) return; await rpc('bloquear_empresa', { p_empresa: id }); toast('Empresa bloqueada.'); }
    else if(adm === 'catalogo'){
      const r = await rpc('importar_catalogo', { p_empresa: id });
      toast(r.inseridos > 0 ? '✅ ' + r.inseridos + ' produtos padrão importados.' : 'Os produtos padrão já estavam importados.');
    }
    carregarAdmin();
  }catch(err){ showError(msgErro(err)); }
});
$('btnSalvarPreco').addEventListener('click', async () => {
  const v = parseFloat(String($('admPreco').value).replace(',', '.'));
  if(isNaN(v) || v <= 0){ $('admPrecoMsg').textContent = '⚠️ Informe um valor válido.'; return; }
  try{
    await rpc('admin_salvar_preco', { p_preco: v });
    $('admPrecoMsg').textContent = '✅ Preço salvo: ' + fmtBRL(v) + '/mês.';
  }catch(err){ $('admPrecoMsg').textContent = '❌ ' + msgErro(err); }
});
$('btnSalvarAsaas').addEventListener('click', async () => {
  const chave = $('admAsaasChave').value.trim();
  if(!chave){ $('admAsaasMsg').textContent = 'Cole a chave de API de produção do Asaas antes de salvar.'; return; }
  try{
    const st = await rpc('admin_salvar_asaas', { p_chave: chave });
    $('admAsaasChave').value = '';
    $('admAsaasMsg').textContent = st.configurado ? '✅ Chave salva no servidor (termina em ' + (st.ultimos4 || '····') + ').' : 'A chave não foi aceita.';
    carregarAdmin();
  }catch(err){ $('admAsaasMsg').textContent = '❌ ' + msgErro(err); }
});
$('btnReconciliar').addEventListener('click', async () => {
  try{
    await rpc('reconciliarcobrancas');
    $('admAsaasMsg').textContent = '✅ Conferência disparada. As confirmações entram em instantes.';
    setTimeout(carregarAdmin, 3000);
  }catch(err){ $('admAsaasMsg').textContent = '❌ ' + msgErro(err); }
});

/* ---------- PWA ---------- */
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); deferredInstall = e;
  if($('tela-app').classList.contains('active')) $('installBanner').classList.remove('hidden');
});
$('installBtn').addEventListener('click', async () => {
  if(deferredInstall){ deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $('installBanner').classList.add('hidden'); }
  else $('installHint').classList.remove('hidden');
});
$('installDismiss').addEventListener('click', () => $('installBanner').classList.add('hidden'));
if('serviceWorker' in navigator){ navigator.serviceWorker.register('sw.js').catch(() => {}); }

/* ---------- início ---------- */
carregarSessao();
if(sessao){ rotear(); }
else { mostrarTela('tela-login'); verificarSetup(); }

/* ================= CHAT DE SUPORTE (Caju) =================
   Atendimento 100% automático e determinístico: regras e fluxos locais,
   sem nenhuma chamada externa. Só responde o que o sistema faz de verdade;
   o que não estiver coberto, encaminha pro suporte humano.
   O bloco entre CHAT-PURO-INICIO e CHAT-PURO-FIM é lógica pura (sem DOM),
   pra poder ser testado fora do navegador. */
/* CHAT-PURO-INICIO */
const CHAT_WHATS = "(15) 98807-9550";
const CHAT_WHATS_LINK = "https://wa.me/5515988079550";
const CHAT_EMAIL = "contato@powerwattsoficial.com";
const CHAT_ACAO_WHATS = [{ rotulo: "📲 Chamar no WhatsApp", href: CHAT_WHATS_LINK, classe: "" }];
const CHAT_ACAO_HUMANO = [
  { rotulo: "📲 Chamar no WhatsApp", href: CHAT_WHATS_LINK, classe: "" },
  { rotulo: "✉️ Enviar e-mail", href: "mailto:" + CHAT_EMAIL, classe: "email" }
];
const CHAT_SAUDACAO = "Oi! Eu sou o Caju, do suporte do Estoque Fácil. 😊\nPosso te ajudar com cadastro, teste grátis, produtos, etiquetas, entradas e saídas, relatórios e muito mais.\nToque num assunto aqui embaixo ou escreva sua dúvida que eu te respondo na hora.";
const CHAT_TOPICOS = [
  { id: "cadastro", rotulo: "📝 Cadastro e aprovação",
    chaves: ["cadastro", "cadastrar", "criar conta", "nova conta", "nova empresa", "aprovacao", "aprovado", "aprovarem", "analise", "comecar", "registrar empresa", "quanto demora"],
    resposta: "Funciona assim: na tela de entrada, toque em “Criar conta da empresa” e preencha os dados da empresa e do responsável.\nDepois o cadastro passa por uma aprovação rápida da nossa equipe — é só aguardar.\nQuando for aprovado, entre com seu e-mail e senha: é aí que começam os seus 30 dias grátis. 🎁" },
  { id: "assinatura", rotulo: "🎁 Teste grátis e assinatura",
    chaves: ["teste", "gratis", "30 dias", "assinatura", "assinar", "preco", "quanto custa", "valor", "mensalidade", "29", "pagar", "pagamento", "pix", "asaas", "renovar", "renovacao", "venceu", "vencimento", "vencida", "pausado", "pausada", "bloqueado", "bloqueada", "fatura", "cobranca", "automatico"],
    resposta: "Você tem 30 dias grátis pra testar tudo, sem pagar nada. 🎁\nDepois, a assinatura é R$ 29,90/mês, no Pix automático.\nQuando o teste termina (ou a assinatura vence), aparece a tela de renovação com o QR Code do Pix e o código copia e cola — pagou, o acesso libera sozinho em poucos minutos.\nE pode ficar tranquilo: se ficar um tempo sem pagar, seus dados NÃO são apagados. O acesso só pausa até a renovação. 🙂" },
  { id: "produto", rotulo: "📦 Cadastrar produto",
    chaves: ["cadastrar produto", "novo produto", "produto novo", "adicionar produto", "produto", "produtos", "codigo", "foto", "minimo", "maximo", "editar", "excluir produto", "apagar produto", "unidade", "descricao"],
    resposta: "É pela aba “➕ Cadastro”: preencha o código (ex.: A01), o nome, a descrição, a unidade, a quantidade atual e o estoque mínimo e máximo.\nSe quiser, dá pra colocar uma foto do produto — tirada na hora ou da galeria. Depois é só salvar.\nPra corrigir ou apagar um produto, abra a aba “📋 Estoque”, ache o produto e toque nele pra editar." },
  { id: "etiqueta", rotulo: "🏷️ Etiqueta e QR Code",
    chaves: ["etiqueta", "etiquetas", "imprimir", "impressora", "nelko", "pm260", "qr", "codigo de barras", "baixar imagem", "png", "50x30", "50 por 30"],
    resposta: "Ao salvar um produto, o sistema gera a etiqueta de 50×30 mm com o QR Code e o código bem grande.\nVocê pode: 📲 enviar a imagem direto pro app da impressora Nelko (PM260), ⬇️ baixar a imagem em PNG, ou 🖨️ imprimir pelo navegador.\nA etiqueta aparece na aba “➕ Cadastro”, logo depois de salvar o produto." },
  { id: "mover", rotulo: "🔄 Entrada e saída (QR)",
    chaves: ["entrada", "saida", "tirar", "colocar", "movimentar", "movimentacao", "ler qr", "qr code", "dar saida", "camera", "escanear", "desfazer", "dar baixa", "baixar estoque", "vendi", "vendeu", "chegou mercadoria"],
    resposta: "É na aba “🔄 Tirar/Colocar”: escolha TIRAR (saída) ou COLOCAR (entrada), digite o código da etiqueta ou toque em “📷 Ler QR Code” pra ler com a câmera do celular.\nConfira a prévia do saldo e toque em confirmar.\nErrou a quantidade? Logo depois dá pra tocar em “↩️ Desfazer última movimentação” que volta tudo como estava." },
  { id: "reposicao", rotulo: "🔔 Estoque mínimo e reposição",
    chaves: ["reposicao", "repor", "pedido", "pedidos", "faltando", "acabou", "alerta", "peca pronta", "producao", "produzir", "fabricar", "comprar mais"],
    resposta: "Quando a quantidade de um produto bate no mínimo que você cadastrou, o sistema monta sozinho o pedido de reposição na aba “🏭 Pedidos” — a quantidade é o máximo menos o estoque atual.\nQuando a peça ficar pronta, toque em “Peça pronta” no pedido que o estoque é atualizado na hora.\nAssim você não precisa ficar conferindo produto por produto. 😉" },
  { id: "avisos", rotulo: "⏰ Produto parado (Avisos)",
    chaves: ["avisos", "aviso", "parado", "parados", "parada", "90 dias", "encalhado", "encalhada", "nao vende", "sem saida", "promocao", "dispensar"],
    resposta: "Na aba “🔔 Avisos”, o sistema mostra os produtos sem nenhuma saída há mais de 90 dias — produto parado é dinheiro parado. 💸\nA sugestão é fazer uma promoção, retrabalhar o item ou parar de manter ele em estoque.\nJá resolveu? Toque em “Dispensar aviso” que ele some e só volta depois de mais 30 dias.\nNa aba “🏷️ Promoção” você também acompanha o que está parado há mais de 30 dias." },
  { id: "relatorio", rotulo: "📊 Relatório do mês",
    chaves: ["relatorio", "relatorios", "resumo do mes", "mensal", "quanto vendeu", "mais saiu", "mais sairam", "sairam", "campeoes", "movimento do mes", "ver o mes"],
    resposta: "Na aba “📊 Relatório” você vê o mês inteiro: total de entradas, de saídas e de peças produzidas, os 10 produtos que mais saíram e os que não tiveram nenhuma movimentação.\nDá pra olhar os meses anteriores com os botões “◀ Anterior” e “Seguinte ▶”." },
  { id: "colaboradores", rotulo: "👥 Colaboradores",
    chaves: ["colaborador", "colaboradores", "funcionario", "funcionarios", "meu funcionario", "equipe", "usuario", "usuarios", "adicionar pessoa", "convidar", "limite de usuarios", "empregado", "ajudante"],
    resposta: "O dono da empresa pode cadastrar até 5 usuários no total (ele + 4 colaboradores), na aba “👥 Colaboradores” — é só nome, e-mail e senha.\nO colaborador entra pela mesma tela de login e mexe no estoque normalmente; só não vê a aba Colaboradores nem a gestão da conta.\nNa mesma aba, o dono troca a senha de um colaborador ou remove o acesso dele na hora." },
  { id: "senha", rotulo: "🔑 Esqueci minha senha",
    chaves: ["senha", "esqueci", "recuperar", "nao consigo entrar", "nao entra", "login", "acesso negado", "trocou de aparelho", "trocar de celular", "perdi o acesso"],
    resposta: "Se você é colaborador, quem troca a sua senha é o dono da empresa, na aba “👥 Colaboradores” — pede pra ele que é rapidinho.\nSe você é o dono e não consegue entrar, chama a gente no suporte que a gente resolve pra você.\nE um cuidado: nunca compartilhe sua senha com ninguém, tá? 🔒",
    acoes: CHAT_ACAO_WHATS },
  { id: "aparelhos", rotulo: "📱 Celular e computador",
    chaves: ["celular", "computador", "notebook", "tablet", "instalar", "aplicativo", "android", "iphone", "ios", "funciona", "aparelho", "tela inicial", "navegador"],
    resposta: "Funciona nos dois: é só abrir o endereço do sistema no navegador do celular ou do computador e entrar com seu e-mail e senha.\nNo celular, dá pra instalar como aplicativo: toque em “Instalar o app” quando o aviso aparecer, ou abra o menu do navegador e escolha “Adicionar à tela inicial”.\nSeus dados ficam salvos no servidor — você entra de qualquer aparelho e vê o mesmo estoque, sempre atualizado." },
  { id: "backup", rotulo: "💾 Backup dos dados",
    chaves: ["backup", "exportar", "importar", "copia de seguranca", "perder os dados", "perder dados", "salvar os dados", "seguranca dos dados"],
    resposta: "Na aba “➕ Cadastro”, lá embaixo, tem a área de backup: dá pra exportar tudo (em arquivo ou em texto) e importar de volta quando precisar.\nRecomendo exportar de vez em quando e guardar o arquivo num lugar seguro.\nMas pode ficar tranquilo: seus dados ficam salvos no servidor, mesmo se você trocar de celular. 🙂" },
  { id: "humano", rotulo: "🙋 Falar com uma pessoa",
    chaves: ["humano", "pessoa", "atendente", "suporte", "ajuda", "telefone", "whatsapp", "email", "e-mail", "contato", "falar com", "problema", "erro", "bug", "travou", "nao funciona", "reclamacao"],
    resposta: "Claro! Se preferir falar com uma pessoa da nossa equipe, chama no WhatsApp " + CHAT_WHATS + " ou pelo e-mail " + CHAT_EMAIL + " — em dias úteis, das 8h às 17h30.\nConta pra gente o que está acontecendo que a gente te ajuda. 🙋",
    acoes: CHAT_ACAO_HUMANO }
];
const CHAT_FALLBACK = "Hmm, essa eu não sei te responder por aqui — e prefiro não chutar pra não te passar informação errada. 🙈\nDeixa eu te passar pro nosso suporte: chama no WhatsApp " + CHAT_WHATS + " ou pelo e-mail " + CHAT_EMAIL + " que uma pessoa da equipe te ajuda.\nOu, se preferir, toque num dos assuntos aqui embaixo que eu te explico na hora.";
function chatNormalizar(s){
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}
function chatResponder(texto){
  const t = " " + chatNormalizar(texto) + " ";
  if(!t.trim()) return null;
  if(/^( oi| ola| opa| ei| bom dia| boa tarde| boa noite| e ai) /.test(t) || t.trim() === "oi" || t.trim() === "ola")
    return { id: "saudacao", texto: CHAT_SAUDACAO };
  if(t.includes(" obrigado ") || t.includes(" obrigada ") || t.includes(" valeu "))
    return { id: "obrigado", texto: "Por nada! 😊 Se precisar de mais alguma coisa do estoque, é só chamar. Estou por aqui." };
  let melhor = null, melhorPontos = 0;
  for(const top of CHAT_TOPICOS){
    let pontos = 0;
    for(const chave of top.chaves){
      if(t.includes(" " + chave + " ") || t.includes(" " + chave)) pontos += chave.includes(" ") ? 2 : 1;
    }
    if(pontos > melhorPontos){ melhorPontos = pontos; melhor = top; }
  }
  if(melhor && melhorPontos > 0) return { id: melhor.id, texto: melhor.resposta, acoes: melhor.acoes || null };
  return { id: "fallback", texto: CHAT_FALLBACK, acoes: CHAT_ACAO_HUMANO };
}
function chatTopicoPorId(id){
  const top = CHAT_TOPICOS.find(x => x.id === id);
  return top ? { id: top.id, texto: top.resposta, acoes: top.acoes || null } : null;
}
/* CHAT-PURO-FIM */

/* ---------- interface do chat ---------- */
let chatIniciado = false;
let chatDigitandoEl = null;
function chatAddMsg(quem, texto, acoes){
  const box = $("chatMsgs");
  const div = document.createElement("div");
  div.className = "chat-msg " + quem;
  div.innerHTML = esc(texto).replace(/\n/g, "<br>");
  if(acoes && acoes.length){
    const linha = document.createElement("div");
    linha.className = "chat-acoes";
    for(const a of acoes){
      const link = document.createElement("a");
      link.href = a.href; link.textContent = a.rotulo;
      if(a.classe) link.className = a.classe;
      if(/^https?:/.test(a.href)){ link.target = "_blank"; link.rel = "noopener"; }
      linha.appendChild(link);
    }
    div.appendChild(linha);
  }
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
  return div;
}
function chatMostrarDigitando(){
  chatDigitandoEl = chatAddMsg("caju digitando", "Caju está digitando…");
}
function chatEsconderDigitando(){
  if(chatDigitandoEl){ chatDigitandoEl.remove(); chatDigitandoEl = null; }
}
function chatEntregar(resp){
  chatMostrarDigitando();
  setTimeout(() => { chatEsconderDigitando(); if(resp) chatAddMsg("caju", resp.texto, resp.acoes); }, 450);
}
function chatRenderChips(){
  const box = $("chatChips");
  box.innerHTML = "";
  for(const top of CHAT_TOPICOS){
    const b = document.createElement("button");
    b.type = "button"; b.className = "chat-chip"; b.textContent = top.rotulo;
    b.addEventListener("click", () => { chatAddMsg("eu", top.rotulo); chatEntregar(chatTopicoPorId(top.id)); });
    box.appendChild(b);
  }
}
function chatAbrir(){
  $("chatPanel").classList.remove("hidden");
  $("chatBtn").classList.add("hidden");
  if(!chatIniciado){
    chatIniciado = true;
    chatRenderChips();
    chatEntregar({ texto: CHAT_SAUDACAO });
  }
  setTimeout(() => { try{ $("chatInput").focus({ preventScroll: true }); }catch(e){} }, 60);
}
function chatFecharPanel(){
  $("chatPanel").classList.add("hidden");
  const telaApp = $("tela-app").classList.contains("active") || $("tela-renovacao").classList.contains("active");
  $("chatBtn").classList.toggle("hidden", !telaApp);
}
$("chatBtn").addEventListener("click", chatAbrir);
$("chatFechar").addEventListener("click", chatFecharPanel);
$("chatForm").addEventListener("submit", e => {
  e.preventDefault();
  const campo = $("chatInput");
  const texto = campo.value.trim();
  if(!texto) return;
  campo.value = "";
  chatAddMsg("eu", texto);
  chatEntregar(chatResponder(texto));
});
