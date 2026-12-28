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
  'origem, solicitante, recorrencia, criado_em, concluido_em, lista_id, posicao, fonte, ' +
  'responsavel, projeto_id, frente_id, escopo, pauta';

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
let projetos = [];             // para a etiqueta do projeto no cartão (tela Projetos)
let frentes = [];
let listas = [];               // listas da área atual, em ordem
let tarefas = new Map();       // id → tarefa
let checklistResumo = {};      // tarefa_id → { total, feitas }
let cronometroAtivo = null;    // { id, tarefa_id, inicio, titulo }
let filtro = { busca: '', categoria: '', quadrantes: new Set(), escopo: '', idade: 0 };
let foco = { lista: 0, cartao: null, grupo: null };   // para navegar pelo teclado
// Grupos por categoria abertos na lista "A fazer" (o resto fica recolhido).
// Chave: "área:categoria" (categoria 0 = sem categoria). Guardado neste navegador.
const gruposAbertos = new Set(JSON.parse(localStorage.getItem('quadro-grupos-abertos') || '[]'));
const salvarGrupos = () => localStorage.setItem('quadro-grupos-abertos', JSON.stringify([...gruposAbertos]));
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
  await carregarProjetos();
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
  foco = { lista: 0, cartao: null, grupo: null };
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

// Projetos e frentes: só para mostrar no cartão e escolher na janela
async function carregarProjetos() {
  const [p, f] = await Promise.all([
    db.from('projetos').select('id, nome, escopo, status, area_id').order('ordem'),
    db.from('frentes').select('id, projeto_id, nome').order('ordem'),
  ]);
  if (p.error || f.error) return console.error('Erro ao carregar projetos', p.error || f.error);
  projetos = p.data;
  frentes = f.data;
}
const projetoDe = (t) => projetos.find((p) => p.id === t.projeto_id);
const frenteDe = (t) => frentes.find((f) => f.id === t.frente_id);
// Tarefa de projeto herda o escopo do projeto; tarefa solta tem o próprio
const escopoDaTarefa = (t) => (t.projeto_id ? projetoDe(t)?.escopo : t.escopo) || '';
const idadeDias = (t) => Math.round((new Date(hojeISO() + 'T12:00:00') - new Date(t.criado_em.slice(0, 10) + 'T12:00:00')) / 86400000);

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
  if (filtro.escopo === 'sem' && escopoDaTarefa(t)) return false;
  if (filtro.escopo && filtro.escopo !== 'sem' && escopoDaTarefa(t) !== filtro.escopo) return false;
  if (filtro.idade && (t.status === 'concluida' || idadeDias(t) < filtro.idade)) return false;
  if (filtro.busca) {
    const texto = `${t.titulo} ${t.descricao || ''} ${t.solicitante || ''} ${projetoDe(t)?.nome || ''} ${t.responsavel || ''}`.toLowerCase();
    if (!texto.includes(filtro.busca)) return false;
  }
  return true;
}
const visiveisDaLista = (listaId) => cartoesDaLista(listaId).filter(passaFiltro);


// =========================================================
// 6b. GRUPOS POR CATEGORIA (só na lista ligada ao status "aberta")
// =========================================================
// A lista "A fazer" é onde as pendências acumulam, então lá os cartões
// ficam separados por categoria, cada grupo com seta para recolher.
const listaAgrupada = (lista) => lista?.status_vinculado === 'aberta';
const chaveGrupo = (categoriaId) => `${areaAtual}:${categoriaId ?? 0}`;
const filtroLigado = () => !!(filtro.busca || filtro.categoria || filtro.quadrantes.size || filtro.escopo || filtro.idade);

// Grupo está aberto? Com filtro ligado, abre sozinho os que têm resultado
function grupoAberto(categoriaId, qtdVisivel) {
  return gruposAbertos.has(chaveGrupo(categoriaId)) || (filtroLigado() && qtdVisivel > 0);
}

