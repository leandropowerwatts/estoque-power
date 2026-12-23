'use strict';
/* Estoque Power Watts — dados locais com chave principal + backup (skill browser_local_tool_data_safety) */
const KEY = 'pw_estoque_v1';
const KEY_BACKUP = 'pw_estoque_v1_backup';
const DIA = 24 * 60 * 60 * 1000;

let state = null;
let movTipo = 'saida';           // 'saida' | 'entrada'
let movProdutoId = null;
let filtroAtual = 'todos';
let html5Qr = null;
let deferredInstall = null;

/* ---------- utilidades ---------- */
const $ = id => document.getElementById(id);
const hojeISO = () => new Date().toISOString();
function esc(s){ return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function toast(msg, ms=2600){
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._h); toast._h = setTimeout(()=>t.classList.add('hidden'), ms);
}
function showError(msg){
  const bar = $('errorBar');
  if(!msg){ bar.classList.add('hidden'); bar.textContent=''; return; }
  bar.textContent = '⚠️ ' + msg; bar.classList.remove('hidden');
}

/* ---------- persistência (principal + backup, erro visível) ---------- */
function save(){
  try{
    const data = JSON.stringify(state);
    localStorage.setItem(KEY, data);
    localStorage.setItem(KEY_BACKUP, data);
    $('saveStatus').textContent = '✓ Salvo';
    $('saveStatus').classList.remove('fail');
    return true;
  }catch(e){
    $('saveStatus').textContent = '✗ ERRO AO SALVAR';
    $('saveStatus').classList.add('fail');
    showError('Não consegui salvar os dados neste aparelho (' + e.message + '). Exporte um backup na aba Cadastro e avise o responsável.');
    return false;
  }
}
function load(){
  for(const k of [KEY, KEY_BACKUP]){
    try{
      const raw = localStorage.getItem(k);
      if(raw){ const parsed = JSON.parse(raw); if(parsed && Array.isArray(parsed.produtos)) return parsed; }
    }catch(e){ /* tenta a próxima cópia */ }
  }
  return null;
}

/* ---------- dados iniciais (exemplos do Leandro testar) ---------- */
function seed(){
  const agora = Date.now();
  const mk = (codigo, nome, descricao, qtd, min, max, diasUltimoMov) => ({
    id: 'ex_' + codigo, codigo, nome, descricao, qtd, min, max, unidade: codigo === '003' ? 'un' : 'par', exemplo: true,
    criadoEm: new Date(agora - 40*DIA).toISOString(),
    movimentos: [{ id:'m'+codigo, data:new Date(agora - diasUltimoMov*DIA).toISOString(), tipo:'entrada', qtd, obs:'Estoque inicial (exemplo)' }]
  });
  return {
    versao: 1,
    produtos: [
      mk('001','Resistência Autoclave Gnatus 21L',
        'Par de resistências para autoclave Gnatus 21 litros. Potência: 2 x 850W (total 1.700W). Voltagem: 220V (também fabricamos 127V sob encomenda). Formato: circular, diâmetro externo 210 mm. Material: tubular em inox com bainha. Fixação: parafusos laterais padrão Gnatus. OBS: exemplo — confira as medidas reais na fábrica antes de usar.',
        14, 6, 24, 2),
      mk('002','Resistência Autoclave Cristofoli 21L',
        'Par de resistências para autoclave Cristofoli 21 litros. Potência: 800W. Voltagem: 220V. Formato: circular. Material: tubular em inox. OBS: exemplo — confira as medidas reais na fábrica antes de usar.',
        4, 5, 20, 1),
      mk('003','Resistência Coleira de Mica 60x80mm',
        'Coleira de mica para injetora/extrusora. Diâmetro interno 60 mm x altura 80 mm. Potência: 600W. Voltagem: 220V. Saída dos cabos: radial, com terminais. OBS: exemplo — confira as medidas reais na fábrica antes de usar.',
        9, 3, 12, 45)
    ],
    pedidos: []
  };
}

