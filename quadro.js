// =========================================================
// QUADRO (estilo Trello) — Minha Eisenhower
// Usa as mesmas tabelas do app. O que é novo no banco:
//   - tabela "listas" (as colunas do quadro, por área)
//   - tarefas.lista_id  (em que lista o cartão está)
//   - tarefas.posicao   (ordem do cartão dentro da lista)
//   - tarefas.fonte     ('app' ou 'claude': quem gravou)
// =========================================================

// ---------- 1. Conexão (mesma do app: o login é compartilhado) ----------
const SUPABASE_URL = 'https://tiphtsjrvqexoystccmd.supabase.co';
const SUPABASE_KEY = 'sb_publishable_p8Jxumb_YDS-3D-LhS7w_w_pIUeedyR';
const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const el = (id) => document.getElementById(id);

const CAMPOS_TAREFA =
  'id, titulo, descricao, quadrante, categoria_id, area_id, prazo, lembrete, status, ' +
  'origem, solicitante, recorrencia, criado_em, concluido_em, lista_id, posicao, fonte';

const QUADRANTES = { 1: 'Fazer agora', 2: 'Agendar', 3: 'Delegar', 4: 'Eliminar' };
const CORES_LISTA = ['#94a3b8', '#3b82f6', '#f59e0b', '#10b981', '#8b5cf6', '#ef4444', '#ec4899', '#14b8a6'];

// Listas criadas na primeira vez que a área abre no quadro.
// status_vinculado: soltar um cartão ali muda o status da tarefa,
// assim a Matriz e o quadro contam a mesma história.
const LISTAS_PADRAO = [
  { nome: 'A fazer',          status_vinculado: 'aberta',              cor: '#94a3b8' },
  { nome: 'Fazendo',          status_vinculado: 'em_andamento',        cor: '#3b82f6' },
  { nome: 'Esperando alguém', status_vinculado: 'aguardando_terceiro', cor: '#f59e0b' },
  { nome: 'Feito',            status_vinculado: 'concluida',           cor: '#10b981' },
];

// ---------- 2. Estado ----------
let areas = [];
let areaAtual = null;
let categorias = [];
let listas = [];               // listas da área atual, em ordem
let tarefas = new Map();       // id → tarefa
let checklistResumo = {};      // tarefa_id → { total, feitas }
let cronometroAtivo = null;    // { id, tarefa_id, inicio, titulo }
let filtro = { busca: '', categoria: '', quadrantes: new Set() };
let foco = { lista: 0, cartao: null };   // para navegar pelo teclado
let cartaoAberto = null;       // tarefa aberta na janela
let listaEditando = null;      // lista aberta no menu de lista
let ultimoChecklist = [];      // itens do checklist do cartão aberto

// Opções guardadas neste navegador
const opcoes = Object.assign(
  { cronAoFazer: false, diasFeito: 14 },
  JSON.parse(localStorage.getItem('quadro-opcoes') || '{}')
);
const salvarOpcoes = () => localStorage.setItem('quadro-opcoes', JSON.stringify(opcoes));

// ---------- 3. Utilidades de data/tempo ----------
const doisDigitos = (n) => String(n).padStart(2, '0');
function hojeISO() {
  const d = new Date();
  return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
}
const prazoCurto = (p) => { const [, m, d] = p.split('-'); return `${d}/${m}`; };
function paraCampoLocal(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}` +
         `T${doisDigitos(d.getHours())}:${doisDigitos(d.getMinutes())}`;
}
const doCampoLocal = (v) => (v ? new Date(v).toISOString() : null);
function relogio(seg) {
  return `${doisDigitos(Math.floor(seg / 3600))}:${doisDigitos(Math.floor((seg % 3600) / 60))}:${doisDigitos(Math.floor(seg % 60))}`;
}
function duracao(seg) {
  const min = Math.round(seg / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)}h ${doisDigitos(min % 60)}min`;
}
function somarDias(dataISO, dias) {
  const d = new Date(dataISO + 'T12:00:00');
  d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
}

function avisar(texto) {
  el('aviso').textContent = texto;
  el('aviso').hidden = !texto;
  if (texto) setTimeout(() => { el('aviso').hidden = true; }, 6000);
}
function erro(onde, e) {
  console.error(onde, e);
  avisar(`${onde}: ${e.message || e}`);
}


// =========================================================
// 4. LOGIN
// =========================================================
async function iniciar() {
  const { data } = await db.auth.getSession();
  if (data.session) abrirQuadro();
  else { el('tela-login').hidden = false; el('email').focus(); }
}

el('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  el('btn-entrar').disabled = true;
  const { error } = await db.auth.signInWithPassword({
    email: el('email').value.trim(), password: el('senha').value,
  });
  el('btn-entrar').disabled = false;
  if (error) { el('msg-login').textContent = 'Não consegui entrar: ' + error.message; return; }
  el('tela-login').hidden = true;
  abrirQuadro();
});

async function abrirQuadro() {
  el('tela-quadro').hidden = false;
  await carregarAreas();
  await carregarCategorias();
  await carregarArea();
}


// =========================================================
// 5. CARREGAR DADOS
// =========================================================
async function carregarAreas() {
  const { data, error } = await db.from('areas').select('id, nome').order('id');
  if (error) return erro('Erro ao carregar áreas', error);
  areas = data;
  const guardada = Number(localStorage.getItem('quadro-area'));
  areaAtual = areas.some((a) => a.id === guardada) ? guardada : areas[0]?.id ?? null;
  desenharAreas();
}

function desenharAreas() {
  const caixa = el('areas');
  caixa.innerHTML = '';
  areas.forEach((a) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = a.nome;
    b.classList.toggle('ativa', a.id === areaAtual);
    b.addEventListener('click', () => trocarArea(a.id));
    caixa.appendChild(b);
  });
}

async function trocarArea(id) {
  areaAtual = id;
  localStorage.setItem('quadro-area', id);
  foco = { lista: 0, cartao: null };
  desenharAreas();
  desenharFiltroCategorias();
  await carregarArea();
}

