// =========================================================
// PROJETOS — Minha Eisenhower
// Hierarquia: Projeto > Frente > Tarefa (a tarefa simples continua solta).
// Tabelas novas no banco:
//   projetos            (escopo, situação, prioridade, prazo-alvo, links)
//   frentes             (lado interno/fornecedor, responsável, quem precisa fazer)
//   projeto_historico   (linha do tempo de decisões)
//   rotinas             (rotinas da equipe: quem faz, de quanto em quanto tempo)
//   rotina_ocorrencias  (feita / não feita em cada período)
// Em tarefas: projeto_id, frente_id, escopo (só tarefa solta) e pauta.
// =========================================================

const SUPABASE_URL = 'https://tiphtsjrvqexoystccmd.supabase.co';
const SUPABASE_KEY = 'sb_publishable_p8Jxumb_YDS-3D-LhS7w_w_pIUeedyR';
const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const el = (id) => document.getElementById(id);

const ESCOPOS = { pcp: 'Escopo PCP', melhoria: 'Melhoria contínua' };
const SITUACOES = { ativo: 'Ativo', ideia: 'Ideia', pausado: 'Pausado', concluido: 'Concluído' };
const PRIORIDADES = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
const STATUS_TAREFA = { aberta: 'aberta', em_andamento: 'em andamento', aguardando_terceiro: 'esperando alguém', concluida: 'concluída' };
const FREQUENCIAS = { semanal: 'toda semana', mensal: 'todo mês', trimestral: 'a cada 3 meses', semestral: 'a cada 6 meses', anual: 'todo ano' };
const MESES_DO_PERIODO = { trimestral: 3, semestral: 6, anual: 12 };
const DIAS_SEMANA = ['', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
const DIAS_PARADO = 14;   // projeto ativo sem nada concluído nem anotado há 14 dias = parado
const DIAS_ANTIGA = 30;   // pendência aberta há 30 dias ou mais fica destacada (60+ em vermelho)

const CAMPOS_TAREFA =
  'id, titulo, status, prazo, responsavel, projeto_id, frente_id, escopo, pauta, area_id, ' +
  'categoria_id, quadrante, origem, solicitante, recorrencia, descricao, lembrete, criado_em, concluido_em';

// ---------- Estado ----------
let areas = [];
let projetos = [];
let frentes = [];
let tarefas = [];
let historico = [];
let rotinas = [];
let ocorrencias = [];
let selecionado = Number(localStorage.getItem('projetos-selecionado')) || null;
let aba = localStorage.getItem('projetos-aba') || 'projetos';
let pessoaAtual = localStorage.getItem('projetos-pessoa') || '';
let filtro = {
  busca: '', escopo: localStorage.getItem('projetos-escopo') || '', status: 'abertos',
  idade: Number(localStorage.getItem('projetos-idade')) || 0,     // só pendências abertas há N dias ou mais
  ordem: localStorage.getItem('projetos-ordem') || 'prazo',       // 'prazo' ou 'idade'
};
let feitasAbertas = new Set();   // frentes com as concluídas à mostra
let frenteEditando = null;       // null = nova
let tarefaEditando = null;
let rotinaEditando = null;

// ---------- Utilidades ----------
const dd = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`;
const hojeISO = () => iso(new Date());
const dataBR = (s) => { if (!s) return ''; const [a, m, d] = s.slice(0, 10).split('-'); return `${d}/${m}/${a}`; };
const dataCurta = (s) => { const [, m, d] = s.slice(0, 10).split('-'); return `${d}/${m}`; };
const diaLocal = (s) => new Date(s.slice(0, 10) + 'T12:00:00');
function somarDias(dataISO, dias) { const d = diaLocal(dataISO); d.setDate(d.getDate() + dias); return iso(d); }
function diasEntre(a, b) { return Math.round((diaLocal(b) - diaLocal(a)) / 86400000); }
// Há quantos dias a pendência está aberta (criado_em é gravado pelo banco ao incluir)
const idade = (t) => diasEntre(t.criado_em.slice(0, 10), hojeISO());
function seloIdade(t) {
  if (t.status === 'concluida') return null;
  const d = idade(t);
  const classe = d >= 60 ? 'parado' : d >= DIAS_ANTIGA ? 'espera' : '';
  return selo(d === 0 ? 'aberta hoje' : `aberta há ${d} d`, classe, 'Incluída em ' + dataBR(t.criado_em));
}
const passaIdade = (t) => !filtro.idade || (t.status !== 'concluida' && idade(t) >= filtro.idade);
const ordenarPendencias = (a, b) => (filtro.ordem === 'idade'
  ? a.criado_em.localeCompare(b.criado_em)
  : (a.prazo || '9999').localeCompare(b.prazo || '9999')) || a.id - b.id;

// Monta um elemento: h('span', { class: 'x', onclick: fn }, 'texto', outroElemento)
function h(tag, attrs = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'value') e.value = v;
    else if (k === 'checked') e.checked = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  filhos.flat().forEach((f) => { if (f !== null && f !== undefined && f !== false) e.append(f); });
  return e;
}
const selo = (texto, classe, dica) => h('span', { class: 'selo ' + (classe || ''), title: dica }, texto);

function avisar(texto) {
  el('aviso').textContent = texto;
  el('aviso').hidden = !texto;
  if (texto) setTimeout(() => { el('aviso').hidden = true; }, 6000);
}
function erro(onde, e) { console.error(onde, e); avisar(`${onde}: ${e.message || e}`); }

// Grava e mostra erro se falhar. Devolve os dados (ou null).
async function gravar(promessa, onde) {
  const { data, error } = await promessa;
  if (error) { erro(onde, error); return null; }
  return data ?? true;
}


// =========================================================
// LOGIN
// =========================================================
async function iniciar() {
  const { data } = await db.auth.getSession();
  if (data.session) abrirTela();
  else { el('tela-login').hidden = false; el('email').focus(); }
}
el('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  el('btn-entrar').disabled = true;
  const { error } = await db.auth.signInWithPassword({ email: el('email').value.trim(), password: el('senha').value });
  el('btn-entrar').disabled = false;
  if (error) { el('msg-login').textContent = 'Não consegui entrar: ' + error.message; return; }
  el('tela-login').hidden = true;
  abrirTela();
});

async function abrirTela() {
  el('tela-projetos').hidden = false;
  el('filtro-escopo').value = filtro.escopo;
  el('filtro-idade').value = String(filtro.idade);
  el('ordem-pendencias').value = filtro.ordem;
  await carregar();
  trocarAba(aba);
}


// =========================================================
// CARREGAR
// =========================================================
async function carregar() {
  const [a, p, f, t, hi, r, o] = await Promise.all([
    db.from('areas').select('id, nome').order('id'),
    db.from('projetos').select('*').order('ordem').order('id'),
    db.from('frentes').select('*').order('ordem').order('id'),
    db.from('tarefas').select(CAMPOS_TAREFA).order('criado_em'),
    db.from('projeto_historico').select('*').order('data', { ascending: false }).order('id', { ascending: false }),
    db.from('rotinas').select('*').order('responsavel').order('id'),
    db.from('rotina_ocorrencias').select('*'),
  ]);
  const falha = [a, p, f, t, hi, r, o].find((x) => x.error);
  if (falha) return erro('Erro ao carregar', falha.error);
  areas = a.data; projetos = p.data; frentes = f.data; tarefas = t.data;
  historico = hi.data; rotinas = r.data; ocorrencias = o.data;
  if (!projetos.some((x) => x.id === selecionado)) selecionado = null;
  preencherPessoas();
  desenhar();
}

function desenhar() {
  if (aba === 'projetos') { desenharListaProjetos(); desenharDetalhe(); }
  if (aba === 'pauta') desenharPauta();
  if (aba === 'equipe') desenharEquipe();
}

function trocarAba(nova) {
  aba = nova;
  localStorage.setItem('projetos-aba', aba);
  document.querySelectorAll('#abas button').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === aba));
  ['projetos', 'pauta', 'equipe'].forEach((x) => { el('aba-' + x).hidden = x !== aba; });
  el('filtro-status').hidden = aba !== 'projetos';
  desenhar();
}
document.querySelectorAll('#abas button').forEach((b) => b.addEventListener('click', () => trocarAba(b.dataset.aba)));


// =========================================================
// CONTAS DE CADA PROJETO
// =========================================================
const tarefasDoProjeto = (p) => tarefas.filter((t) => t.projeto_id === p.id);
const frentesDoProjeto = (p) => frentes.filter((f) => f.projeto_id === p.id);
const projetoDe = (t) => projetos.find((p) => p.id === t.projeto_id);
const frenteDe = (t) => frentes.find((f) => f.id === t.frente_id);
// Escopo da tarefa: herda do projeto; só tarefa solta tem o próprio
const escopoDaTarefa = (t) => (t.projeto_id ? projetoDe(t)?.escopo : t.escopo) || null;

function resumo(lista) {
  const total = lista.length;
  const feitas = lista.filter((t) => t.status === 'concluida').length;
  return { total, feitas, abertas: total - feitas };
}

// Último movimento: tarefa concluída ou criada, nota no histórico, criação do projeto
function ultimoMovimento(p) {
  const datas = [p.criado_em.slice(0, 10)];
  tarefasDoProjeto(p).forEach((t) => {
    if (t.concluido_em) datas.push(t.concluido_em.slice(0, 10));
    datas.push(t.criado_em.slice(0, 10));
  });
  historico.filter((x) => x.projeto_id === p.id).forEach((x) => datas.push(x.data));
  return datas.sort().pop();
}

// Parado = ativo, com pendência aberta, nada em andamento e sem movimento há 14 dias
function diasParado(p) {
  if (p.status !== 'ativo') return 0;
  const ts = tarefasDoProjeto(p);
  if (!ts.some((t) => t.status !== 'concluida')) return 0;
  if (ts.some((t) => t.status === 'em_andamento')) return 0;
  const dias = diasEntre(ultimoMovimento(p), hojeISO());
  return dias >= DIAS_PARADO ? dias : 0;
}

function barraProgresso(r) {
  const pct = r.total ? Math.round((r.feitas / r.total) * 100) : 0;
  const barra = h('div', { class: 'barra-progresso' }, h('div', { class: pct === 100 ? 'cheia' : '', style: `width:${pct}%` }));
  return h('div', { class: 'prog' }, barra, r.total ? `${r.feitas} de ${r.total} feitas` : 'sem pendências');
}


// =========================================================
// LISTA DE PROJETOS (esquerda)
// =========================================================
function passaFiltro(p) {
  if (filtro.escopo && p.escopo !== filtro.escopo) return false;
  if (filtro.status === 'abertos' && p.status === 'concluido') return false;
  if (filtro.status === 'ativo' && p.status !== 'ativo') return false;
  if (filtro.status === 'concluido' && p.status !== 'concluido') return false;
  if (filtro.busca) {
    const b = filtro.busca;
    const noProjeto = (p.nome + ' ' + (p.descricao || '')).toLowerCase().includes(b);
    const nasTarefas = tarefasDoProjeto(p).some((t) => t.titulo.toLowerCase().includes(b));
    if (!noProjeto && !nasTarefas) return false;
  }
  return true;
}

const ORDEM_SITUACAO = ['ativo', 'ideia', 'pausado', 'concluido'];
function projetosVisiveis() {
  return projetos.filter(passaFiltro).sort((a, b) =>
    ORDEM_SITUACAO.indexOf(a.status) - ORDEM_SITUACAO.indexOf(b.status) || a.ordem - b.ordem || a.id - b.id);
}

// Celular: o detalhe abre como sanfona, logo abaixo do projeto tocado
const telaCelular = window.matchMedia('(max-width: 800px)');
const ehCelular = () => telaCelular.matches;
telaCelular.addEventListener('change', () => desenhar());

function desenharListaProjetos() {
  const caixa = el('projetos');
  const det = el('detalhe');
  if (caixa.contains(det)) document.querySelector('.colunas').appendChild(det);   // tira antes de limpar a lista
  caixa.innerHTML = '';
  const lista = projetosVisiveis();
  if (!lista.length) { caixa.append(h('p', { class: 'grupo-status' }, 'Nenhum projeto com esse filtro.')); return; }
  let situacao = null;
  lista.forEach((p) => {
    if (p.status !== situacao) {
      situacao = p.status;
      caixa.append(h('div', { class: 'grupo-status' }, SITUACOES[situacao] + 's'));
    }
    const r = resumo(tarefasDoProjeto(p));
    const parado = diasParado(p);
    const esperando = tarefasDoProjeto(p).filter((t) => t.status === 'aguardando_terceiro').length;
    const linha = h('div', { class: 'linha' },
      p.escopo && selo(ESCOPOS[p.escopo], p.escopo),
      p.prioridade && selo(PRIORIDADES[p.prioridade], p.prioridade, 'Prioridade'),
      p.prazo_alvo && selo('🎯 ' + dataCurta(p.prazo_alvo), p.prazo_alvo < hojeISO() && p.status !== 'concluido' ? 'parado' : '', 'Prazo-alvo'),
      parado && selo(`parado há ${parado} dias`, 'parado'),
      esperando && selo(`${esperando} esperando alguém`, 'espera'),
    );
    caixa.append(h('div', {
      class: 'proj' + (p.id === selecionado ? ' ativo' : ''), 'data-id': p.id,
      // no celular, tocar de novo no projeto aberto fecha a sanfona
      onclick: () => selecionar(ehCelular() && p.id === selecionado ? null : p.id),
    }, h('div', { class: 'nome' }, h('span', { class: 'seta-sanfona' }, p.id === selecionado ? '▾ ' : '▸ '), p.nome),
    linha.children.length ? linha : null, barraProgresso(r)));
    if (ehCelular() && p.id === selecionado) caixa.append(det);
  });
}

function selecionar(id) {
  selecionado = id;
  localStorage.setItem('projetos-selecionado', id ?? '');
  desenharListaProjetos();
  desenharDetalhe();
  document.querySelector(`.proj[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' });
}

function andarProjeto(passo) {
  const lista = projetosVisiveis();
  if (!lista.length) return;
  const i = lista.findIndex((p) => p.id === selecionado);
  const novo = i === -1 ? 0 : Math.max(0, Math.min(lista.length - 1, i + passo));
  selecionar(lista[novo].id);
}


// =========================================================
// DETALHE DO PROJETO (direita)
// =========================================================
async function salvarProjeto(p, campos) {
  Object.assign(p, campos);
  desenharListaProjetos();
  await gravar(db.from('projetos').update(campos).eq('id', p.id), 'Erro ao salvar o projeto');
}

function campoSelect(rotulo, opcoes, valor, aoMudar, vazio) {
  const s = h('select', { onchange: (e) => aoMudar(e.target.value || null) });
  if (vazio !== undefined) s.add(new Option(vazio, ''));
  Object.entries(opcoes).forEach(([k, v]) => s.add(new Option(v, k)));
  s.value = valor ?? '';
  return h('label', {}, rotulo, s);
}

function desenharDetalhe() {
  const caixa = el('detalhe');
  caixa.innerHTML = '';
  const p = projetos.find((x) => x.id === selecionado);
  caixa.hidden = ehCelular() && (!p || !projetosVisiveis().includes(p));
  if (!p) { caixa.append(h('p', { class: 'vazio-grande' }, 'Escolha um projeto à esquerda.')); return; }

  // Nome e campos
  const nome = h('input', { class: 'det-nome', id: 'det-nome', value: p.nome, title: 'Nome (E)' });
  nome.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); nome.blur(); } });
  nome.addEventListener('blur', () => {
    const v = nome.value.trim();
    if (v && v !== p.nome) salvarProjeto(p, { nome: v }); else nome.value = p.nome;
  });
  const prazo = h('input', { type: 'date', value: p.prazo_alvo || '', onchange: (e) => salvarProjeto(p, { prazo_alvo: e.target.value || null }) });
  const areaSel = {};
  areas.forEach((a) => { areaSel[a.id] = a.nome; });
  const campos = h('div', { class: 'det-campos' },
    campoSelect('Escopo', ESCOPOS, p.escopo, (v) => salvarProjeto(p, { escopo: v }), '(sem escopo)'),
    campoSelect('Situação', SITUACOES, p.status, (v) => salvarProjeto(p, {
      status: v, concluido_em: v === 'concluido' ? new Date().toISOString() : null,
    }).then(desenharDetalhe)),
    campoSelect('Prioridade', PRIORIDADES, p.prioridade, (v) => salvarProjeto(p, { prioridade: v }), '(sem prioridade)'),
    h('label', {}, 'Prazo-alvo', prazo),
  );
  const desc = h('textarea', { class: 'det-desc', placeholder: 'De onde veio, para que serve…' });
  desc.value = p.descricao || '';
  desc.addEventListener('blur', () => {
    const v = desc.value.trim() || null;
    if (v !== (p.descricao || null)) salvarProjeto(p, { descricao: v });
  });
  caixa.append(nome, campos, desc, barraProgresso(resumo(tarefasDoProjeto(p))));

  caixa.append(secaoFrentes(p), secaoLinks(p), secaoHistorico(p));

  caixa.append(h('div', { class: 'det-rodape' },
    h('button', { type: 'button', class: 'perigo', onclick: () => apagarProjeto(p) }, 'Apagar projeto')));
}