/* ---------- regras de negócio ---------- */
function ultimoMovimento(p){
  if(!p.movimentos || !p.movimentos.length) return p.criadoEm;
  return p.movimentos[p.movimentos.length-1].data;
}
function diasSemMovimento(p){
  return Math.floor((Date.now() - new Date(ultimoMovimento(p)).getTime()) / DIA);
}
function registrarMovimento(p, tipo, qtd, obs){
  p.movimentos.push({ id: 'm' + Date.now() + Math.floor(Math.random()*999), data: hojeISO(), tipo, qtd, obs: obs || '' });
}
/* Pedido automático: estoque <= mínimo e sem pedido aberto → cria (qtd = máx − atual).
   Pedido aberto tem a quantidade recalculada a cada mudança de estoque. */
function avaliarPedidos(){
  for(const p of state.produtos){
    const aberto = state.pedidos.find(pd => pd.produtoId === p.id && pd.status === 'aberto');
    if(p.qtd <= p.min){
      const falta = Math.max(p.max - p.qtd, 0);
      if(!aberto && falta > 0){
        state.pedidos.push({ id:'pd'+Date.now()+Math.floor(Math.random()*999), produtoId:p.id, qtd:falta, status:'aberto', criadoEm:hojeISO() });
      } else if(aberto){
        aberto.qtd = falta;
      }
    } else if(aberto){
      // voltou acima do mínimo (entrada manual) → pedido não é mais necessário
      state.pedidos = state.pedidos.filter(pd => pd.id !== aberto.id);
    }
  }
}
function badges(){
  const abertos = state.pedidos.filter(p=>p.status==='aberto').length;
  $('pedidosBadge').textContent = abertos; $('pedidosBadge').classList.toggle('hidden', !abertos);
  const promo = produtosPromocao().length;
  $('promoBadge').textContent = promo; $('promoBadge').classList.toggle('hidden', !promo);
}
function produtosPromocao(){
  return state.produtos.filter(p => p.qtd > 0 && diasSemMovimento(p) >= 30);
}

/* ---------- render: Estoque ---------- */
function statusTags(p){
  let tags = '';
  if(p.exemplo) tags += '<span class="tag exemplo">EXEMPLO</span> ';
  if(p.qtd === 0) tags += '<span class="tag sem">SEM ESTOQUE</span> ';
  else if(p.qtd <= p.min) tags += '<span class="tag minimo">NO MÍNIMO</span> ';
  if(p.qtd > 0 && diasSemMovimento(p) >= 30) tags += '<span class="tag parado">PARADO +' + diasSemMovimento(p) + ' DIAS</span> ';
  return tags;
}
function renderEstoque(){
  const q = ($('busca').value || '').trim().toLowerCase();
  let lista = state.produtos.slice().sort((a,b)=>a.codigo.localeCompare(b.codigo, undefined, {numeric:true}));
  if(filtroAtual === 'sem') lista = lista.filter(p=>p.qtd===0);
  if(filtroAtual === 'com') lista = lista.filter(p=>p.qtd>0);
  if(filtroAtual === 'parado') lista = lista.filter(p=>p.qtd>0 && diasSemMovimento(p)>=30);
  if(q) lista = lista.filter(p => p.nome.toLowerCase().includes(q) || p.codigo.toLowerCase().includes(q));
  const box = $('listaProdutos');
  if(!lista.length){ box.innerHTML = '<div class="card"><p class="hint">Nenhum produto encontrado.</p></div>'; return; }
  box.innerHTML = lista.map(p => `
    <div class="produto ${p.qtd===0?'sem':(p.qtd<=p.min?'minimo':'')}">
      <div class="top"><span><span class="cod">${esc(p.codigo)}</span> <span class="nome">${esc(p.nome)}</span></span><span class="qtd">${p.qtd} ${esc(p.unidade||'un')}</span></div>
      <div class="meta">Mín: ${p.min} · Máx: ${p.max} · Último movimento: há ${diasSemMovimento(p)} dia(s) ${statusTags(p)}</div>
      <div class="desc">${esc(p.descricao)}</div>
      <div class="acoes">
        <button class="btn" data-action="editar" data-id="${p.id}">✏️ Editar</button>
        <button class="btn" data-action="etiqueta" data-id="${p.id}">🏷️ Etiqueta/QR</button>
        <button class="btn" data-action="excluir" data-id="${p.id}">🗑️ Excluir</button>
      </div>
    </div>`).join('');
}