function alternarGrupo(categoriaId) {
  const chave = chaveGrupo(categoriaId);
  if (gruposAbertos.has(chave)) gruposAbertos.delete(chave); else gruposAbertos.add(chave);
  salvarGrupos();
  desenhar();
}

// Monta os grupos: "Sem categoria" primeiro, depois as categorias da área.
// Sem filtro, mostra também os grupos vazios (servem para soltar cartões).
function gruposDaLista(lista) {
  const visiveis = visiveisDaLista(lista.id);
  const grupos = [{ categoriaId: null, nome: 'Sem categoria', cor: null }];
  categorias.filter((c) => c.area_id === areaAtual)
    .forEach((c) => grupos.push({ categoriaId: c.id, nome: c.nome, cor: c.cor }));
  // cartão com categoria de outra área ou desativada também ganha grupo
  visiveis.forEach((t) => {
    if (t.categoria_id != null && !grupos.some((g) => g.categoriaId === t.categoria_id)) {
      const c = categorias.find((x) => x.id === t.categoria_id);
      grupos.push({ categoriaId: t.categoria_id, nome: c ? c.nome : 'Categoria desativada', cor: c?.cor });
    }
  });
  grupos.forEach((g) => { g.cartoes = visiveis.filter((t) => (t.categoria_id ?? null) === g.categoriaId); });
  return filtroLigado() ? grupos.filter((g) => g.cartoes.length) : grupos;
}

function desenharGrupo(lista, g) {
  const aberto = grupoAberto(g.categoriaId, g.cartoes.length);
  const caixa = document.createElement('div');
  caixa.className = 'grupo';

  const cab = document.createElement('div');
  cab.className = 'grupo-cab';
  cab.dataset.grupo = g.categoriaId ?? 0;
  cab.classList.toggle('foco', foco.grupo === (g.categoriaId ?? 0) && listas[foco.lista]?.id === lista.id && !foco.cartao);
  cab.title = 'Abrir / fechar (Enter ou G)';
  const seta = document.createElement('span');
  seta.className = 'seta';
  seta.textContent = aberto ? '▾' : '▸';
  const bolinha = document.createElement('span');
  bolinha.className = 'bolinha';
  bolinha.style.background = g.cor || 'var(--suave)';
  const nome = document.createElement('span');
  nome.className = 'nome';
  nome.textContent = g.nome;
  const cont = document.createElement('span');
  cont.className = 'cont';
  cont.textContent = g.cartoes.length;
  const mais = document.createElement('button');
  mais.type = 'button';
  mais.textContent = '+';
  mais.title = 'Novo cartão nesta categoria';
  mais.addEventListener('click', (e) => {
    e.stopPropagation();
    const add = document.querySelector(`.lista[data-lista="${lista.id}"] .add-cartao`);
    if (add) abrirNovoCartao(lista, add, g.categoriaId);
  });
  cab.append(seta, bolinha, nome, cont, mais);
  cab.addEventListener('click', () => alternarGrupo(g.categoriaId));

  // Área dos cartões do grupo. Fechado, fica vazia mas ainda recebe
  // cartões arrastados (cai no topo do grupo e muda a categoria).
  const area = document.createElement('div');
  area.className = 'grupo-cartoes' + (aberto ? '' : ' fechado');
  area.dataset.lista = lista.id;
  area.dataset.categoria = g.categoriaId ?? '';
  if (aberto) g.cartoes.forEach((t) => area.appendChild(desenharCartao(t, true)));
  ligarArrastar(area);

  caixa.append(cab, area);
  return caixa;
}