// ---------- Frentes e tarefas ----------
function secaoFrentes(p) {
  const sec = h('section', { class: 'secao' });
  const ligar = h('select', { title: 'Ligar uma pendência que já existe', onchange: (e) => ligarTarefa(p, Number(e.target.value)) });
  ligar.add(new Option('Ligar pendência existente…', ''));
  tarefas
    .filter((t) => !t.projeto_id && t.status !== 'concluida' && (t.area_id === p.area_id || t.area_id === null || !p.area_id))
    .forEach((t) => ligar.add(new Option(t.titulo, t.id)));
  sec.append(h('div', { class: 'secao-cab' },
    h('h3', {}, 'Frentes e pendências'),
    ligar,
    h('button', { type: 'button', onclick: () => abrirFrente(p, null) }, '+ Frente'),
  ));

  const fs = frentesDoProjeto(p);
  const temOsDoisLados = fs.some((f) => f.lado === 'fornecedor') && fs.some((f) => f.lado !== 'fornecedor');
  const ordenadas = [...fs].sort((a, b) => (a.lado === 'fornecedor') - (b.lado === 'fornecedor') || a.ordem - b.ordem || a.id - b.id);
  let lado = null;
  ordenadas.forEach((f) => {
    const l = f.lado === 'fornecedor' ? 'fornecedor' : 'interno';
    if (temOsDoisLados && l !== lado) {
      lado = l;
      sec.append(h('div', { class: 'lado-titulo' }, l === 'fornecedor' ? 'Lado do fornecedor' : 'Nosso lado (interno)'));
    }
    sec.append(blocoFrente(p, f));
  });
  // Pendências do projeto sem frente
  if (temOsDoisLados) sec.append(h('div', { class: 'lado-titulo' }, 'Sem frente'));
  sec.append(blocoFrente(p, null));
  return sec;
}