async function carregarCategorias() {
  const { data, error } = await db.from('categorias')
    .select('id, nome, cor, area_id').eq('ativa', true).order('nome');
  if (error) return erro('Erro ao carregar categorias', error);
  categorias = data;
  desenharFiltroCategorias();
}

function desenharFiltroCategorias() {
  const sel = el('filtro-categoria');
  const atual = filtro.categoria;
  sel.innerHTML = '<option value="">Todas as categorias</option>';
  categorias.filter((c) => c.area_id === areaAtual).forEach((c) => {
    sel.add(new Option(c.nome, c.id));
  });
  sel.value = categorias.some((c) => String(c.id) === atual && c.area_id === areaAtual) ? atual : '';
  filtro.categoria = sel.value;
}

// Carrega listas, tarefas, resumo dos checklists e cronômetro da área atual
async function carregarArea() {
  await garantirListas();

  // Concluídas só aparecem se foram concluídas nos últimos N dias
  const corte = new Date(Date.now() - opcoes.diasFeito * 86400000).toISOString();
  const { data, error } = await db.from('tarefas')
    .select(CAMPOS_TAREFA)
    .or(`status.neq.concluida,concluido_em.gte."${corte}"`);
  if (error) return erro('Erro ao carregar tarefas', error);

  // Mesma regra do app: tarefa sem área aparece nas duas áreas
  tarefas = new Map(
    data.filter((t) => t.area_id === areaAtual || t.area_id === null).map((t) => [t.id, t])
  );

  checklistResumo = {};
  const ids = [...tarefas.keys()];
  if (ids.length) {
    const { data: subs, error: e2 } = await db.from('subtarefas')
      .select('tarefa_id, feita').in('tarefa_id', ids);
    if (e2) console.error('Erro ao ler checklists:', e2);
    (subs || []).forEach((s) => {
      const r = (checklistResumo[s.tarefa_id] ||= { total: 0, feitas: 0 });
      r.total++; if (s.feita) r.feitas++;
    });
  }

  await carregarCronometroAtivo();
  desenhar();
}

async function garantirListas() {
  const { data, error } = await db.from('listas')
    .select('id, nome, ordem, cor, status_vinculado, recolhida, area_id')
    .eq('area_id', areaAtual).order('ordem');
  if (error) return erro('Erro ao carregar listas', error);
  listas = data;
  if (listas.length) return;

  // Primeira vez nesta área: cria as 4 listas padrão
  const { data: novas, error: e2 } = await db.from('listas')
    .insert(LISTAS_PADRAO.map((l, i) => ({ ...l, area_id: areaAtual, ordem: (i + 1) * 1000 })))
    .select('id, nome, ordem, cor, status_vinculado, recolhida, area_id');
  if (e2) return erro('Erro ao criar listas padrão', e2);
  listas = novas.sort((a, b) => a.ordem - b.ordem);
}


// =========================================================
// 6. EM QUE LISTA CADA CARTÃO FICA
// =========================================================
// Regra: a lista gravada no cartão manda, MAS se o status da tarefa
// mudou pelo app (ex.: concluiu na Matriz), o cartão vai para a lista
// ligada àquele status. Tarefa nova (sem lista) também cai pelo status.
const listaDoStatus = (status) => listas.find((l) => l.status_vinculado === status);

function listaEfetiva(t) {
  const gravada = listas.find((l) => l.id === t.lista_id);
  if (gravada) {
    if (!gravada.status_vinculado && t.status !== 'concluida') return gravada;
    if (gravada.status_vinculado === t.status) return gravada;
  }
  const doStatus = listaDoStatus(t.status);
  if (doStatus) return doStatus;
  if (t.status === 'concluida') return null;   // sem lista de concluídas: some do quadro
  return gravada || listaDoStatus('aberta') || listas[0] || null;
}

function porOrdem(a, b) {
  const pa = a.posicao ?? Infinity, pb = b.posicao ?? Infinity;
  if (pa !== pb) return pa - pb;
  const prazo = (a.prazo || '9999').localeCompare(b.prazo || '9999');
  return prazo || a.criado_em.localeCompare(b.criado_em);
}

// Todos os cartões de uma lista (inclusive os escondidos pelo filtro), em ordem
function cartoesDaLista(listaId) {
  return [...tarefas.values()].filter((t) => listaEfetiva(t)?.id === listaId).sort(porOrdem);
}

function passaFiltro(t) {
  if (filtro.categoria && String(t.categoria_id) !== filtro.categoria) return false;
  if (filtro.quadrantes.size && !filtro.quadrantes.has(t.quadrante ?? 0)) return false;
  if (filtro.busca) {
    const texto = `${t.titulo} ${t.descricao || ''} ${t.solicitante || ''}`.toLowerCase();
    if (!texto.includes(filtro.busca)) return false;
  }
  return true;
}
const visiveisDaLista = (listaId) => cartoesDaLista(listaId).filter(passaFiltro);


// =========================================================
// 7. DESENHAR O QUADRO
// =========================================================
let sortables = [];

function desenhar() {
  sortables.forEach((s) => s.destroy());
  sortables = [];
  const quadro = el('quadro');
  quadro.innerHTML = '';

  if (foco.lista >= listas.length) foco.lista = Math.max(0, listas.length - 1);

  listas.forEach((lista, i) => quadro.appendChild(desenharLista(lista, i)));
  quadro.appendChild(desenharNovaLista());

  // Arrastar listas inteiras pelo cabeçalho
  sortables.push(Sortable.create(quadro, {
    animation: 150, handle: '.lista-cab', draggable: '.lista',
    filter: 'button', preventOnFilter: false,
    onMove: (ev) => !ev.related.classList.contains('nova-lista'),   // não passa da caixa "nova lista"
    onEnd: (ev) => {
      const de = ev.oldDraggableIndex, para = Math.min(ev.newDraggableIndex, listas.length - 1);
      if (de !== para) reordenarListas(de, para); else desenhar();
    },
  }));

  atualizarPilulaCronometro();
}