// Liga o arrastar de cartões num container (lista inteira ou grupo)
function ligarArrastar(area) {
  sortables.push(Sortable.create(area, {
    group: 'cartoes', animation: 150,
    delay: 180, delayOnTouchOnly: true,   // no celular, segurar um pouco para arrastar
    ghostClass: 'sortable-ghost', dragClass: 'sortable-drag',
    emptyInsertThreshold: 12,
    onStart: () => document.body.classList.add('arrastando'),
    onEnd: (ev) => {
      document.body.classList.remove('arrastando');
      const id = Number(ev.item.dataset.id);
      const destino = Number(ev.to.dataset.lista);
      if (ev.from === ev.to && ev.oldIndex === ev.newIndex) return;
      // no grupo: '' = sem categoria; fora de grupo: undefined = não muda
      const cat = ev.to.dataset.categoria;
      const categoria = cat === undefined ? undefined : (cat === '' ? null : Number(cat));
      moverCartao(id, destino, ev.newIndex, categoria);
    },
  }));
}


// =========================================================
// 7. DESENHAR O QUADRO
// =========================================================
let sortables = [];

// ---------- Celular: uma lista por vez ----------
const telaCelular = window.matchMedia('(max-width: 700px)');
const ehCelular = () => telaCelular.matches;
// Índice da lista mostrada no celular (começa na "A fazer")
let listaCelular = Number(localStorage.getItem('quadro-lista-celular'));
function indiceCelular() {
  if (!Number.isInteger(listaCelular) || listaCelular < 0 || listaCelular >= listas.length) {
    const i = listas.findIndex((l) => l.status_vinculado === 'aberta');
    listaCelular = i === -1 ? 0 : i;
  }
  return listaCelular;
}
function mostrarListaCelular(i) {
  if (i < 0 || i >= listas.length) return;
  listaCelular = i;
  localStorage.setItem('quadro-lista-celular', i);
  foco.lista = i;
  desenhar();
}
function desenharAbasListas() {
  const nav = el('abas-listas');
  nav.innerHTML = '';
  const atual = indiceCelular();
  listas.forEach((l, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = i === atual ? 'atual' : '';
    b.style.setProperty('--cor-lista', l.cor || '#a78bfa');
    b.append(l.nome);
    const c = document.createElement('span');
    c.className = 'cont';
    c.textContent = visiveisDaLista(l.id).length;
    b.append(c);
    b.addEventListener('click', () => mostrarListaCelular(i));
    nav.appendChild(b);
  });
  nav.querySelector('.atual')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}
// Deslizar o dedo para o lado troca de lista
let toqueInicio = null;
el('quadro').addEventListener('touchstart', (e) => {
  if (!ehCelular() || e.touches.length !== 1) return;
  toqueInicio = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });
el('quadro').addEventListener('touchend', (e) => {
  if (!toqueInicio || !ehCelular()) return;
  const dx = e.changedTouches[0].clientX - toqueInicio.x;
  const dy = e.changedTouches[0].clientY - toqueInicio.y;
  toqueInicio = null;
  if (Math.abs(dx) > 70 && Math.abs(dy) < 50) mostrarListaCelular(indiceCelular() + (dx < 0 ? 1 : -1));
}, { passive: true });
telaCelular.addEventListener('change', () => desenhar());
el('btn-filtros').addEventListener('click', () => el('filtros-caixa').classList.toggle('abertos'));

// Botão "mover para" do cartão (celular): lista as outras listas
function abrirMover(id) {
  const t = tarefas.get(id);
  if (!t) return;
  const atual = listaEfetiva(t);
  el('mv-titulo').textContent = t.titulo;
  const caixa = el('mv-opcoes');
  caixa.innerHTML = '';
  listas.filter((l) => l !== atual).forEach((l) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.setProperty('--cor-lista', l.cor || '#a78bfa');
    b.textContent = l.nome;
    b.addEventListener('click', async () => {
      el('dlg-mover').close();
      await moverCartao(id, l.id, 0);
      avisar(`Movido para ${l.nome}.`);
    });
    caixa.appendChild(b);
  });
  el('dlg-mover').showModal();
}