function blocoFrente(p, f) {
  const ts = tarefasDoProjeto(p).filter((t) => (f ? t.frente_id === f.id : !t.frente_id));
  const chave = f ? f.id : 'sem-' + p.id;
  const abertas = ts.filter((t) => t.status !== 'concluida' && passaIdade(t)).sort(ordenarPendencias);
  const feitas = ts.filter((t) => t.status === 'concluida');

  const cab = h('div', { class: 'frente-cab' },
    h('strong', {}, f ? f.nome : 'Sem frente'),
    f && selo(f.lado === 'fornecedor' ? 'Lado do fornecedor' : 'Nosso lado', f.lado === 'fornecedor' ? 'fornecedor' : 'interno'),
    f?.responsavel && h('span', { class: 'pessoa' }, 'resp.: ' + f.responsavel),
    f?.quem_faz && h('span', { class: 'pessoa' }, 'quem faz: ' + f.quem_faz),
    f && h('button', { type: 'button', title: 'Editar frente', onclick: () => abrirFrente(p, f) }, '✎'),
  );
  const ul = h('ul', { class: 'tarefas' });
  abertas.forEach((t) => ul.append(linhaTarefa(t)));
  if (feitas.length && feitasAbertas.has(chave)) feitas.forEach((t) => ul.append(linhaTarefa(t)));

  const input = h('input', { type: 'text', placeholder: 'Nova pendência e Enter', 'data-frente': chave });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { input.value = ''; input.blur(); }
    if (e.key === 'Enter' && input.value.trim()) { e.preventDefault(); criarTarefa(p, f, input.value.trim()); }
  });

  // "Sem frente" vazio fica enxuto: só o campo de nova pendência
  if (!f && !ts.length) {
    return h('div', { class: 'frente' }, h('div', { class: 'add-tarefa', style: 'margin-top:10px' }, input));
  }
  return h('div', { class: 'frente' + (f?.lado === 'fornecedor' ? ' fornecedor' : '') },
    cab,
    f && ts.length ? barraProgresso(resumo(ts)) : null,
    ul,
    feitas.length ? h('div', {
      class: 'feitas-recolhidas',
      onclick: () => { feitasAbertas.has(chave) ? feitasAbertas.delete(chave) : feitasAbertas.add(chave); desenharDetalhe(); },
    }, feitasAbertas.has(chave) ? 'Esconder as concluídas' : `Mostrar ${feitas.length} concluída(s)`) : null,
    h('div', { class: 'add-tarefa' }, input),
  );
}

function linhaTarefa(t) {
  const feita = t.status === 'concluida';
  const hoje = hojeISO();
  const info = h('span', { class: 't-info' },
    t.status === 'em_andamento' && selo('em andamento', 'interno'),
    t.status === 'aguardando_terceiro' && selo('esperando alguém', 'espera'),
    t.prazo && selo('📅 ' + dataCurta(t.prazo), !feita && t.prazo <= hoje ? 'parado' : ''),
    t.responsavel && h('span', {}, '👤 ' + t.responsavel),
    seloIdade(t),
  );
  return h('li', { class: feita ? 'feita' : '' },
    h('input', { type: 'checkbox', checked: feita, title: feita ? 'Reabrir' : 'Concluir', onchange: () => alternarConcluida(t) }),
    h('span', { class: 't-titulo', onclick: () => abrirTarefa(t) }, t.titulo),
    info,
    h('button', {
      type: 'button', class: 't-pauta' + (t.pauta ? ' marcada' : ''),
      title: t.pauta ? 'Está na pauta do one-on-one (clique para tirar)' : 'Levar pro one-on-one com o gerente',
      onclick: () => salvarTarefa(t, { pauta: !t.pauta }),
    }, '🗣'),
  );
}

async function salvarTarefa(t, campos) {
  Object.assign(t, campos);
  desenhar();
  await gravar(db.from('tarefas').update(campos).eq('id', t.id), 'Erro ao salvar a pendência');
}

async function alternarConcluida(t) {
  if (t.status === 'concluida') return salvarTarefa(t, { status: 'aberta', concluido_em: null });
  await salvarTarefa(t, { status: 'concluida', concluido_em: new Date().toISOString() });
  if (t.recorrencia) await criarProximaOcorrencia(t);
}

async function criarTarefa(p, f, titulo) {
  const nova = await gravar(db.from('tarefas').insert({
    titulo, area_id: p.area_id, projeto_id: p.id, frente_id: f ? f.id : null,
  }).select(CAMPOS_TAREFA).single(), 'Erro ao criar a pendência');
  if (!nova) return;
  tarefas.push(nova);
  desenhar();
  // devolve o foco ao campo da mesma frente, para ir digitando a próxima
  document.querySelector(`input[data-frente="${f ? f.id : 'sem-' + p.id}"]`)?.focus();
}