/* ---------- render: Pedidos ---------- */
function renderPedidos(){
  const box = $('listaPedidos');
  const abertos = state.pedidos.filter(pd=>pd.status==='aberto');
  if(!abertos.length){ box.innerHTML = '<div class="card"><p>✅ Nenhum pedido de estoque no momento. Quando um produto bater no mínimo, o pedido aparece aqui sozinho.</p></div>'; return; }
  box.innerHTML = abertos.map(pd => {
    const p = state.produtos.find(x=>x.id===pd.produtoId);
    if(!p) return '';
    return `<div class="produto pedido">
      <div class="top"><span><span class="cod">${esc(p.codigo)}</span> <span class="nome">${esc(p.nome)}</span></span><span class="qtd">${pd.qtd} ${esc(p.unidade||'un')}</span></div>
      <div class="meta">Pedido automático de ${new Date(pd.criadoEm).toLocaleDateString('pt-BR')} · Estoque atual: ${p.qtd} · Mín: ${p.min} · Máx: ${p.max}</div>
      <div class="desc">${esc(p.descricao)}</div>
      <div class="acoes"><button class="btn confirm" data-action="peca-pronta" data-id="${pd.id}">✅ PEÇA PRONTA (entrar no estoque)</button></div>
    </div>`;
  }).join('');
}
function pecaPronta(pedidoId){
  const pd = state.pedidos.find(x=>x.id===pedidoId);
  if(!pd) return;
  const p = state.produtos.find(x=>x.id===pd.produtoId);
  if(!p){ state.pedidos = state.pedidos.filter(x=>x.id!==pedidoId); save(); renderAll(); return; }
  p.qtd += pd.qtd;
  registrarMovimento(p, 'producao', pd.qtd, 'Peça pronta — pedido de estoque ' + pd.id);
  state.pedidos = state.pedidos.filter(x=>x.id!==pedidoId);
  avaliarPedidos();
  save(); renderAll();
  toast('✅ ' + pd.qtd + ' un de "' + p.nome + '" entraram no estoque.');
}

/* ---------- render: Painel ---------- */
function movimentosDoMes(){
  const agora = new Date();
  return state.produtos.flatMap(p => (p.movimentos||[]).map(m => ({...m, produto:p})))
    .filter(m => { const d = new Date(m.data); return d.getMonth()===agora.getMonth() && d.getFullYear()===agora.getFullYear(); });
}
function renderPainel(){
  const movs = movimentosDoMes();
  const soma = tipo => movs.filter(m=>m.tipo===tipo).reduce((s,m)=>s+m.qtd,0);
  $('kpiEntradas').textContent = soma('entrada');
  $('kpiSaidas').textContent = soma('saida');
  $('kpiProduzidas').textContent = soma('producao');
  const porProduto = {};
  for(const m of movs){
    const k = m.produto.id;
    porProduto[k] = porProduto[k] || { nome:m.produto.nome, entrada:0, saida:0, producao:0 };
    porProduto[k][m.tipo] += m.qtd;
  }
  const arr = Object.values(porProduto);
  const camp = (campo, rotulo) => {
    const best = arr.slice().sort((a,b)=>b[campo]-a[campo])[0];
    return best && best[campo] > 0 ? `<p><strong>${rotulo}:</strong> ${esc(best.nome)} — ${best[campo]} un</p>` : `<p><strong>${rotulo}:</strong> —</p>`;
  };
  $('campeoes').innerHTML = camp('saida','📤 Mais saiu') + camp('entrada','📥 Mais entrou') + camp('producao','🏭 Mais produzida');
  const maxVal = Math.max(1, ...arr.flatMap(a=>[a.entrada,a.saida,a.producao]));
  $('grafico').innerHTML = arr.length ? arr.map(a => `
    <p style="margin:10px 0 2px"><strong>${esc(a.nome)}</strong></p>
    <div class="bar-row"><span>Saída</span><div class="bar out" style="width:${Math.round(a.saida/maxVal*100)}%"></div><b>${a.saida}</b></div>
    <div class="bar-row"><span>Entrada</span><div class="bar in" style="width:${Math.round(a.entrada/maxVal*100)}%"></div><b>${a.entrada}</b></div>
    <div class="bar-row"><span>Produção</span><div class="bar prod" style="width:${Math.round(a.producao/maxVal*100)}%"></div><b>${a.producao}</b></div>
  `).join('') : '<p class="hint">Sem movimentos neste mês ainda.</p>';
}