function desenharLista(lista, indice) {
  const caixa = document.createElement('section');
  caixa.className = 'lista';
  caixa.dataset.lista = lista.id;
  caixa.style.setProperty('--cor-lista', lista.cor || '#a78bfa');
  caixa.classList.toggle('foco', indice === foco.lista && !foco.cartao);
  caixa.classList.toggle('recolhida', lista.recolhida);

  const visiveis = visiveisDaLista(lista.id);
  const total = cartoesDaLista(lista.id).length;

  // Cabeçalho
  const cab = document.createElement('div');
  cab.className = 'lista-cab';
  const titulo = document.createElement('h2');
  titulo.textContent = lista.nome;
  titulo.title = 'Duplo clique para editar';
  titulo.addEventListener('dblclick', () => abrirMenuLista(lista));
  const cont = document.createElement('span');
  cont.className = 'cont';
  cont.textContent = visiveis.length === total ? total : `${visiveis.length}/${total}`;
  const recolher = document.createElement('button');
  recolher.type = 'button';
  recolher.textContent = lista.recolhida ? '»' : '«';
  recolher.title = lista.recolhida ? 'Expandir lista' : 'Recolher lista';
  recolher.addEventListener('click', () => alternarRecolhida(lista));
  const menu = document.createElement('button');
  menu.type = 'button';
  menu.className = 'btn-menu';
  menu.textContent = '⋯';
  menu.title = 'Editar lista (E)';
  menu.addEventListener('click', () => abrirMenuLista(lista));
  cab.append(titulo, cont, recolher, menu);
  if (lista.status_vinculado) {
    const v = document.createElement('span');
    v.className = 'vinculo';
    v.textContent = { aberta: 'aberta', em_andamento: 'em andamento',
      aguardando_terceiro: 'aguardando', concluida: 'concluída' }[lista.status_vinculado];
    v.title = 'Soltar um cartão aqui muda o status da tarefa para isso';
    titulo.after(v);
  }

  // Cartões
  const area = document.createElement('div');
  area.className = 'cartoes';
  area.dataset.lista = lista.id;
  visiveis.forEach((t) => area.appendChild(desenharCartao(t)));

  sortables.push(Sortable.create(area, {
    group: 'cartoes', animation: 150,
    delay: 180, delayOnTouchOnly: true,   // no celular, segurar um pouco para arrastar
    ghostClass: 'sortable-ghost', dragClass: 'sortable-drag',
    onEnd: (ev) => {
      const id = Number(ev.item.dataset.id);
      const destino = Number(ev.to.dataset.lista);
      if (ev.from === ev.to && ev.oldIndex === ev.newIndex) return;
      moverCartao(id, destino, ev.newIndex);
    },
  }));

  // Adicionar cartão
  const add = document.createElement('div');
  add.className = 'add-cartao';
  const btnAdd = document.createElement('button');
  btnAdd.type = 'button';
  btnAdd.textContent = '+ Adicionar um cartão';
  btnAdd.addEventListener('click', () => abrirNovoCartao(lista, add));
  add.appendChild(btnAdd);

  caixa.append(cab, area, add);
  return caixa;
}

function desenharCartao(t) {
  const c = document.createElement('article');
  c.className = 'cartao';
  c.dataset.id = t.id;
  c.tabIndex = -1;
  c.classList.toggle('foco', foco.cartao === t.id);
  c.classList.toggle('concluido', t.status === 'concluida');

  // Etiquetas: categoria (cor dela) e quadrante
  const etiquetas = document.createElement('div');
  etiquetas.className = 'etiquetas';
  const cat = categorias.find((x) => x.id === t.categoria_id);
  if (cat) {
    const e = document.createElement('span');
    e.className = 'etiqueta';
    e.style.background = cat.cor || 'var(--suave)';
    e.textContent = cat.nome;
    etiquetas.appendChild(e);
  }
  if (t.quadrante) {
    const e = document.createElement('span');
    e.className = 'etiqueta q' + t.quadrante;
    e.textContent = `Q${t.quadrante} ${QUADRANTES[t.quadrante]}`;
    etiquetas.appendChild(e);
  }
  if (etiquetas.children.length) c.appendChild(etiquetas);

  const titulo = document.createElement('div');
  titulo.className = 'titulo';
  titulo.textContent = t.titulo;
  c.appendChild(titulo);

  // Selos: prazo, checklist, descrição, cronômetro...
  const badges = document.createElement('div');
  badges.className = 'badges';
  const selo = (texto, classe, dica) => {
    const s = document.createElement('span');
    s.className = 'badge ' + (classe || '');
    s.textContent = texto;
    if (dica) s.title = dica;
    badges.appendChild(s);
  };
  if (cronometroAtivo?.tarefa_id === t.id) selo('⏱ rodando', 'rodando');
  if (t.prazo) {
    const hoje = hojeISO();
    const classe = t.status === 'concluida' ? '' : t.prazo < hoje ? 'atrasado' : t.prazo === hoje ? 'hoje' : '';
    selo('📅 ' + prazoCurto(t.prazo), classe, 'Prazo');
  }
  if (t.lembrete) selo('🔔', '', 'Lembrete ' + new Date(t.lembrete).toLocaleString('pt-BR'));
  if (t.recorrencia) selo('↻', '', 'Repete');
  if (t.descricao) selo('≡', '', 'Tem descrição');
  const r = checklistResumo[t.id];
  if (r?.total) selo(`☑ ${r.feitas}/${r.total}`, r.feitas === r.total ? 'completo' : '', 'Checklist');
  if (t.origem === 'terceiro' && t.solicitante) selo('👤 ' + t.solicitante, '', 'Pedido por');
  if (t.fonte === 'claude') selo('Claude', 'claude', 'Gravada pelo Claude');
  if (badges.children.length) c.appendChild(badges);

  c.addEventListener('click', () => { focarCartao(t.id); abrirCartao(t.id); });
  return c;
}

function desenharNovaLista() {
  const caixa = document.createElement('div');
  caixa.className = 'nova-lista';
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = '+ Adicionar outra lista';
  b.addEventListener('click', () => abrirNovaLista(caixa));
  caixa.appendChild(b);
  return caixa;
}