async function ligarTarefa(p, id) {
  const t = tarefas.find((x) => x.id === id);
  if (!t) return;
  await salvarTarefa(t, { projeto_id: p.id, frente_id: null });
}

// Mesma regra do app e do quadro: ao concluir uma tarefa que repete, cria a próxima
function proximaData(base, rec) {
  if (rec === 'diaria') return somarDias(base, 1);
  if (rec === 'semanal') return somarDias(base, 7);
  if (rec === 'dias_uteis') {
    let p = somarDias(base, 1);
    while ([0, 6].includes(diaLocal(p).getDay())) p = somarDias(p, 1);
    return p;
  }
  if (rec === 'mensal') {
    const [ano, mes, dia] = base.split('-').map(Number);
    const ultimo = new Date(ano, mes + 1, 0).getDate();
    return iso(new Date(ano, mes, Math.min(dia, ultimo), 12));
  }
  return base;
}
async function criarProximaOcorrencia(t) {
  const base = t.prazo || hojeISO();
  let prazo = proximaData(base, t.recorrencia);
  while (prazo < hojeISO()) prazo = proximaData(prazo, t.recorrencia);
  let lembrete = null;
  if (t.lembrete) {
    const l = new Date(t.lembrete);
    l.setDate(l.getDate() + diasEntre(base, prazo));
    lembrete = l.toISOString();
  }
  const nova = await gravar(db.from('tarefas').insert({
    titulo: t.titulo, descricao: t.descricao, area_id: t.area_id, categoria_id: t.categoria_id,
    quadrante: t.quadrante, origem: t.origem, solicitante: t.solicitante, recorrencia: t.recorrencia,
    prazo: t.prazo ? prazo : null, lembrete, projeto_id: t.projeto_id, frente_id: t.frente_id,
    escopo: t.escopo, responsavel: t.responsavel,
  }).select(CAMPOS_TAREFA).single(), 'Erro ao criar a próxima repetição');
  if (nova) { tarefas.push(nova); desenhar(); }
}

// ---------- Janela da tarefa ----------
function abrirTarefa(t) {
  tarefaEditando = t;
  el('tf-msg').textContent = '';
  el('tf-titulo').value = t.titulo;
  const sel = el('tf-frente');
  sel.innerHTML = '';
  sel.add(new Option('Sem frente', ''));
  frentes.filter((f) => f.projeto_id === t.projeto_id).forEach((f) => sel.add(new Option(f.nome, f.id)));
  sel.value = t.frente_id ?? '';
  el('tf-status').value = t.status;
  el('tf-prazo').value = t.prazo || '';
  el('tf-responsavel').value = t.responsavel || '';
  el('tf-pauta').checked = !!t.pauta;
  el('dlg-tarefa').showModal();
}
el('form-tarefa').addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = tarefaEditando;
  const titulo = el('tf-titulo').value.trim();
  if (!titulo) { el('tf-msg').textContent = 'O título não pode ficar vazio.'; return; }
  const status = el('tf-status').value;
  const campos = {
    titulo, status,
    frente_id: el('tf-frente').value ? Number(el('tf-frente').value) : null,
    prazo: el('tf-prazo').value || null,
    responsavel: el('tf-responsavel').value.trim() || null,
    pauta: el('tf-pauta').checked,
  };
  const concluiuAgora = status === 'concluida' && t.status !== 'concluida';
  if (concluiuAgora) campos.concluido_em = new Date().toISOString();
  if (status !== 'concluida') campos.concluido_em = null;
  el('dlg-tarefa').close();
  await salvarTarefa(t, campos);
  if (concluiuAgora && t.recorrencia) await criarProximaOcorrencia(t);
  preencherPessoas();
});
el('tf-cancelar').addEventListener('click', () => el('dlg-tarefa').close());
el('tf-desligar').addEventListener('click', async () => {
  el('dlg-tarefa').close();
  await salvarTarefa(tarefaEditando, { projeto_id: null, frente_id: null });
});

// ---------- Janela da frente ----------
function abrirFrente(p, f) {
  frenteEditando = { projeto: p, frente: f };
  el('fr-titulo').textContent = f ? 'Frente' : 'Nova frente';
  el('fr-msg').textContent = '';
  el('fr-nome').value = f?.nome || '';
  el('fr-lado').value = f?.lado || 'interno';
  el('fr-responsavel').value = f?.responsavel || '';
  el('fr-quem').value = f?.quem_faz || '';
  el('fr-apagar').hidden = !f;
  el('dlg-frente').showModal();
  el('fr-nome').focus();
}
el('form-frente').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { projeto, frente } = frenteEditando;
  const campos = {
    nome: el('fr-nome').value.trim(),
    lado: el('fr-lado').value,
    responsavel: el('fr-responsavel').value.trim() || null,
    quem_faz: el('fr-quem').value.trim() || null,
  };
  if (!campos.nome) { el('fr-msg').textContent = 'Dê um nome à frente.'; return; }
  el('dlg-frente').close();
  if (frente) {
    Object.assign(frente, campos);
    await gravar(db.from('frentes').update(campos).eq('id', frente.id), 'Erro ao salvar a frente');
  } else {
    const ordem = Math.max(0, ...frentesDoProjeto(projeto).map((f) => f.ordem)) + 1;
    const nova = await gravar(db.from('frentes').insert({ ...campos, projeto_id: projeto.id, ordem }).select().single(), 'Erro ao criar a frente');
    if (nova) frentes.push(nova);
  }
  preencherPessoas();
  desenhar();
});
el('fr-cancelar').addEventListener('click', () => el('dlg-frente').close());
el('fr-apagar').addEventListener('click', async () => {
  const { frente } = frenteEditando;
  if (!confirm(`Apagar a frente "${frente.nome}"? As pendências dela continuam no projeto, sem frente.`)) return;
  el('dlg-frente').close();
  if (!(await gravar(db.from('frentes').delete().eq('id', frente.id), 'Erro ao apagar a frente'))) return;
  frentes = frentes.filter((f) => f.id !== frente.id);
  tarefas.forEach((t) => { if (t.frente_id === frente.id) t.frente_id = null; });
  desenhar();
});

// ---------- Links ----------
function secaoLinks(p) {
  const sec = h('section', { class: 'secao' }, h('div', { class: 'secao-cab' }, h('h3', {}, 'Links')));
  const ul = h('ul', { class: 'links' });
  (p.links || []).forEach((l, i) => {
    const ehWeb = /^https?:\/\//i.test(l.url);
    ul.append(h('li', {},
      h('span', { class: 'rot' }, l.rotulo || 'Link'),
      ehWeb ? h('a', { href: l.url, target: '_blank', rel: 'noopener' }, l.url) : h('code', {}, l.url),
      !ehWeb && h('button', { type: 'button', title: 'Copiar caminho', onclick: () => copiar(l.url, 'Caminho copiado.') }, '⧉'),
      h('button', { type: 'button', title: 'Tirar link', onclick: () => salvarProjeto(p, { links: p.links.filter((_, j) => j !== i) }).then(desenharDetalhe) }, '✕'),
    ));
  });
  if (!(p.links || []).length) ul.append(h('li', { class: 'vazio' }, 'Repositório, doc, pasta da rede…'));
  const rot = h('input', { type: 'text', placeholder: 'Nome (ex.: Repositório)', id: 'link-rotulo' });
  const url = h('input', { type: 'text', placeholder: 'Endereço ou caminho da pasta e Enter' });
  const adicionar = () => {
    if (!url.value.trim()) return;
    const links = [...(p.links || []), { rotulo: rot.value.trim() || null, url: url.value.trim() }];
    salvarProjeto(p, { links }).then(() => { desenharDetalhe(); el('link-rotulo')?.focus(); });
  };
  [rot, url].forEach((x) => x.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (x === rot) url.focus(); else adicionar(); }
    if (e.key === 'Escape') x.blur();
  }));
  sec.append(ul, h('div', { class: 'form-linha' }, rot, url));
  return sec;
}