function desenhar() {
  sortables.forEach((s) => s.destroy());
  sortables = [];
  const quadro = el('quadro');
  quadro.innerHTML = '';

  if (foco.lista >= listas.length) foco.lista = Math.max(0, listas.length - 1);

  listas.forEach((lista, i) => quadro.appendChild(desenharLista(lista, i)));
  quadro.appendChild(desenharNovaLista());
  if (ehCelular()) {   // uma lista por vez; arrastar fica desligado (mover é pelo botão)
    const atual = indiceCelular();
    quadro.querySelectorAll('.lista').forEach((x, i) => x.classList.toggle('atual', i === atual));
    desenharAbasListas();
    sortables.forEach((s) => s.option('disabled', true));
    atualizarPilulaCronometro();
    return;
  }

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
  caixa.classList.toggle('foco', indice === foco.lista && !foco.cartao && foco.grupo === null);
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

  // Cartões: na lista agrupada vão dentro dos grupos de categoria
  const area = document.createElement('div');
  area.className = 'cartoes';
  area.dataset.lista = lista.id;
  if (listaAgrupada(lista)) {
    area.classList.add('agrupada');
    gruposDaLista(lista).forEach((g) => area.appendChild(desenharGrupo(lista, g)));
  } else {
    visiveis.forEach((t) => area.appendChild(desenharCartao(t)));
    ligarArrastar(area);
  }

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

function desenharCartao(t, dentroDeGrupo = false) {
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
  if (cat && !dentroDeGrupo) {   // dentro do grupo a categoria já está no cabeçalho
    const e = document.createElement('span');
    e.className = 'etiqueta';
    e.style.background = cat.cor || 'var(--suave)';
    e.textContent = cat.nome;
    etiquetas.appendChild(e);
  }
  const proj = projetoDe(t);
  if (proj) {   // etiqueta discreta do projeto (e da frente)
    const e = document.createElement('span');
    e.className = 'etiqueta projeto';
    const fr = frenteDe(t);
    e.textContent = '◆ ' + proj.nome + (fr ? ' › ' + fr.nome : '');
    e.title = 'Projeto' + (fr ? ' › frente' : '');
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
  if (t.responsavel) selo('→ ' + t.responsavel, '', 'Responsável');
  if (t.pauta) selo('🗣', '', 'Levar pro one-on-one com o gerente');
  if (t.status !== 'concluida') {   // há quantos dias está aberta
    const d = idadeDias(t);
    selo(d === 0 ? 'hoje' : `${d} d`, d >= 60 ? 'atrasado' : d >= 30 ? 'hoje' : '',
      `Aberta há ${d} dia(s), incluída em ${new Date(t.criado_em).toLocaleDateString('pt-BR')}`);
  }
  if (t.fonte === 'claude') selo('Claude', 'claude', 'Gravada pelo Claude');
  if (badges.children.length) c.appendChild(badges);

  // Celular: botão para mover sem arrastar
  const mover = document.createElement('button');
  mover.type = 'button';
  mover.className = 'btn-mover';
  mover.textContent = '⇄';
  mover.title = 'Mover para outra lista';
  mover.setAttribute('aria-label', 'Mover para outra lista');
  mover.addEventListener('click', (e) => { e.stopPropagation(); abrirMover(t.id); });
  c.appendChild(mover);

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
// categoria: só na lista agrupada. É a categoria do grupo onde o cartão
// caiu (null = sem categoria); se vier undefined, o cartão fica no grupo dele.
async function moverCartao(id, listaDestinoId, posVisivel, categoria) {
  const t = tarefas.get(id);
  const lista = listas.find((l) => l.id === listaDestinoId);
  if (!t || !lista) return;
  const agrupada = listaAgrupada(lista);
  if (agrupada && categoria === undefined) {
    // veio pelo teclado ou pela janela: fica no grupo dele, e o grupo abre para o cartão aparecer
    categoria = t.categoria_id ?? null;
    gruposAbertos.add(chaveGrupo(categoria));
    salvarGrupos();
  }

  // 1) Nova ordem completa da lista de destino.
  // Na lista agrupada, a posição conta só entre os cartões do grupo.
  const completa = cartoesDaLista(lista.id).filter((x) => x.id !== id);
  let visiveis = completa.filter(passaFiltro);
  if (agrupada) visiveis = visiveis.filter((x) => (x.categoria_id ?? null) === categoria);
  let indice = completa.length;
  if (posVisivel < visiveis.length) indice = completa.indexOf(visiveis[posVisivel]);
  else if (agrupada && visiveis.length) indice = completa.indexOf(visiveis.at(-1)) + 1;
  completa.splice(indice, 0, t);

  // 2) Status: a lista pode estar ligada a um status
  const statusAntes = t.status;
  const campos = { lista_id: lista.id };
  // Soltou em outro grupo: troca a categoria
  if (agrupada && categoria !== (t.categoria_id ?? null)) campos.categoria_id = categoria;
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
  foco.grupo = null;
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
    projeto_id: t.projeto_id, frente_id: t.frente_id, escopo: t.escopo, responsavel: t.responsavel,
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
// categoria: undefined = usa o filtro (se tiver); null = sem categoria; número = essa
function abrirNovoCartao(lista, caixa, categoria) {
  caixa.innerHTML = '';
  const txt = document.createElement('textarea');
  txt.rows = 2;
  const nomeCat = categoria ? categorias.find((c) => c.id === categoria)?.nome : null;
  txt.placeholder = (nomeCat ? `Novo cartão em ${nomeCat}` : 'Título do cartão') + ' (Enter salva, Esc cancela)';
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
    await criarCartao(lista, titulo, categoria);
    // continua com a caixinha aberta para gravar vários seguidos (como no Trello)
    const nova = document.querySelector(`.lista[data-lista="${lista.id}"] .add-cartao`);
    if (nova) abrirNovoCartao(lista, nova, categoria);
  };
  ok.addEventListener('click', salvar);
  cancelar.addEventListener('click', desenhar);
  txt.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); salvar(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); desenhar(); }
  });
}