// =========================================================
// 8. MOVER CARTÕES (arrastar, teclado ou janela)
// =========================================================
// posVisivel = posição entre os cartões VISÍVEIS da lista de destino.
// Com filtro ligado, os escondidos mantêm o lugar deles.
async function moverCartao(id, listaDestinoId, posVisivel) {
  const t = tarefas.get(id);
  const lista = listas.find((l) => l.id === listaDestinoId);
  if (!t || !lista) return;

  // 1) Nova ordem completa da lista de destino
  const completa = cartoesDaLista(lista.id).filter((x) => x.id !== id);
  const visiveis = completa.filter(passaFiltro);
  let indice = completa.length;
  if (posVisivel < visiveis.length) indice = completa.indexOf(visiveis[posVisivel]);
  completa.splice(indice, 0, t);

  // 2) Status: a lista pode estar ligada a um status
  const statusAntes = t.status;
  const campos = { lista_id: lista.id };
  const novoStatus = lista.status_vinculado ?? (t.status === 'concluida' ? 'aberta' : t.status);
  if (novoStatus !== t.status) {
    campos.status = novoStatus;
    if (novoStatus === 'concluida') campos.concluido_em = new Date().toISOString();
    else if (statusAntes === 'concluida') campos.concluido_em = null;
  }
  Object.assign(t, campos);

  // 3) Renumera as posições (1000, 2000, ...) e grava só o que mudou
  const mudancas = [];
  completa.forEach((x, i) => {
    const pos = (i + 1) * 1000;
    if (x.id === id) mudancas.push({ id, campos: { ...campos, posicao: pos } });
    else if (x.posicao !== pos || x.lista_id !== lista.id) {
      mudancas.push({ id: x.id, campos: { posicao: pos, lista_id: lista.id } });
    }
    x.posicao = pos;
    x.lista_id = lista.id;
  });

  foco.cartao = id;
  foco.lista = listas.indexOf(lista);
  desenhar();

  const resultados = await Promise.all(
    mudancas.map((m) => db.from('tarefas').update(m.campos).eq('id', m.id))
  );
  const falha = resultados.find((r) => r.error);
  if (falha) { erro('Erro ao mover cartão', falha.error); return carregarArea(); }

  // 4) Efeitos da mudança de status
  if (campos.status === 'concluida') {
    if (cronometroAtivo?.tarefa_id === id) await pararCronometro();
    if (t.recorrencia) await criarProximaOcorrencia(t);
  }
  if (campos.status === 'em_andamento' && opcoes.cronAoFazer && cronometroAtivo?.tarefa_id !== id) {
    await iniciarCronometro(id);
  }
}

async function concluirCartao(id) {
  const feito = listaDoStatus('concluida');
  if (feito) return moverCartao(id, feito.id, 0);
  // Sem lista de concluídas: só marca como concluída
  const t = tarefas.get(id);
  await atualizarCampos(id, { status: 'concluida', concluido_em: new Date().toISOString() });
  if (cronometroAtivo?.tarefa_id === id) await pararCronometro();
  if (t.recorrencia) await criarProximaOcorrencia(t);
}

// Mesma lógica do app: ao concluir uma tarefa que repete, cria a próxima
function proximaData(base, rec) {
  if (rec === 'diaria') return somarDias(base, 1);
  if (rec === 'semanal') return somarDias(base, 7);
  if (rec === 'dias_uteis') {
    let p = somarDias(base, 1);
    while ([0, 6].includes(new Date(p + 'T12:00:00').getDay())) p = somarDias(p, 1);
    return p;
  }
  if (rec === 'mensal') {
    const [ano, mes, dia] = base.split('-').map(Number);
    const ultimo = new Date(ano, mes + 1, 0).getDate();
    const d = new Date(ano, mes, Math.min(dia, ultimo), 12);
    return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
  }
  return base;
}

async function criarProximaOcorrencia(t) {
  const base = t.prazo || hojeISO();
  let prazo = proximaData(base, t.recorrencia);
  while (prazo < hojeISO()) prazo = proximaData(prazo, t.recorrencia);
  let lembrete = null;
  if (t.lembrete) {
    const dias = Math.round((new Date(prazo + 'T12:00:00') - new Date(base + 'T12:00:00')) / 86400000);
    const l = new Date(t.lembrete);
    l.setDate(l.getDate() + dias);
    lembrete = l.toISOString();
  }
  const { data: nova, error } = await db.from('tarefas').insert({
    titulo: t.titulo, descricao: t.descricao, area_id: t.area_id ?? areaAtual,
    categoria_id: t.categoria_id, quadrante: t.quadrante, origem: t.origem,
    solicitante: t.solicitante, recorrencia: t.recorrencia,
    prazo: t.prazo ? prazo : null, lembrete,
  }).select('id').single();
  if (error) return erro('Erro ao criar a próxima repetição', error);
  const { data: subs } = await db.from('subtarefas').select('texto, ordem').eq('tarefa_id', t.id);
  if (subs?.length) {
    await db.from('subtarefas').insert(subs.map((s) => ({ tarefa_id: nova.id, texto: s.texto, ordem: s.ordem })));
  }
  await carregarArea();
}

// Grava campos de uma tarefa e redesenha
async function atualizarCampos(id, campos) {
  const t = tarefas.get(id);
  Object.assign(t, campos);
  desenhar();
  const { error } = await db.from('tarefas').update(campos).eq('id', id);
  if (error) { erro('Erro ao salvar', error); await carregarArea(); return false; }
  return true;
}


// =========================================================
// 9. NOVO CARTÃO E NOVA LISTA
// =========================================================
function abrirNovoCartao(lista, caixa) {
  caixa.innerHTML = '';
  const txt = document.createElement('textarea');
  txt.rows = 2;
  txt.placeholder = 'Título do cartão (Enter salva, Esc cancela)';
  const linha = document.createElement('div');
  linha.className = 'linha';
  const ok = document.createElement('button');
  ok.type = 'button'; ok.className = 'primario'; ok.textContent = 'Adicionar';
  const cancelar = document.createElement('button');
  cancelar.type = 'button'; cancelar.textContent = '✕';
  linha.append(ok, cancelar);
  caixa.append(txt, linha);
  txt.focus();

  const salvar = async () => {
    const titulo = txt.value.trim();
    if (!titulo) return;
    txt.value = '';
    await criarCartao(lista, titulo);
    // continua com a caixinha aberta para gravar vários seguidos (como no Trello)
    const nova = document.querySelector(`.lista[data-lista="${lista.id}"] .add-cartao`);
    if (nova) abrirNovoCartao(lista, nova);
  };
  ok.addEventListener('click', salvar);
  cancelar.addEventListener('click', desenhar);
  txt.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); salvar(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); desenhar(); }
  });
}