// ---------- Histórico ----------
function secaoHistorico(p) {
  const sec = h('section', { class: 'secao' }, h('div', { class: 'secao-cab' }, h('h3', {}, 'Histórico e decisões')));
  const data = h('input', { type: 'date', value: hojeISO(), style: 'flex:0 0 150px' });
  const texto = h('input', { type: 'text', placeholder: 'O que aconteceu ou foi decidido, e Enter', id: 'hist-texto' });
  texto.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') texto.blur();
    if (e.key !== 'Enter' || !texto.value.trim()) return;
    e.preventDefault();
    const nova = await gravar(db.from('projeto_historico').insert({
      projeto_id: p.id, data: data.value || hojeISO(), texto: texto.value.trim(), fonte: 'Léo',
    }).select().single(), 'Erro ao gravar no histórico');
    if (!nova) return;
    historico.unshift(nova);
    historico.sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);
    desenharDetalhe();
  });
  sec.append(h('div', { class: 'form-linha' }, data, texto));

  const ul = h('ul', { class: 'historico' });
  historico.filter((x) => x.projeto_id === p.id).forEach((x) => {
    ul.append(h('li', {},
      h('div', {}, h('span', { class: 'h-data' }, dataBR(x.data)), x.fonte ? h('span', { class: 'h-fonte' }, ' · ' + x.fonte) : null),
      h('div', { class: 'h-texto' }, x.texto),
      h('button', { type: 'button', title: 'Apagar nota', onclick: () => apagarNota(x) }, '✕'),
    ));
  });
  if (!ul.children.length) ul.append(h('li', { class: 'vazio' }, 'Sem notas ainda.'));
  sec.append(ul);
  return sec;
}
async function apagarNota(x) {
  if (!confirm('Apagar esta nota do histórico?')) return;
  if (!(await gravar(db.from('projeto_historico').delete().eq('id', x.id), 'Erro ao apagar a nota'))) return;
  historico = historico.filter((y) => y.id !== x.id);
  desenharDetalhe();
}

// ---------- Novo / apagar projeto ----------
function abrirNovoProjeto() {
  el('np-msg').textContent = '';
  el('np-nome').value = '';
  const sel = el('np-area');
  sel.innerHTML = '';
  areas.forEach((a) => sel.add(new Option(a.nome, a.id)));
  el('np-escopo').value = filtro.escopo || '';
  el('np-status').value = 'ativo';
  el('dlg-projeto').showModal();
  el('np-nome').focus();
}
el('btn-novo-projeto').addEventListener('click', abrirNovoProjeto);
el('np-cancelar').addEventListener('click', () => el('dlg-projeto').close());
el('form-projeto').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nome = el('np-nome').value.trim();
  if (!nome) { el('np-msg').textContent = 'Dê um nome ao projeto.'; return; }
  const ordem = Math.max(0, ...projetos.map((p) => p.ordem)) + 1;
  const novo = await gravar(db.from('projetos').insert({
    nome, area_id: Number(el('np-area').value) || null, escopo: el('np-escopo').value || null,
    status: el('np-status').value, ordem,
  }).select().single(), 'Erro ao criar o projeto');
  if (!novo) return;
  el('dlg-projeto').close();
  projetos.push(novo);
  if (!passaFiltro(novo)) { filtro.busca = ''; el('busca').value = ''; filtro.status = 'todos'; el('filtro-status').value = 'todos'; }
  selecionar(novo.id);
});

async function apagarProjeto(p) {
  const n = tarefasDoProjeto(p).length;
  if (!confirm(`Apagar o projeto "${p.nome}"? As frentes e o histórico dele somem. As ${n} pendência(s) continuam no app, só deixam de ter projeto.`)) return;
  if (!(await gravar(db.from('projetos').delete().eq('id', p.id), 'Erro ao apagar o projeto'))) return;
  projetos = projetos.filter((x) => x.id !== p.id);
  frentes = frentes.filter((f) => f.projeto_id !== p.id);
  historico = historico.filter((x) => x.projeto_id !== p.id);
  tarefas.forEach((t) => { if (t.projeto_id === p.id) { t.projeto_id = null; t.frente_id = null; } });
  selecionar(null);
}


// =========================================================
// PAUTA COM O GERENTE
// =========================================================
// Entram: pendências marcadas para o one-on-one, projetos parados
// e pendências de projeto esperando alguém.
function montarPauta() {
  const abertas = tarefas.filter((t) => t.status !== 'concluida');
  const marcadas = abertas.filter((t) => t.pauta);
  const parados = projetos.filter((p) => diasParado(p));
  const esperando = abertas.filter((t) => t.projeto_id && t.status === 'aguardando_terceiro' && !t.pauta);
  return { marcadas, parados, esperando };
}

function descreverTarefaPauta(t) {
  const p = projetoDe(t);
  const f = frenteDe(t);
  const partes = [];
  if (f?.lado === 'fornecedor') partes.push('lado do fornecedor');
  const quem = t.responsavel || f?.quem_faz;
  if (quem) partes.push('quem faz: ' + quem);
  if (t.prazo) partes.push('prazo ' + dataCurta(t.prazo));
  if (t.status === 'aguardando_terceiro') partes.push('esperando alguém');
  return { projeto: p ? p.nome + (f ? ' › ' + f.nome : '') : 'Sem projeto', extra: partes.join(' · ') };
}

function desenharPauta() {
  const caixa = el('pauta');
  caixa.innerHTML = '';
  const { marcadas, parados, esperando } = montarPauta();
  const filtrar = (t) => (!filtro.escopo || escopoDaTarefa(t) === filtro.escopo) && passaIdade(t) &&
    (!filtro.busca || t.titulo.toLowerCase().includes(filtro.busca));

  caixa.append(h('h3', {}, 'Para levar'));
  const grupos = new Map();
  marcadas.filter(filtrar).sort(ordenarPendencias).forEach((t) => {
    const { projeto } = descreverTarefaPauta(t);
    const nome = projeto.split(' › ')[0];
    if (!grupos.has(nome)) grupos.set(nome, []);
    grupos.get(nome).push(t);
  });
  if (!grupos.size) caixa.append(h('p', { class: 'vazio' }, 'Nada marcado. Marque com 🗣 nas pendências de um projeto, ou na janela do cartão no quadro.'));
  grupos.forEach((lista, nome) => {
    const ul = h('ul', { class: 'tarefas' });
    lista.forEach((t) => {
      const { projeto, extra } = descreverTarefaPauta(t);
      ul.append(h('li', {},
        h('input', { type: 'checkbox', title: 'Já conversei: tirar da pauta', onchange: () => salvarTarefa(t, { pauta: false }) }),
        h('span', { class: 't-titulo', onclick: () => irParaProjeto(t.projeto_id) },
          t.titulo, projeto.includes(' › ') ? h('span', { class: 'suave' }, '  ' + projeto.split(' › ')[1]) : null),
        h('span', { class: 't-info' }, extra, seloIdade(t)),
      ));
    });
    caixa.append(h('div', { class: 'bloco' }, h('h4', {}, nome), ul));
  });

  caixa.append(h('h3', {}, 'Projetos parados'));
  const paradosF = parados.filter((p) => !filtro.escopo || p.escopo === filtro.escopo);
  if (!paradosF.length) caixa.append(h('p', { class: 'vazio' }, `Nenhum projeto ativo sem movimento há ${DIAS_PARADO} dias ou mais.`));
  else {
    const ul = h('ul', { class: 'tarefas' });
    paradosF.forEach((p) => ul.append(h('li', {},
      h('span', { class: 't-titulo', onclick: () => irParaProjeto(p.id) }, p.nome),
      h('span', { class: 't-info' }, `parado há ${diasParado(p)} dias · ${resumo(tarefasDoProjeto(p)).abertas} pendência(s) aberta(s)`))));
    caixa.append(h('div', { class: 'bloco' }, ul));
  }

  caixa.append(h('h3', {}, 'Esperando alguém'));
  const esperandoF = esperando.filter(filtrar).sort(ordenarPendencias);
  if (!esperandoF.length) caixa.append(h('p', { class: 'vazio' }, 'Nenhuma pendência de projeto esperando alguém.'));
  else {
    const ul = h('ul', { class: 'tarefas' });
    esperandoF.forEach((t) => {
      const { projeto, extra } = descreverTarefaPauta(t);
      ul.append(h('li', {},
        h('span', { class: 't-titulo', onclick: () => irParaProjeto(t.projeto_id) }, t.titulo),
        h('span', { class: 't-info' }, projeto + (extra ? ' · ' + extra : ''), seloIdade(t))));
    });
    caixa.append(h('div', { class: 'bloco' }, ul));
  }
}