/* ---------- render: Promoção ---------- */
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

function renderAll(){ renderEstoque(); renderPedidos(); renderPainel(); renderPromocao(); badges(); }

/* ---------- Cadastro ---------- */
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
  if([qtd,min,max].some(v => isNaN(v) || v < 0)) return falhar('Quantidade atual, mínimo e máximo precisam ser números de 0 para cima.');
  if(max <= min) return falhar('O MÁXIMO precisa ser maior que o MÍNIMO.');
  const idEdicao = $('fId').value;
  const duplicado = state.produtos.find(p => p.codigo.toLowerCase() === codigo.toLowerCase() && p.id !== idEdicao);
  if(duplicado) return falhar('Já existe um produto com o código ' + codigo + ' (' + duplicado.nome + ').');
  erro.classList.add('hidden');
  return { codigo, nome, descricao, qtd, min, max, idEdicao };
}
$('formCadastro').addEventListener('submit', e => {
  e.preventDefault();
  const v = validarCadastro(); if(!v) return;
  let produto;
  if(v.idEdicao){
    produto = state.produtos.find(p=>p.id===v.idEdicao);
    Object.assign(produto, { codigo:v.codigo, nome:v.nome, descricao:v.descricao, qtd:v.qtd, min:v.min, max:v.max, unidade:$('fUnidade').value });
  } else {
    produto = { id:'p'+Date.now(), codigo:v.codigo, nome:v.nome, descricao:v.descricao, qtd:v.qtd, min:v.min, max:v.max, unidade:$('fUnidade').value, exemplo:false, criadoEm:hojeISO(), movimentos:[] };
    if(v.qtd > 0) registrarMovimento(produto, 'entrada', v.qtd, 'Estoque inicial (cadastro)');
    state.produtos.push(produto);
  }
  avaliarPedidos();
  if(!save()) return;
  renderAll();
  mostrarEtiqueta(produto);
  toast('💾 Produto "' + produto.nome + '" salvo. Etiqueta pronta abaixo.');
  $('formCadastro').reset(); $('fId').value=''; $('btnCancelarEdicao').classList.add('hidden');
});
function editarProduto(id){
  const p = state.produtos.find(x=>x.id===id); if(!p) return;
  $('fId').value = p.id; $('fCodigo').value = p.codigo; $('fNome').value = p.nome;
  $('fDescricao').value = p.descricao; $('fQtd').value = p.qtd; $('fMin').value = p.min; $('fMax').value = p.max; $('fUnidade').value = p.unidade || 'un';
  $('btnCancelarEdicao').classList.remove('hidden');
  trocarAba('cadastro'); window.scrollTo({top:0, behavior:'smooth'});
}
$('btnCancelarEdicao').addEventListener('click', ()=>{ $('formCadastro').reset(); $('fId').value=''; $('btnCancelarEdicao').classList.add('hidden'); });
function excluirProduto(id){
  const p = state.produtos.find(x=>x.id===id); if(!p) return;
  if(!confirm('Excluir "' + p.nome + '" do estoque? Essa ação não tem volta (o histórico dele também sai).')) return;
  state.produtos = state.produtos.filter(x=>x.id!==id);
  state.pedidos = state.pedidos.filter(pd=>pd.produtoId!==id);
  save(); renderAll(); toast('Produto excluído.');
}