async function criarCartao(lista, titulo) {
  const existentes = cartoesDaLista(lista.id);
  const ultima = existentes.length ? (existentes[existentes.length - 1].posicao ?? existentes.length * 1000) : 0;
  const status = lista.status_vinculado || 'aberta';
  const nova = {
    titulo,
    area_id: areaAtual,
    lista_id: lista.id,
    posicao: ultima + 1000,
    status,
    concluido_em: status === 'concluida' ? new Date().toISOString() : null,
    categoria_id: filtro.categoria ? Number(filtro.categoria) : null,
  };
  const { data, error } = await db.from('tarefas').insert(nova).select(CAMPOS_TAREFA).single();
  if (error) return erro('Erro ao criar cartão', error);
  tarefas.set(data.id, data);
  foco.cartao = data.id;
  desenhar();
}

function abrirNovaLista(caixa) {
  caixa.innerHTML = '';
  const form = document.createElement('form');
  const nome = document.createElement('input');
  nome.placeholder = 'Nome da lista (Enter salva)';
  const linha = document.createElement('div');
  linha.className = 'linha';
  const ok = document.createElement('button');
  ok.type = 'submit'; ok.className = 'primario'; ok.textContent = 'Adicionar lista';
  const cancelar = document.createElement('button');
  cancelar.type = 'button'; cancelar.textContent = '✕';
  linha.append(ok, cancelar);
  form.append(nome, linha);
  caixa.appendChild(form);
  nome.focus();
  cancelar.addEventListener('click', desenhar);
  nome.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); desenhar(); }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const texto = nome.value.trim();
    if (!texto) return;
    const ordem = (listas.at(-1)?.ordem ?? 0) + 1000;
    const { data, error } = await db.from('listas')
      .insert({ nome: texto, area_id: areaAtual, ordem, cor: CORES_LISTA[listas.length % CORES_LISTA.length] })
      .select('id, nome, ordem, cor, status_vinculado, recolhida, area_id').single();
    if (error) return erro('Erro ao criar lista', error);
    listas.push(data);
    foco = { lista: listas.length - 1, cartao: null };
    desenhar();
  });
}


// =========================================================
// 10. EDITAR LISTAS
// =========================================================
let corEscolhida = null;

function abrirMenuLista(lista) {
  listaEditando = lista;
  el('l-nome').value = lista.nome;
  el('l-status').value = lista.status_vinculado || '';
  el('l-msg').textContent = '';
  corEscolhida = lista.cor;
  const cores = el('l-cores');
  cores.innerHTML = '';
  CORES_LISTA.forEach((cor) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.background = cor;
    b.classList.toggle('ativa', cor === corEscolhida);
    b.addEventListener('click', () => {
      corEscolhida = cor;
      cores.querySelectorAll('button').forEach((x) => x.classList.toggle('ativa', x === b));
    });
    cores.appendChild(b);
  });
  el('dlg-lista').showModal();
  el('l-nome').select();
}

el('l-salvar').addEventListener('click', async () => {
  const nome = el('l-nome').value.trim();
  if (!nome) { el('l-msg').textContent = 'A lista precisa de um nome.'; return; }
  const status = el('l-status').value || null;
  // Só uma lista por status, senão o cartão não sabe para onde ir
  const outra = status && listas.find((l) => l.status_vinculado === status && l.id !== listaEditando.id);
  if (outra) { el('l-msg').textContent = `A lista "${outra.nome}" já está ligada a esse status.`; return; }
  const campos = { nome, status_vinculado: status, cor: corEscolhida };
  const { error } = await db.from('listas').update(campos).eq('id', listaEditando.id);
  if (error) { el('l-msg').textContent = 'Erro: ' + error.message; return; }
  Object.assign(listaEditando, campos);
  el('dlg-lista').close();
  desenhar();
});

el('l-cancelar').addEventListener('click', () => el('dlg-lista').close());
el('l-nome').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); el('l-salvar').click(); }
});

el('l-apagar').addEventListener('click', async () => {
  const qtd = cartoesDaLista(listaEditando.id).length;
  const aviso = qtd
    ? `Apagar a lista "${listaEditando.nome}"? Os ${qtd} cartões dela NÃO são apagados: voltam para a lista do status de cada um.`
    : `Apagar a lista "${listaEditando.nome}"?`;
  if (!confirm(aviso)) return;
  const { error } = await db.from('listas').delete().eq('id', listaEditando.id);
  if (error) { el('l-msg').textContent = 'Erro: ' + error.message; return; }
  el('dlg-lista').close();
  await carregarArea();
});

el('l-esq').addEventListener('click', () => moverListaUmPasso(listaEditando, -1));
el('l-dir').addEventListener('click', () => moverListaUmPasso(listaEditando, +1));

function moverListaUmPasso(lista, passo) {
  const i = listas.indexOf(lista);
  const j = i + passo;
  if (j < 0 || j >= listas.length) return;
  reordenarListas(i, j);
}

async function reordenarListas(de, para) {
  const [lista] = listas.splice(de, 1);
  listas.splice(para, 0, lista);
  const mudancas = [];
  listas.forEach((l, i) => {
    const ordem = (i + 1) * 1000;
    if (l.ordem !== ordem) { l.ordem = ordem; mudancas.push(l); }
  });
  foco.lista = para;
  desenhar();
  const r = await Promise.all(mudancas.map((l) => db.from('listas').update({ ordem: l.ordem }).eq('id', l.id)));
  const falha = r.find((x) => x.error);
  if (falha) erro('Erro ao reordenar listas', falha.error);
}

async function alternarRecolhida(lista) {
  lista.recolhida = !lista.recolhida;
  desenhar();
  const { error } = await db.from('listas').update({ recolhida: lista.recolhida }).eq('id', lista.id);
  if (error) erro('Erro ao recolher lista', error);
}