function textoPauta() {
  const { marcadas, parados, esperando } = montarPauta();
  const linhas = [`Pauta one-on-one – ${dataBR(hojeISO())}`, ''];
  if (marcadas.length) {
    linhas.push('Para levar:');
    marcadas.forEach((t) => { const d = descreverTarefaPauta(t); linhas.push(`- [${d.projeto}] ${t.titulo}${d.extra ? ' (' + d.extra + ')' : ''}`); });
    linhas.push('');
  }
  if (parados.length) {
    linhas.push('Projetos parados:');
    parados.forEach((p) => linhas.push(`- ${p.nome}: parado há ${diasParado(p)} dias`));
    linhas.push('');
  }
  if (esperando.length) {
    linhas.push('Esperando alguém:');
    esperando.forEach((t) => { const d = descreverTarefaPauta(t); linhas.push(`- [${d.projeto}] ${t.titulo}`); });
  }
  return linhas.join('\n').trim();
}

async function copiar(texto, msg) {
  try { await navigator.clipboard.writeText(texto); avisar(msg); }
  catch { prompt('Copie o texto:', texto); }
}
el('btn-copiar-pauta').addEventListener('click', () => copiar(textoPauta(), 'Pauta copiada.'));

function irParaProjeto(id) {
  if (!id) return;
  trocarAba('projetos');
  selecionar(id);
}


// =========================================================
// EQUIPE: rotinas com histórico de feito / não feito
// =========================================================
// Um período é a semana (começa na segunda), o mês, ou blocos de 3/6/12 meses
// contados a partir do mês em que a rotina começa.
function inicioDoPeriodo(r, dataISO) {
  const d = diaLocal(dataISO);
  if (r.frequencia === 'semanal') {
    const dia = (d.getDay() + 6) % 7;   // 0 = segunda
    d.setDate(d.getDate() - dia);
    return iso(d);
  }
  if (r.frequencia === 'mensal') return iso(new Date(d.getFullYear(), d.getMonth(), 1, 12));
  const passo = MESES_DO_PERIODO[r.frequencia];
  const ini = diaLocal(r.inicio);
  const meses = (d.getFullYear() - ini.getFullYear()) * 12 + d.getMonth() - ini.getMonth();
  const blocos = Math.floor(meses / passo);
  return iso(new Date(ini.getFullYear(), ini.getMonth() + blocos * passo, 1, 12));
}
function proximoPeriodo(r, periodo) {
  if (r.frequencia === 'semanal') return somarDias(periodo, 7);
  const d = diaLocal(periodo);
  const passo = r.frequencia === 'mensal' ? 1 : MESES_DO_PERIODO[r.frequencia];
  return iso(new Date(d.getFullYear(), d.getMonth() + passo, 1, 12));
}
// Até quando a rotina deve estar feita naquele período
function vencimento(r, periodo) {
  if (r.frequencia === 'semanal') return somarDias(periodo, (r.dia_semana || 5) - 1);
  if (r.frequencia === 'mensal' && r.dia_mes) {
    const d = diaLocal(periodo);
    const ultimo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return iso(new Date(d.getFullYear(), d.getMonth(), Math.min(r.dia_mes, ultimo), 12));
  }
  return somarDias(proximoPeriodo(r, periodo), -1);
}
function nomePeriodo(r, periodo) {
  const d = diaLocal(periodo);
  if (r.frequencia === 'semanal') return 'semana de ' + dataCurta(periodo);
  if (r.frequencia === 'mensal') return d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' });
  const fim = diaLocal(somarDias(proximoPeriodo(r, periodo), -1));
  const f = (x) => x.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' });
  return `${f(d)} a ${f(fim)}`;
}

// Estado de uma vez (índice) num período: feita, nao_feita, atrasada ou pendente
function estadoSlot(r, periodo, indice) {
  const o = ocorrencias.find((x) => x.rotina_id === r.id && x.periodo === periodo && x.indice === indice);
  if (o) return { estado: o.status, ocorrencia: o };
  return { estado: vencimento(r, periodo) < hojeISO() ? 'atrasada' : 'pendente', ocorrencia: null };
}

// Últimos N períodos até o atual (sem passar do início da rotina)
function periodosRecentes(r, n) {
  const atual = inicioDoPeriodo(r, hojeISO());
  const primeiro = inicioDoPeriodo(r, r.inicio);
  if (atual < primeiro) return [];
  const lista = [];
  let p = primeiro;
  while (p <= atual) { lista.push(p); p = proximoPeriodo(r, p); }
  return lista.slice(-n);
}

// Clique na vez: pendente → feita → não feita → (volta para pendente)
async function alternarSlot(r, periodo, indice) {
  const { ocorrencia } = estadoSlot(r, periodo, indice);
  if (!ocorrencia) {
    const nova = await gravar(db.from('rotina_ocorrencias').insert({
      rotina_id: r.id, periodo, indice, status: 'feita', data: hojeISO(),
    }).select().single(), 'Erro ao marcar');
    if (nova) ocorrencias.push(nova);
  } else if (ocorrencia.status === 'feita') {
    ocorrencia.status = 'nao_feita';
    ocorrencia.data = null;
    await gravar(db.from('rotina_ocorrencias').update({ status: 'nao_feita', data: null }).eq('id', ocorrencia.id), 'Erro ao marcar');
  } else {
    await gravar(db.from('rotina_ocorrencias').delete().eq('id', ocorrencia.id), 'Erro ao desmarcar');
    ocorrencias = ocorrencias.filter((x) => x.id !== ocorrencia.id);
  }
  desenharEquipe();
}

function descreverRotina(r) {
  let t = FREQUENCIAS[r.frequencia];
  if (r.vezes > 1) t = `${r.vezes}x ${t.replace('todo ', 'por ').replace('toda ', 'por ')}`;
  if (r.frequencia === 'semanal') t += `, até ${DIAS_SEMANA[r.dia_semana || 5]}`;
  else if (r.frequencia === 'mensal' && r.dia_mes) t += `, até dia ${r.dia_mes}`;
  if (r.inicio > hojeISO()) t += ` · começa ${dataBR(r.inicio)}`;
  return t;
}