/* ---------- Etiqueta / QR ---------- */
/* QR 100% LOCAL: gerado pela biblioteca qr.js embutida no app (Kazuhiko Arase, MIT).
   Nada de CDN nem API externa no caminho do QR — funciona offline, inclusive na impressão. */
function gerarQrSvg(texto){
  if(typeof qrcode !== 'function') throw new Error('qr.js não carregou');
  const qr = qrcode(0, 'M');
  qr.addData(String(texto));
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
}
let etiquetaProdutoId = null;
function verEtiqueta(id){ trocarAba('cadastro'); const p = state.produtos.find(x=>x.id===id); if(p) mostrarEtiqueta(p); }
function mostrarEtiqueta(p){
  etiquetaProdutoId = p.id;
  $('etiquetaBox').classList.remove('hidden');
  $('etiquetaCodigo').textContent = p.codigo;
  $('etiquetaNome').textContent = p.nome;
  const qrBox = $('etiquetaQr'); qrBox.innerHTML = '';
  let ok = false;
  try{
    qrBox.innerHTML = gerarQrSvg(p.codigo);
    ok = !!qrBox.querySelector('svg path');
  }catch(e){ ok = false; }
  $('qrAviso').classList.toggle('hidden', ok);
  $('etiquetaBox').scrollIntoView({behavior:'smooth'});
}
$('btnImprimir').addEventListener('click', ()=>{
  const p = state.produtos.find(x=>x.id===etiquetaProdutoId); if(!p) return;
  /* Gera o QR na hora, direto no HTML de impressão (SVG inline) — nunca copia a prévia. */
  let qrSvg = '';
  try{ qrSvg = gerarQrSvg(p.codigo); }catch(e){ qrSvg = ''; }
  $('printArea').innerHTML = `<div class="etiqueta etiqueta-print"><div class="etiqueta-qr">${qrSvg}</div><div class="etiqueta-info"><div class="etiqueta-codigo">${esc(p.codigo)}</div><div class="etiqueta-nome">${esc(p.nome)}</div><div class="etiqueta-marca">POWER WATTS</div></div></div>`;
  window.print();
});