// =========================================================
// 11. CARTÃO ABERTO
// =========================================================
function abrirCartao(id, campoInicial) {
  const t = tarefas.get(id);
  if (!t) return;
  cartaoAberto = t;
  el('c-msg').textContent = '';

  const sel = el('c-lista');
  sel.innerHTML = '';
  listas.forEach((l) => sel.add(new Option(l.nome, l.id)));
  sel.value = listaEfetiva(t)?.id ?? '';

  el('c-fonte').hidden = t.fonte !== 'claude';
  el('c-titulo').value = t.titulo;
  ajustarAlturaTitulo();
  el('c-descricao').value = t.descricao || '';

  const cat = el('c-categoria');
  cat.innerHTML = '<option value="">(sem categoria)</option>';
  categorias.filter((c) => c.area_id === (t.area_id ?? areaAtual)).forEach((c) => cat.add(new Option(c.nome, c.id)));
  cat.value = t.categoria_id ?? '';

  el('c-prazo').value = t.prazo || '';
  el('c-lembrete').value = paraCampoLocal(t.lembrete);
  marcarQuadrante();
  atualizarBotaoPlay();
  el('c-concluir').textContent = t.status === 'concluida' ? '↺ Reabrir' : '✓ Concluir';

  el('dlg-cartao').showModal();
  ajustarAlturaTitulo();   // só dá para medir a altura com a janela aberta
  carregarChecklist();
  carregarTempoTotal();
  if (campoInicial) el(campoInicial).focus();
  else el('c-titulo').blur();
}

function ajustarAlturaTitulo() {
  const t = el('c-titulo');
  t.style.height = 'auto';
  t.style.height = t.scrollHeight + 'px';
}

function marcarQuadrante() {
  el('c-quadrante').querySelectorAll('button').forEach((b) => {
    b.classList.toggle('ativo', Number(b.dataset.q) === cartaoAberto?.quadrante);
  });
}

// Salva um campo da janela (só se mudou)
async function salvarCampo(campo, valor) {
  if (!cartaoAberto || cartaoAberto[campo] === valor) return;
  const campos = { [campo]: valor };
  // Mudou o lembrete? Precisa poder apitar de novo (mesma regra do app)
  if (campo === 'lembrete') campos.lembrete_enviado_em = null;
  const ok = await atualizarCampos(cartaoAberto.id, campos);
  if (!ok) el('c-msg').textContent = 'Não consegui salvar.';
}

el('c-titulo').addEventListener('input', ajustarAlturaTitulo);
el('c-titulo').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
});
el('c-titulo').addEventListener('blur', () => {
  const v = el('c-titulo').value.trim();
  if (v) salvarCampo('titulo', v); else el('c-titulo').value = cartaoAberto.titulo;
});
el('c-descricao').addEventListener('blur', () => salvarCampo('descricao', el('c-descricao').value.trim() || null));
el('c-categoria').addEventListener('change', (e) => salvarCampo('categoria_id', e.target.value ? Number(e.target.value) : null));
el('c-prazo').addEventListener('change', (e) => salvarCampo('prazo', e.target.value || null));
el('c-lembrete').addEventListener('change', (e) => {
  const novo = doCampoLocal(e.target.value);
  const antes = cartaoAberto.lembrete ? new Date(cartaoAberto.lembrete).getTime() : null;
  const depois = novo ? new Date(novo).getTime() : null;
  if (antes !== depois) salvarCampo('lembrete', novo);
});
el('c-quadrante').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const q = Number(b.dataset.q);
  salvarCampo('quadrante', cartaoAberto.quadrante === q ? null : q).then(marcarQuadrante);
});
el('c-lista').addEventListener('change', (e) => {
  moverCartao(cartaoAberto.id, Number(e.target.value), 0);
  el('c-concluir').textContent = cartaoAberto.status === 'concluida' ? '↺ Reabrir' : '✓ Concluir';
});

// Fechar a janela: salva o que estava sendo digitado
el('dlg-cartao').addEventListener('close', () => {
  if (!cartaoAberto) return;
  const titulo = el('c-titulo').value.trim();
  if (titulo && titulo !== cartaoAberto.titulo) salvarCampo('titulo', titulo);
  const desc = el('c-descricao').value.trim() || null;
  if (desc !== (cartaoAberto.descricao ?? null)) salvarCampo('descricao', desc);
  cartaoAberto = null;
  document.querySelector(`.cartao[data-id="${foco.cartao}"]`)?.focus();
});
el('c-fechar').addEventListener('click', () => el('dlg-cartao').close());

el('c-concluir').addEventListener('click', async () => {
  const t = cartaoAberto;
  el('dlg-cartao').close();
  if (t.status === 'concluida') {
    const aFazer = listaDoStatus('aberta') || listas[0];
    if (aFazer) await moverCartao(t.id, aFazer.id, 0);
  } else {
    await concluirCartao(t.id);
  }
});

el('c-apagar').addEventListener('click', async () => {
  if (!confirm('Apagar esta pendência de vez? Subtarefas e tempos dela também somem.')) return;
  const id = cartaoAberto.id;
  if (cronometroAtivo?.tarefa_id === id) { cronometroAtivo = null; atualizarPilulaCronometro(); }
  const { error } = await db.from('tarefas').delete().eq('id', id);
  if (error) { el('c-msg').textContent = 'Erro ao apagar: ' + error.message; return; }
  cartaoAberto = null;
  el('dlg-cartao').close();
  tarefas.delete(id);
  foco.cartao = null;
  desenhar();
});

// ---------- Checklist (tabela subtarefas) ----------
async function carregarChecklist() {
  const id = cartaoAberto.id;
  const { data, error } = await db.from('subtarefas')
    .select('id, texto, feita, ordem').eq('tarefa_id', id).order('ordem').order('id');
  if (error) return erro('Erro ao carregar checklist', error);
  if (cartaoAberto?.id !== id) return;
  desenharChecklist(data);
}