async function criarCartao(lista, titulo, categoria) {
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
    categoria_id: categoria !== undefined ? categoria : (filtro.categoria ? Number(filtro.categoria) : null),
  };
  const { data, error } = await db.from('tarefas').insert(nova).select(CAMPOS_TAREFA).single();
  if (error) return erro('Erro ao criar cartão', error);
  tarefas.set(data.id, data);
  foco.cartao = data.id;
  foco.grupo = null;
  // na lista agrupada, abre o grupo do cartão novo para ele aparecer
  if (listaAgrupada(lista)) { gruposAbertos.add(chaveGrupo(data.categoria_id)); salvarGrupos(); }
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
    foco = { lista: listas.length - 1, cartao: null, grupo: null };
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
  preencherProjetoNaJanela(t);
  el('c-responsavel').value = t.responsavel || '';
  el('c-pauta').checked = !!t.pauta;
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

// Projeto, frente e escopo na janela do cartão
function preencherProjetoNaJanela(t) {
  const sp = el('c-projeto');
  sp.innerHTML = '<option value="">(sem projeto)</option>';
  projetos.filter((p) => p.status !== 'concluido' || p.id === t.projeto_id)
    .forEach((p) => sp.add(new Option(p.nome, p.id)));
  sp.value = t.projeto_id ?? '';
  const sf = el('c-frente');
  sf.innerHTML = '<option value="">(sem frente)</option>';
  frentes.filter((f) => f.projeto_id === t.projeto_id).forEach((f) => sf.add(new Option(f.nome, f.id)));
  sf.value = t.frente_id ?? '';
  el('bloco-frente').hidden = !t.projeto_id;
  // Escopo: tarefa de projeto herda; só a solta escolhe
  const p = projetoDe(t);
  el('c-escopo').hidden = !!p;
  el('c-escopo-herdado').hidden = !p;
  el('c-escopo-herdado').textContent = p ? 'herda do projeto: ' + ({ pcp: 'Escopo PCP', melhoria: 'Melhoria contínua' }[p.escopo] || 'sem escopo') : '';
  el('c-escopo').value = t.escopo || '';
}
el('c-projeto').addEventListener('change', async (e) => {
  const id = e.target.value ? Number(e.target.value) : null;
  await salvarCampo('projeto_id', id);
  if (cartaoAberto?.frente_id && frenteDe(cartaoAberto)?.projeto_id !== id) await salvarCampo('frente_id', null);
  if (cartaoAberto) preencherProjetoNaJanela(cartaoAberto);
});
el('c-frente').addEventListener('change', (e) => salvarCampo('frente_id', e.target.value ? Number(e.target.value) : null));
el('c-escopo').addEventListener('change', (e) => salvarCampo('escopo', e.target.value || null));
el('c-responsavel').addEventListener('change', (e) => salvarCampo('responsavel', e.target.value.trim() || null));
el('c-pauta').addEventListener('change', (e) => salvarCampo('pauta', e.target.checked));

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
el('filtro-escopo').addEventListener('change', (e) => { filtro.escopo = e.target.value; desenhar(); });
el('filtro-idade').addEventListener('change', (e) => { filtro.idade = Number(e.target.value) || 0; desenhar(); });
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
// A navegação usa o que está NA TELA (DOM): cartões e, na lista agrupada,
// também os cabeçalhos dos grupos. Assim grupo fechado é pulado sozinho.
function limparFoco() {
  document.querySelectorAll('.cartao.foco, .lista.foco, .grupo-cab.foco').forEach((x) => x.classList.remove('foco'));
}
const caixaDaLista = (i) => document.querySelector(`.lista[data-lista="${listas[i]?.id}"]`);
// itens navegáveis da lista i, na ordem da tela
const itensDaLista = (i) => [...(caixaDaLista(i)?.querySelectorAll('.cartao, .grupo-cab') ?? [])];