/* ---------- Tirar / Colocar ---------- */
function setMovTipo(tipo){
  movTipo = tipo;
  $('btnSaida').classList.toggle('active', tipo==='saida');
  $('btnEntrada').classList.toggle('active', tipo==='entrada');
  validarMovimento();
}
$('btnSaida').addEventListener('click', ()=>setMovTipo('saida'));
$('btnEntrada').addEventListener('click', ()=>setMovTipo('entrada'));
function selecionarProdutoMov(p){
  movProdutoId = p.id;
  const box = $('movProduto');
  box.classList.remove('hidden');
  box.innerHTML = `<div class="nome">${esc(p.codigo)} — ${esc(p.nome)}</div><div>Estoque atual: <strong>${p.qtd} ${esc(p.unidade||'un')}</strong> · Mín: ${p.min} · Máx: ${p.max}</div>`;
  validarMovimento();
}
function buscarPorCodigo(codigo){
  const p = state.produtos.find(x => x.codigo.toLowerCase() === String(codigo).trim().toLowerCase());
  if(!p){
    movProdutoId = null; $('movProduto').classList.add('hidden');
    $('movAviso').textContent = '⚠️ Nenhum produto com o código "' + codigo + '". Confira a etiqueta ou cadastre o produto.';
    $('movAviso').classList.remove('hidden'); $('btnConfirmarMov').disabled = true;
    return;
  }
  $('movAviso').classList.add('hidden');
  selecionarProdutoMov(p);
}
$('btnBuscarCodigo').addEventListener('click', ()=>buscarPorCodigo($('movCodigo').value));
$('movCodigo').addEventListener('change', ()=>buscarPorCodigo($('movCodigo').value));
document.querySelectorAll('.qty-btn').forEach(b => b.addEventListener('click', ()=>{
  const v = Math.max(1, (parseInt($('movQtd').value,10)||1) + parseInt(b.dataset.delta,10));
  $('movQtd').value = v; validarMovimento();
}));
$('movQtd').addEventListener('input', validarMovimento);
function validarMovimento(){
  const aviso = $('movAviso');
  const qtd = parseInt($('movQtd').value,10);
  const p = state.produtos.find(x=>x.id===movProdutoId);
  const btn = $('btnConfirmarMov');
  const preview = $('movPreview');
  btn.classList.toggle('saida', movTipo==='saida');
  btn.classList.toggle('entrada', movTipo==='entrada');
  let problema = '';
  if(!p) problema = 'Primeiro escolha o produto (digite o código ou leia o QR).';
  else if(isNaN(qtd) || qtd < 1) problema = 'A quantidade precisa ser de 1 para cima.';
  else if(movTipo==='saida' && qtd > p.qtd) problema = '⚠️ Não dá para tirar ' + qtd + ' — só há ' + p.qtd + ' em estoque. Confira a quantidade.';
  aviso.textContent = problema; aviso.classList.toggle('hidden', !problema);
  btn.disabled = !!problema;
  if(p && !problema){
    const novo = movTipo==='saida' ? p.qtd - qtd : p.qtd + qtd;
    const un = p.unidade || 'un';
    preview.textContent = p.qtd + ' ' + (movTipo==='saida' ? '−' : '+') + ' ' + qtd + ' = ' + novo + ' ' + un + ' em estoque';
    preview.classList.remove('hidden');
    btn.textContent = movTipo==='saida' ? '✅ CONFIRMAR SAÍDA DE ' + qtd + ' ' + un.toUpperCase() : '✅ CONFIRMAR ENTRADA DE ' + qtd + ' ' + un.toUpperCase();
  } else {
    preview.classList.add('hidden');
    btn.textContent = '✅ CONFIRMAR';
  }
}
$('btnConfirmarMov').addEventListener('click', ()=>{
  const p = state.produtos.find(x=>x.id===movProdutoId); if(!p) return;
  const qtd = parseInt($('movQtd').value,10);
  if(movTipo==='saida'){ if(qtd > p.qtd){ validarMovimento(); return; } p.qtd -= qtd; }
  else { p.qtd += qtd; }
  registrarMovimento(p, movTipo, qtd, movTipo==='saida' ? 'Saída manual' : 'Entrada manual');
  mostrarDesfazer({ produtoId:p.id, tipo:movTipo, qtd, texto:'Última movimentação: ' + (movTipo==='saida'?'SAÍDA':'ENTRADA') + ' de ' + qtd + ' ' + (p.unidade||'un') + ' de "' + p.nome + '".' });
  const gerouPedido = p.qtd <= p.min && !state.pedidos.some(pd=>pd.produtoId===p.id && pd.status==='aberto');
  avaliarPedidos();
  if(!save()) return;
  renderAll(); selecionarProdutoMov(p);
  toast(movTipo==='saida' ? '📤 Saída registrada: ' + qtd + ' un de "' + p.nome + '". Estoque agora: ' + p.qtd + '.' :
                            '📥 Entrada registrada: ' + qtd + ' un de "' + p.nome + '". Estoque agora: ' + p.qtd + '.');
  if(gerouPedido) toast('🏭 Pedido de estoque gerado na aba Pedidos: fabricar ' + Math.max(p.max - p.qtd,0) + ' un de "' + p.nome + '".', 4200);
});