function desenharChecklist(itens) {
  const ul = el('c-checklist');
  ul.innerHTML = '';
  itens.forEach((s) => {
    const li = document.createElement('li');
    li.classList.toggle('feita', s.feita);
    const caixa = document.createElement('input');
    caixa.type = 'checkbox';
    caixa.checked = s.feita;
    caixa.addEventListener('change', async () => {
      const { error } = await db.from('subtarefas').update({ feita: caixa.checked }).eq('id', s.id);
      if (error) return erro('Erro no checklist', error);
      s.feita = caixa.checked;
      desenharChecklist(itens);
    });
    const texto = document.createElement('span');
    texto.textContent = s.texto;
    const apagar = document.createElement('button');
    apagar.type = 'button';
    apagar.textContent = '✕';
    apagar.title = 'Apagar item';
    apagar.addEventListener('click', async () => {
      const { error } = await db.from('subtarefas').delete().eq('id', s.id);
      if (error) return erro('Erro no checklist', error);
      desenharChecklist(itens.filter((x) => x !== s));
    });
    li.append(caixa, texto, apagar);
    ul.appendChild(li);
  });

  const feitas = itens.filter((s) => s.feita).length;
  el('c-check-cont').textContent = itens.length ? `${feitas}/${itens.length}` : '';
  const barra = el('c-check-barra');
  barra.style.width = itens.length ? `${(feitas / itens.length) * 100}%` : '0';
  barra.classList.toggle('cheia', itens.length > 0 && feitas === itens.length);

  // Atualiza o selo ☑ no cartão do quadro
  if (cartaoAberto) {
    checklistResumo[cartaoAberto.id] = { total: itens.length, feitas };
    const antigo = document.querySelector(`.cartao[data-id="${cartaoAberto.id}"]`);
    if (antigo) antigo.replaceWith(desenharCartao(cartaoAberto));
  }
  ultimoChecklist = itens;
}

el('c-nova-sub').addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const texto = e.target.value.trim();
  if (!texto) return;
  e.target.value = '';
  const ordem = ultimoChecklist.reduce((m, s) => Math.max(m, s.ordem), 0) + 1;
  const { data, error } = await db.from('subtarefas')
    .insert({ tarefa_id: cartaoAberto.id, texto, ordem })
    .select('id, texto, feita, ordem').single();
  if (error) return erro('Erro ao adicionar item', error);
  desenharChecklist([...ultimoChecklist, data]);
});


// =========================================================
// 12. CRONÔMETRO (mesma regra do app: só um rodando por vez)
// =========================================================
async function carregarCronometroAtivo() {
  const { data, error } = await db.from('registros_tempo')
    .select('id, tarefa_id, inicio, tarefas(titulo)').is('fim', null).maybeSingle();
  if (error) return console.error('Erro ao ler cronômetro:', error);
  cronometroAtivo = data
    ? { id: data.id, tarefa_id: data.tarefa_id, inicio: data.inicio, titulo: data.tarefas?.titulo }
    : null;
}

async function iniciarCronometro(tarefaId) {
  await pararCronometro();
  const { error } = await db.from('registros_tempo').insert({ tarefa_id: tarefaId });
  if (error) return erro('Erro ao iniciar cronômetro', error);
  await carregarCronometroAtivo();
  desenhar();
  if (cartaoAberto) { atualizarBotaoPlay(); carregarTempoTotal(); }
}

async function pararCronometro() {
  if (!cronometroAtivo) return;
  const { error } = await db.from('registros_tempo')
    .update({ fim: new Date().toISOString() }).eq('id', cronometroAtivo.id);
  if (error) return erro('Erro ao pausar cronômetro', error);
  cronometroAtivo = null;
  desenhar();
  if (cartaoAberto) { atualizarBotaoPlay(); carregarTempoTotal(); }
}

async function alternarCronometro(id) {
  if (cronometroAtivo?.tarefa_id === id) await pararCronometro();
  else await iniciarCronometro(id);
}

let intervaloRelogio = null;
function atualizarPilulaCronometro() {
  clearInterval(intervaloRelogio);
  el('cron-pilula').hidden = !cronometroAtivo;
  if (!cronometroAtivo) return;
  el('cron-titulo').textContent = cronometroAtivo.titulo ?? 'Tarefa';
  const tique = () => {
    el('cron-tempo').textContent = relogio((Date.now() - new Date(cronometroAtivo.inicio)) / 1000);
  };
  tique();
  intervaloRelogio = setInterval(tique, 1000);
}
el('cron-pilula').addEventListener('click', pararCronometro);

function atualizarBotaoPlay() {
  const rodando = cartaoAberto && cronometroAtivo?.tarefa_id === cartaoAberto.id;
  el('c-play').textContent = rodando ? '⏸ Pausar' : '▶ Iniciar';
  el('c-play').classList.toggle('rodando', !!rodando);
}
el('c-play').addEventListener('click', () => alternarCronometro(cartaoAberto.id));

async function carregarTempoTotal() {
  const id = cartaoAberto.id;
  const { data, error } = await db.from('registros_tempo').select('inicio, fim').eq('tarefa_id', id);
  if (error || cartaoAberto?.id !== id) return;
  const seg = data.reduce((s, r) => s + ((r.fim ? new Date(r.fim) : new Date()) - new Date(r.inicio)) / 1000, 0);
  el('c-tempo-total').textContent = duracao(seg);
}


// =========================================================
// 13. FILTROS
// =========================================================
el('busca').addEventListener('input', (e) => { filtro.busca = e.target.value.trim().toLowerCase(); desenhar(); });
el('busca').addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
});
el('filtro-categoria').addEventListener('change', (e) => { filtro.categoria = e.target.value; desenhar(); });
el('filtro-quadrante').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const q = Number(b.dataset.q);
  if (filtro.quadrantes.has(q)) filtro.quadrantes.delete(q); else filtro.quadrantes.add(q);
  b.classList.toggle('ativo', filtro.quadrantes.has(q));
  desenhar();
});