function focarCartao(id) {
  foco.cartao = id;
  foco.grupo = null;
  const t = tarefas.get(id);
  const lista = t && listaEfetiva(t);
  if (lista) foco.lista = listas.indexOf(lista);
  limparFoco();
  const c = document.querySelector(`.cartao[data-id="${id}"]`);
  if (c) { c.classList.add('foco'); c.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}

function focarGrupo(i, chave) {
  foco.lista = i;
  foco.cartao = null;
  foco.grupo = chave;
  limparFoco();
  const cab = caixaDaLista(i)?.querySelector(`.grupo-cab[data-grupo="${chave}"]`);
  if (cab) { cab.classList.add('foco'); cab.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}

function focarItem(i, item) {
  if (item.classList.contains('cartao')) focarCartao(Number(item.dataset.id));
  else focarGrupo(i, Number(item.dataset.grupo));
}

// índice do item focado dentro da lista atual (-1 se nenhum)
function indiceFocado() {
  return itensDaLista(foco.lista).findIndex((x) => x.classList.contains('foco'));
}

function andarHorizontal(passo) {
  if (!listas.length) return;
  const pos = Math.max(0, indiceFocado());
  let i = foco.lista + passo;
  while (listas[i]?.recolhida) i += passo;   // pula listas recolhidas
  if (i < 0 || i >= listas.length) return;
  const itens = itensDaLista(i);
  if (itens.length) focarItem(i, itens[Math.min(pos, itens.length - 1)]);
  else {
    foco = { lista: i, cartao: null, grupo: null };
    limparFoco();
    caixaDaLista(i)?.classList.add('foco');
    caixaDaLista(i)?.scrollIntoView({ inline: 'nearest' });
  }
}

function andarVertical(passo) {
  const itens = itensDaLista(foco.lista);
  if (!itens.length) return;
  const pos = indiceFocado();
  const novo = pos === -1 ? 0 : Math.max(0, Math.min(itens.length - 1, pos + passo));
  focarItem(foco.lista, itens[novo]);
}

function moverFocadoParaLista(passo) {
  if (!foco.cartao) return;
  let i = foco.lista + passo;
  if (i < 0 || i >= listas.length) return;
  moverCartao(foco.cartao, listas[i].id, 0);
}

// Sobe/desce o cartão entre os vizinhos do mesmo container (lista ou grupo)
function moverFocadoNaLista(passo) {
  if (!foco.cartao) return;
  const c = document.querySelector(`.cartao[data-id="${foco.cartao}"]`);
  if (!c) return;
  const ids = [...c.parentElement.querySelectorAll('.cartao')].map((x) => Number(x.dataset.id));
  const pos = ids.indexOf(foco.cartao);
  const novo = pos + passo;
  if (novo < 0 || novo >= ids.length) return;
  moverCartao(foco.cartao, listas[foco.lista].id, novo);
}

// Categoria do grupo onde está o foco (grupo ou cartão dentro de grupo).
// undefined = o foco não está numa lista agrupada.
function categoriaDoFoco() {
  if (!listaAgrupada(listas[foco.lista])) return undefined;
  if (foco.grupo !== null) return foco.grupo || null;
  const t = foco.cartao && tarefas.get(foco.cartao);
  return t ? t.categoria_id ?? null : undefined;
}

// Abre todos os grupos da lista agrupada, ou fecha todos se algum estiver aberto
function alternarTodosGrupos() {
  const lista = listas.find(listaAgrupada);
  if (!lista) return;
  const chaves = gruposDaLista(lista).map((g) => chaveGrupo(g.categoriaId));
  const algumAberto = chaves.some((k) => gruposAbertos.has(k));
  chaves.forEach((k) => (algumAberto ? gruposAbertos.delete(k) : gruposAbertos.add(k)));
  salvarGrupos();
  if (foco.cartao && algumAberto) {   // o cartão focado sumiu: foco vai para o grupo dele
    const t = tarefas.get(foco.cartao);
    if (t && listaAgrupada(listaEfetiva(t))) { foco.grupo = t.categoria_id ?? 0; foco.cartao = null; }
  }
  desenhar();
}

document.addEventListener('keydown', (e) => {
  if (el('tela-quadro').hidden) return;
  if (document.querySelector('dialog[open]')) return;          // janela aberta: o teclado é dela
  const alvo = e.target;
  if (alvo.matches?.('input, textarea, select, [contenteditable]')) return;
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
  else if (k === 'Enter' && foco.grupo !== null) { feito(); alternarGrupo(foco.grupo || null); }
  else if (k === 'g') {
    // abre/fecha o grupo do foco; se fechar o grupo do cartão focado, o foco vai para o cabeçalho
    const cat = categoriaDoFoco();
    if (cat === undefined) return;
    feito();
    if (foco.cartao) { foco.grupo = cat ?? 0; foco.cartao = null; }
    alternarGrupo(cat);
  }
  else if (k === 'G') { feito(); alternarTodosGrupos(); }
  else if (k === 'd' && foco.cartao) { feito(); abrirCartao(foco.cartao, 'c-prazo'); }
  else if (k === 'n') {
    feito();
    const lista = listas[foco.lista];
    const caixa = lista && document.querySelector(`.lista[data-lista="${lista.id}"] .add-cartao`);
    if (caixa) abrirNovoCartao(lista, caixa, categoriaDoFoco());   // no grupo: já nasce na categoria dele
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
    foco.grupo = null;
    limparFoco();
  }
});

// Voltou para a aba (ex.: mexeu no celular): recarrega para ficar igual
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !el('tela-quadro').hidden && !document.querySelector('dialog[open]')) {
    carregarProjetos().then(carregarArea);
  }
});

iniciar();