/* Desfazer = lançamento inverso no histórico (nunca apaga movimento) */
let ultimoMovimentoFeito = null;
function mostrarDesfazer(info){
  ultimoMovimentoFeito = info;
  $('desfazerInfo').textContent = info ? info.texto : '';
  $('desfazerBox').classList.toggle('hidden', !info);
}
$('btnDesfazer').addEventListener('click', ()=>{
  if(!ultimoMovimentoFeito) return;
  const { produtoId, tipo, qtd } = ultimoMovimentoFeito;
  const p = state.produtos.find(x=>x.id===produtoId);
  if(!p){ mostrarDesfazer(null); return; }
  if(tipo==='saida'){ p.qtd += qtd; registrarMovimento(p, 'entrada', qtd, 'Correção: desfazer saída'); }
  else { if(qtd > p.qtd){ toast('Não dá para desfazer: o estoque atual é menor que a entrada lançada.'); return; } p.qtd -= qtd; registrarMovimento(p, 'saida', qtd, 'Correção: desfazer entrada'); }
  avaliarPedidos(); save(); renderAll(); selecionarProdutoMov(p);
  mostrarDesfazer(null);
  toast('↩️ Movimentação desfeita. Estoque de "' + p.nome + '" agora: ' + p.qtd + '.');
});

/* QR (câmera) — falha cai para o código manual */
$('btnModoCodigo').addEventListener('click', ()=>{ setModoMov('codigo'); });
$('btnModoQr').addEventListener('click', ()=>{ setModoMov('qr'); });
function setModoMov(modo){
  $('btnModoCodigo').classList.toggle('active', modo==='codigo');
  $('btnModoQr').classList.toggle('active', modo==='qr');
  $('modoCodigo').classList.toggle('hidden', modo!=='codigo');
  $('modoQr').classList.toggle('hidden', modo!=='qr');
  if(modo==='qr') iniciarQr(); else pararQr();
}
function iniciarQr(){
  const erro = $('qrErro'); erro.classList.add('hidden');
  if(!window.Html5Qrcode){
    erro.textContent = '⚠️ A câmera/leitor de QR não carregou (sem internet?). Use a opção "Digitar código" — funciona do mesmo jeito.';
    erro.classList.remove('hidden'); return;
  }
  pararQr();
  html5Qr = new Html5Qrcode('qrReader');
  html5Qr.start({ facingMode:'environment' }, { fps:10, qrbox:220 },
    decoded => { pararQr(); $('movCodigo').value = decoded; buscarPorCodigo(decoded); toast('📷 Código lido: ' + decoded); },
    () => {}
  ).then(()=>{ $('btnPararQr').classList.remove('hidden'); })
   .catch(err => {
     erro.textContent = '⚠️ Não consegui abrir a câmera (' + err + '). Use a opção "Digitar código".';
     erro.classList.remove('hidden');
   });
}
function pararQr(){
  if(html5Qr){ html5Qr.stop().then(()=>html5Qr.clear()).catch(()=>{}); html5Qr = null; }
  $('btnPararQr').classList.add('hidden');
}
$('btnPararQr').addEventListener('click', pararQr);