// =========================================================
// 14. OPÇÕES E AJUDA
// =========================================================
el('btn-opcoes').addEventListener('click', () => {
  el('op-cron-fazendo').checked = opcoes.cronAoFazer;
  el('op-dias-feito').value = opcoes.diasFeito;
  el('dlg-opcoes').showModal();
});
el('op-cron-fazendo').addEventListener('change', (e) => { opcoes.cronAoFazer = e.target.checked; salvarOpcoes(); });
el('op-dias-feito').addEventListener('change', (e) => {
  opcoes.diasFeito = Math.min(90, Math.max(1, Number(e.target.value) || 14));
  salvarOpcoes();
  carregarArea();
});
el('btn-ajuda').addEventListener('click', () => el('dlg-ajuda').showModal());


// =========================================================
// 15. TECLADO
// =========================================================
function focarCartao(id) {
  foco.cartao = id;
  const t = tarefas.get(id);
  const lista = t && listaEfetiva(t);
  if (lista) foco.lista = listas.indexOf(lista);
  document.querySelectorAll('.cartao.foco, .lista.foco').forEach((x) => x.classList.remove('foco'));
  const c = document.querySelector(`.cartao[data-id="${id}"]`);
  if (c) { c.classList.add('foco'); c.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}

function focarLista(i) {
  foco.lista = Math.max(0, Math.min(listas.length - 1, i));
  const vis = visiveisDaLista(listas[foco.lista]?.id);
  foco.cartao = null;
  document.querySelectorAll('.cartao.foco, .lista.foco').forEach((x) => x.classList.remove('foco'));
  return vis;
}

function idsVisiveis(i) { return visiveisDaLista(listas[i]?.id).map((t) => t.id); }

function andarHorizontal(passo) {
  if (!listas.length) return;
  const atualIds = idsVisiveis(foco.lista);
  const pos = Math.max(0, atualIds.indexOf(foco.cartao));
  let i = foco.lista + passo;
  // pula listas recolhidas
  while (listas[i]?.recolhida) i += passo;
  if (i < 0 || i >= listas.length) return;
  const vis = focarLista(i);
  if (vis.length) focarCartao(vis[Math.min(pos, vis.length - 1)].id);
  else {
    const caixa = document.querySelector(`.lista[data-lista="${listas[i].id}"]`);
    caixa?.classList.add('foco');
    caixa?.scrollIntoView({ inline: 'nearest' });
  }
}

function andarVertical(passo) {
  const ids = idsVisiveis(foco.lista);
  if (!ids.length) return;
  const pos = ids.indexOf(foco.cartao);
  const novo = pos === -1 ? 0 : Math.max(0, Math.min(ids.length - 1, pos + passo));
  focarCartao(ids[novo]);
}

function moverFocadoParaLista(passo) {
  if (!foco.cartao) return;
  let i = foco.lista + passo;
  if (i < 0 || i >= listas.length) return;
  moverCartao(foco.cartao, listas[i].id, 0);
}

function moverFocadoNaLista(passo) {
  if (!foco.cartao) return;
  const ids = idsVisiveis(foco.lista);
  const pos = ids.indexOf(foco.cartao);
  const novo = pos + passo;
  if (pos === -1 || novo < 0 || novo >= ids.length) return;
  moverCartao(foco.cartao, listas[foco.lista].id, novo);
}

document.addEventListener('keydown', (e) => {
  if (el('tela-quadro').hidden) return;
  if (document.querySelector('dialog[open]')) return;          // janela aberta: o teclado é dela
  const alvo = e.target;
  if (alvo.matches('input, textarea, select, [contenteditable]')) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  const k = e.key;
  const feito = () => e.preventDefault();

  if (k === 'ArrowRight' || k === 'l') { feito(); andarHorizontal(1); }
  else if (k === 'ArrowLeft' || k === 'h') { feito(); andarHorizontal(-1); }
  else if ((k === 'ArrowDown' || k === 'j') && e.shiftKey) { feito(); moverFocadoNaLista(1); }
  else if ((k === 'ArrowUp' || k === 'k') && e.shiftKey) { feito(); moverFocadoNaLista(-1); }
  else if (k === 'ArrowDown' || k === 'j') { feito(); andarVertical(1); }
  else if (k === 'ArrowUp' || k === 'k') { feito(); andarVertical(-1); }
  else if (k === 'J') { feito(); moverFocadoNaLista(1); }
  else if (k === 'K') { feito(); moverFocadoNaLista(-1); }
  else if (k === 'Enter' && foco.cartao) { feito(); abrirCartao(foco.cartao); }
  else if (k === 'd' && foco.cartao) { feito(); abrirCartao(foco.cartao, 'c-prazo'); }
  else if (k === 'n') {
    feito();
    const lista = listas[foco.lista];
    const caixa = lista && document.querySelector(`.lista[data-lista="${lista.id}"] .add-cartao`);
    if (caixa) abrirNovoCartao(lista, caixa);
  }
  else if (k === 'N') { feito(); const c = document.querySelector('.nova-lista'); if (c) abrirNovaLista(c); }
  else if (k === 'e' && listas[foco.lista]) { feito(); abrirMenuLista(listas[foco.lista]); }
  else if (k === ',' || k === '<') { feito(); moverFocadoParaLista(-1); }
  else if (k === '.' || k === '>') { feito(); moverFocadoParaLista(1); }
  else if (k === 'c' && foco.cartao) { feito(); concluirCartao(foco.cartao); }
  else if (k === ' ' && foco.cartao) { feito(); alternarCronometro(foco.cartao); }
  else if (/^[0-4]$/.test(k) && foco.cartao) {
    feito();
    atualizarCampos(foco.cartao, { quadrante: k === '0' ? null : Number(k) });
  }
  else if (k === '/' || k === 'f') { feito(); el('busca').focus(); el('busca').select(); }
  else if (k === 'a' && areas.length > 1) {
    feito();
    const i = areas.findIndex((a) => a.id === areaAtual);
    trocarArea(areas[(i + 1) % areas.length].id);
  }
  else if (k === '?') { feito(); el('dlg-ajuda').showModal(); }
  else if (k === 'Escape') {
    foco.cartao = null;
    document.querySelectorAll('.cartao.foco').forEach((x) => x.classList.remove('foco'));
  }
});

// Voltou para a aba (ex.: mexeu no celular): recarrega para ficar igual
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !el('tela-quadro').hidden && !document.querySelector('dialog[open]')) {
    carregarArea();
  }
});

iniciar();