// Pessoas = quem aparece como responsável em rotinas, pendências e frentes
function listaPessoas() {
  const nomes = new Set();
  rotinas.forEach((r) => r.responsavel && nomes.add(r.responsavel));
  tarefas.forEach((t) => t.responsavel && t.status !== 'concluida' && nomes.add(t.responsavel));
  frentes.forEach((f) => { if (f.responsavel) nomes.add(f.responsavel); if (f.quem_faz) nomes.add(f.quem_faz); });
  return [...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}
// A aba Equipe mostra só quem tem rotina ou pendência; o próprio Léo fica de fora
const EU = ['léo', 'leo', 'leonardo', 'eu'];
function pessoasDaEquipe() {
  return listaPessoas().filter((n) => !EU.includes(n.toLowerCase())).filter((n) => rotinas.some((r) => r.responsavel === n) ||
    tarefas.some((t) => t.responsavel === n && t.status !== 'concluida'));
}
function preencherPessoas() {
  const dl = el('lista-pessoas');
  dl.innerHTML = '';
  listaPessoas().forEach((n) => dl.append(h('option', { value: n })));
}

function desenharEquipe() {
  const pessoas = pessoasDaEquipe();
  if (!pessoas.includes(pessoaAtual)) pessoaAtual = pessoas[0] || '';
  const barra = el('pessoas');
  barra.innerHTML = '';
  pessoas.forEach((n) => barra.append(h('button', {
    type: 'button', class: n === pessoaAtual ? 'ativa' : '',
    onclick: () => { pessoaAtual = n; localStorage.setItem('projetos-pessoa', n); desenharEquipe(); },
  }, n)));

  const caixa = el('equipe');
  caixa.innerHTML = '';
  if (!pessoaAtual) { caixa.append(h('p', { class: 'vazio' }, 'Ninguém com rotina ainda. Crie uma em "+ Rotina".')); return; }

  const minhas = rotinas.filter((r) => r.responsavel === pessoaAtual);
  const pend = tarefas.filter((t) => t.responsavel === pessoaAtual && t.status !== 'concluida' &&
    passaIdade(t) && (!filtro.escopo || escopoDaTarefa(t) === filtro.escopo));

  // Números do one-on-one: o que atrasou e como foi nos últimos períodos
  let atrasadas = 0, feitas = 0, naoFeitas = 0;
  minhas.filter((r) => r.ativa).forEach((r) => {
    periodosRecentes(r, 3).forEach((p) => {
      for (let i = 1; i <= r.vezes; i++) {
        const { estado } = estadoSlot(r, p, i);
        if (estado === 'feita') feitas++;
        if (estado === 'nao_feita') naoFeitas++;
        if (estado === 'atrasada') atrasadas++;
      }
    });
  });
  const pendAtrasadas = pend.filter((t) => t.prazo && t.prazo < hojeISO()).length;
  const card = (n, txt, ruim) => h('div', { class: 'num-card' + (ruim && n ? ' ruim' : '') }, h('strong', {}, String(n)), h('span', {}, txt));
  caixa.append(h('div', { class: 'resumo-pessoa' },
    card(atrasadas + naoFeitas, 'rotinas atrasadas ou não feitas (3 últimos períodos)', true),
    card(feitas, 'rotinas feitas (3 últimos períodos)'),
    card(pend.length, 'pendências abertas'),
    card(pendAtrasadas, 'pendências atrasadas', true),
  ));

  caixa.append(h('h3', {}, 'Rotinas'));
  const bloco = h('div', { class: 'bloco' });
  if (!minhas.length) bloco.append(h('p', { class: 'vazio' }, 'Sem rotina.'));
  minhas.forEach((r) => bloco.append(linhaRotina(r)));
  caixa.append(bloco);

  caixa.append(h('h3', {}, 'Pendências com ' + pessoaAtual));
  const ul = h('ul', { class: 'tarefas' });
  pend.sort(ordenarPendencias).forEach((t) => {
    const p = projetoDe(t);
    ul.append(h('li', {},
      h('input', { type: 'checkbox', title: 'Concluir', onchange: () => alternarConcluida(t) }),
      h('span', { class: 't-titulo', onclick: () => (t.projeto_id ? irParaProjeto(t.projeto_id) : null) }, t.titulo),
      h('span', { class: 't-info' },
        p && h('span', {}, p.nome),
        t.prazo && selo('📅 ' + dataCurta(t.prazo), t.prazo <= hojeISO() ? 'parado' : ''),
        seloIdade(t))));
  });
  if (!pend.length) ul.append(h('li', { class: 'vazio' }, 'Nenhuma pendência aberta com responsável ' + pessoaAtual + '.'));
  caixa.append(h('div', { class: 'bloco' }, ul));
}

function linhaRotina(r) {
  const periodos = periodosRecentes(r, 6);
  const atual = periodos[periodos.length - 1];
  const slots = h('div', { class: 'r-slots' });
  if (atual) {
    for (let i = 1; i <= r.vezes; i++) {
      const { estado } = estadoSlot(r, atual, i);
      const atraso = diasEntre(vencimento(r, atual), hojeISO());
      const rotulo = { feita: '✓ feita', nao_feita: '✗ não feita', atrasada: `atrasada há ${atraso} d`, pendente: 'a fazer' }[estado];
      slots.append(h('button', {
        type: 'button', class: 'slot ' + estado,
        title: `${nomePeriodo(r, atual)}${r.vezes > 1 ? ` (${i}ª vez)` : ''}, vence ${dataCurta(vencimento(r, atual))}. Clique: feita → não feita → a fazer`,
        onclick: () => alternarSlot(r, atual, i),
      }, (r.vezes > 1 ? `${i}ª ` : '') + rotulo));
    }
  } else {
    slots.append(h('span', { class: 'slot' }, 'começa ' + dataCurta(r.inicio)));
  }
  // Histórico: um quadradinho por vez nos períodos anteriores (clique também marca)
  const hist = h('div', { class: 'r-hist' });
  const anteriores = periodos.slice(0, -1);
  if (anteriores.length) {
    hist.append('antes: ');
    anteriores.forEach((p) => {
      for (let i = 1; i <= r.vezes; i++) {
        const { estado } = estadoSlot(r, p, i);
        hist.append(h('span', {
          class: 'ponto-h ' + estado, style: 'cursor:pointer',
          title: `${nomePeriodo(r, p)}: ${{ feita: 'feita', nao_feita: 'não feita', atrasada: `não marcada, vencida há ${diasEntre(vencimento(r, p), hojeISO())} d`, pendente: 'a fazer' }[estado]}`,
          onclick: () => alternarSlot(r, p, i),
        }));
      }
    });
  }
  return h('div', { class: 'rotina' },
    h('div', { class: 'r-titulo', onclick: () => abrirRotina(r) },
      r.titulo, ' ', r.rascunho ? selo('rascunho', 'rascunho', 'Falta confirmar com a pessoa') : null, !r.ativa ? selo('pausada', 'pausado') : null),
    h('div', { class: 'r-sub' }, descreverRotina(r) + (r.descricao ? ' · ' + r.descricao : '')),
    slots,
    anteriores.length ? hist : null,
  );
}

function textoPautaPessoa() {
  const linhas = [`One-on-one com ${pessoaAtual} – ${dataBR(hojeISO())}`, '', 'Rotinas:'];
  rotinas.filter((r) => r.responsavel === pessoaAtual && r.ativa).forEach((r) => {
    const ps = periodosRecentes(r, 3);
    const marcas = ps.map((p) => {
      const est = [];
      for (let i = 1; i <= r.vezes; i++) est.push(estadoSlot(r, p, i).estado);
      const txt = est.map((e) => ({ feita: 'feita', nao_feita: 'não feita', atrasada: 'não feita', pendente: 'a fazer' }[e])).join('/');
      return `${nomePeriodo(r, p)}: ${txt}`;
    });
    linhas.push(`- ${r.titulo} (${descreverRotina(r)})${marcas.length ? ' — ' + marcas.join('; ') : ''}`);
  });
  const pend = tarefas.filter((t) => t.responsavel === pessoaAtual && t.status !== 'concluida');
  if (pend.length) {
    linhas.push('', 'Pendências:');
    pend.forEach((t) => linhas.push(`- ${t.titulo}${t.prazo ? ' (prazo ' + dataCurta(t.prazo) + ')' : ''}`));
  }
  return linhas.join('\n');
}
el('btn-copiar-equipe').addEventListener('click', () => pessoaAtual && copiar(textoPautaPessoa(), 'Pauta de ' + pessoaAtual + ' copiada.'));

// ---------- Janela da rotina ----------
function mostrarCamposDia() {
  const f = el('ro-frequencia').value;
  el('ro-bloco-semana').hidden = f !== 'semanal';
  el('ro-bloco-mes').hidden = f !== 'mensal';
}
el('ro-frequencia').addEventListener('change', mostrarCamposDia);

function abrirRotina(r) {
  rotinaEditando = r;
  el('ro-titulo-dlg').textContent = r ? 'Rotina' : 'Nova rotina';
  el('ro-msg').textContent = '';
  el('ro-titulo').value = r?.titulo || '';
  el('ro-responsavel').value = r?.responsavel || pessoaAtual || '';
  el('ro-frequencia').value = r?.frequencia || 'semanal';
  el('ro-vezes').value = r?.vezes || 1;
  el('ro-dia-semana').value = r?.dia_semana || 5;
  el('ro-dia-mes').value = r?.dia_mes || '';
  el('ro-inicio').value = r?.inicio || hojeISO();
  el('ro-descricao').value = r?.descricao || '';
  el('ro-rascunho').checked = !!r?.rascunho;
  el('ro-ativa').checked = r ? r.ativa : true;
  el('ro-apagar').hidden = !r;
  mostrarCamposDia();
  el('dlg-rotina').showModal();
  el('ro-titulo').focus();
}
el('btn-nova-rotina').addEventListener('click', () => abrirRotina(null));
el('ro-cancelar').addEventListener('click', () => el('dlg-rotina').close());
el('form-rotina').addEventListener('submit', async (e) => {
  e.preventDefault();
  const freq = el('ro-frequencia').value;
  const campos = {
    titulo: el('ro-titulo').value.trim(),
    responsavel: el('ro-responsavel').value.trim(),
    frequencia: freq,
    vezes: Math.max(1, Math.min(31, Number(el('ro-vezes').value) || 1)),
    dia_semana: freq === 'semanal' ? Number(el('ro-dia-semana').value) : null,
    dia_mes: freq === 'mensal' && el('ro-dia-mes').value ? Number(el('ro-dia-mes').value) : null,
    inicio: el('ro-inicio').value || hojeISO(),
    descricao: el('ro-descricao').value.trim() || null,
    rascunho: el('ro-rascunho').checked,
    ativa: el('ro-ativa').checked,
  };
  if (!campos.titulo || !campos.responsavel) { el('ro-msg').textContent = 'Preencha o que fazer e quem faz.'; return; }
  el('dlg-rotina').close();
  if (rotinaEditando) {
    Object.assign(rotinaEditando, campos);
    await gravar(db.from('rotinas').update(campos).eq('id', rotinaEditando.id), 'Erro ao salvar a rotina');
  } else {
    const nova = await gravar(db.from('rotinas').insert(campos).select().single(), 'Erro ao criar a rotina');
    if (nova) rotinas.push(nova);
  }
  pessoaAtual = campos.responsavel;
  localStorage.setItem('projetos-pessoa', pessoaAtual);
  preencherPessoas();
  desenharEquipe();
});
el('ro-apagar').addEventListener('click', async () => {
  const r = rotinaEditando;
  if (!confirm(`Apagar a rotina "${r.titulo}" e todo o histórico dela?`)) return;
  el('dlg-rotina').close();
  if (!(await gravar(db.from('rotinas').delete().eq('id', r.id), 'Erro ao apagar a rotina'))) return;
  rotinas = rotinas.filter((x) => x.id !== r.id);
  ocorrencias = ocorrencias.filter((x) => x.rotina_id !== r.id);
  desenharEquipe();
});


// =========================================================
// FILTROS
// =========================================================
el('busca').addEventListener('input', (e) => { filtro.busca = e.target.value.trim().toLowerCase(); desenhar(); });
el('busca').addEventListener('keydown', (e) => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
el('filtro-escopo').addEventListener('change', (e) => {
  filtro.escopo = e.target.value;
  localStorage.setItem('projetos-escopo', filtro.escopo);
  desenhar();
});
el('filtro-status').addEventListener('change', (e) => { filtro.status = e.target.value; desenhar(); });
el('filtro-idade').addEventListener('change', (e) => {
  filtro.idade = Number(e.target.value) || 0;
  localStorage.setItem('projetos-idade', filtro.idade);
  desenhar();
});
el('ordem-pendencias').addEventListener('change', (e) => {
  filtro.ordem = e.target.value;
  localStorage.setItem('projetos-ordem', filtro.ordem);
  desenhar();
});
el('btn-ajuda').addEventListener('click', () => el('dlg-ajuda').showModal());
el('btn-filtros').addEventListener('click', () => el('filtros-caixa').classList.toggle('abertos'));


// =========================================================
// TECLADO
// =========================================================
function focarCampo(seletor) {
  const c = document.querySelector(seletor);
  if (c) { c.scrollIntoView({ block: 'center' }); c.focus(); }
}

document.addEventListener('keydown', (e) => {
  if (el('tela-projetos').hidden) return;
  if (document.querySelector('dialog[open]')) return;
  const alvo = e.target;
  if (alvo.matches?.('input, textarea, select, [contenteditable]')) {
    if (e.key === 'Escape') alvo.blur();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  const feito = () => e.preventDefault();
  const p = projetos.find((x) => x.id === selecionado);

  if (k === '1' || k === '2' || k === '3') { feito(); trocarAba(['projetos', 'pauta', 'equipe'][Number(k) - 1]); }
  else if (k === '/') { feito(); el('busca').focus(); el('busca').select(); }
  else if (k === '?') { feito(); el('dlg-ajuda').showModal(); }
  else if (k === 's') {
    feito();
    const ordem = ['', 'pcp', 'melhoria'];
    el('filtro-escopo').value = ordem[(ordem.indexOf(filtro.escopo) + 1) % ordem.length];
    el('filtro-escopo').dispatchEvent(new Event('change'));
    avisar('Escopo: ' + (ESCOPOS[el('filtro-escopo').value] || 'todos'));
  }
  else if (k === 'o') {
    feito();
    el('ordem-pendencias').value = filtro.ordem === 'prazo' ? 'idade' : 'prazo';
    el('ordem-pendencias').dispatchEvent(new Event('change'));
    avisar(filtro.ordem === 'idade' ? 'Pendências: mais antigas primeiro' : 'Pendências: por prazo');
  }
  else if (k === 'p' && aba === 'pauta') { feito(); el('btn-copiar-pauta').click(); }
  else if (k === 'p' && aba === 'equipe') { feito(); el('btn-copiar-equipe').click(); }
  else if (aba === 'equipe') {
    const pessoas = pessoasDaEquipe();
    const i = pessoas.indexOf(pessoaAtual);
    if (k === 'n') { feito(); abrirRotina(null); }
    else if ((k === 'ArrowRight' || k === 'l') && pessoas.length) { feito(); pessoaAtual = pessoas[(i + 1) % pessoas.length]; desenharEquipe(); }
    else if ((k === 'ArrowLeft' || k === 'h') && pessoas.length) { feito(); pessoaAtual = pessoas[(i - 1 + pessoas.length) % pessoas.length]; desenharEquipe(); }
  }
  else if (aba === 'projetos') {
    if (k === 'ArrowDown' || k === 'j') { feito(); andarProjeto(1); }
    else if (k === 'ArrowUp' || k === 'k') { feito(); andarProjeto(-1); }
    else if (k === 'n') { feito(); abrirNovoProjeto(); }
    else if (!p) return;
    else if (k === 't') { feito(); focarCampo('.detalhe input[data-frente]'); }
    else if (k === 'f') { feito(); abrirFrente(p, null); }
    else if (k === 'h') { feito(); focarCampo('#hist-texto'); }
    else if (k === 'l') { feito(); focarCampo('#link-rotulo'); }
    else if (k === 'e') { feito(); focarCampo('#det-nome'); el('det-nome').select(); }
  }
});

// Voltou para a aba: recarrega para ficar igual ao app e ao quadro
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !el('tela-projetos').hidden && !document.querySelector('dialog[open]')) carregar();
});

iniciar();