/* ---------- Backup export / import (skill: validar antes, contar antes/depois, confirmar substituição) ---------- */
function dadosExport(){
  return JSON.stringify({ app:'pw-estoque', versao:1, exportadoEm:hojeISO(), produtos:state.produtos, pedidos:state.pedidos }, null, 2);
}
$('btnExportar').addEventListener('click', ()=>{
  const blob = new Blob([dadosExport()], {type:'application/json'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'estoque-power-watts-backup-' + new Date().toISOString().slice(0,10) + '.json';
  a.click(); URL.revokeObjectURL(a.href);
  $('backupMsg').textContent = '✅ Backup exportado com ' + state.produtos.length + ' produto(s).';
});
$('btnExportarTexto').addEventListener('click', ()=>{
  const t = $('exportTexto'); t.value = dadosExport(); t.classList.remove('hidden'); t.select();
  $('backupMsg').textContent = 'Texto do backup pronto para copiar (' + state.produtos.length + ' produto(s)).';
});
function importarDados(texto){
  const msg = $('backupMsg');
  let parsed;
  try{ parsed = JSON.parse(texto); }
  catch(e){ msg.textContent = '❌ Importação cancelada: o arquivo/texto não é um backup válido (erro: ' + e.message + '). Nada foi alterado.'; return; }
  if(!parsed || !Array.isArray(parsed.produtos) || !parsed.produtos.every(p => p && p.codigo && p.nome && typeof p.qtd === 'number')){
    msg.textContent = '❌ Importação cancelada: faltam dados de produtos no backup (código, nome ou quantidade). Nada foi alterado.'; return;
  }
  const antes = state.produtos.length, depois = parsed.produtos.length;
  if(!confirm('Importar backup com ' + depois + ' produto(s)? Isso SUBSTITUI os ' + antes + ' produto(s) atuais.')){ msg.textContent = 'Importação cancelada por você. Nada foi alterado.'; return; }
  state = { versao:1, produtos: parsed.produtos, pedidos: Array.isArray(parsed.pedidos) ? parsed.pedidos : [] };
  avaliarPedidos();
  if(save()){ renderAll(); msg.textContent = '✅ Backup importado: de ' + antes + ' para ' + depois + ' produto(s).'; }
}
$('fileImport').addEventListener('change', e => {
  const f = e.target.files[0]; if(!f) return;
  const r = new FileReader();
  r.onload = () => importarDados(String(r.result));
  r.onerror = () => { $('backupMsg').textContent = '❌ Não consegui ler o arquivo. Nada foi alterado.'; };
  r.readAsText(f); e.target.value = '';
});
$('btnImportarTexto').addEventListener('click', ()=>{
  const t = $('importTexto').value.trim();
  if(!t){ $('backupMsg').textContent = 'Cole o texto do backup na caixa antes de importar.'; return; }
  importarDados(t);
});

/* ---------- Ações dos botões das listas (delegação, sem onclick inline) ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]');
  if(!b) return;
  const { action, id } = b.dataset;
  if(action === 'editar') editarProduto(id);
  else if(action === 'etiqueta') verEtiqueta(id);
  else if(action === 'excluir') excluirProduto(id);
  else if(action === 'peca-pronta') pecaPronta(id);
});

/* ---------- Navegação / busca / filtros ---------- */
function trocarAba(nome){
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === nome));
  document.querySelectorAll('.tab-page').forEach(s => s.classList.toggle('active', s.id === 'tab-' + nome));
  if(nome !== 'mover') pararQr();
  window.scrollTo({top:0});
}
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', ()=>trocarAba(b.dataset.tab)));
$('busca').addEventListener('input', renderEstoque);
document.querySelectorAll('.chip').forEach(c => c.addEventListener('click', ()=>{
  document.querySelectorAll('.chip').forEach(x=>x.classList.remove('active'));
  c.classList.add('active'); filtroAtual = c.dataset.filter; renderEstoque();
}));

/* ---------- PWA: instalar + service worker ---------- */
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); deferredInstall = e;
  $('installBanner').classList.remove('hidden');
});
if(!window.matchMedia('(display-mode: standalone)').matches){
  // Mostra o banner com a dica manual mesmo sem o evento (ex.: iPhone)
  setTimeout(()=>{ if(!deferredInstall) { $('installBanner').classList.remove('hidden'); $('installBtn').classList.add('hidden'); $('installHint').classList.remove('hidden'); } }, 1500);
}
$('installBtn').addEventListener('click', async ()=>{
  if(deferredInstall){ deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $('installBanner').classList.add('hidden'); }
  else { $('installHint').classList.remove('hidden'); }
});
$('installDismiss').addEventListener('click', ()=>$('installBanner').classList.add('hidden'));
if('serviceWorker' in navigator){ navigator.serviceWorker.register('sw.js').catch(()=>{}); }

/* ---------- início ---------- */
state = load();
if(!state){ state = seed(); save(); }
avaliarPedidos(); save();
renderAll();
