# Minha Eisenhower

App pessoal de pendencias: captura rapida no celular e Matriz de Eisenhower. Front-end PWA + Supabase.

## Quadro (estilo Trello)
`quadro.html` + `quadro.js` + `quadro.css`: listas e cartões arrastáveis em cima das mesmas tarefas.
Banco: tabela `listas` (colunas do quadro, por área) e, em `tarefas`, as colunas `lista_id`, `posicao` e `fonte` (app ou claude).
Atalhos: aperte `?` no quadro.

## Projetos (Projeto > Frente > Tarefa)
`projetos.html` + `projetos.js` + `projetos.css`, com três abas:
- **Projetos:** árvore de frentes e pendências, progresso, o que está parado (14 dias sem movimento), escopo (Escopo PCP / Melhoria contínua, a tarefa herda do projeto), prioridade, prazo-alvo, links e histórico de decisões.
- **Pauta:** o que levar ao one-on-one com o gerente (pendências marcadas 🗣, projetos parados, esperando alguém), com botão de copiar.
- **Equipe:** rotinas por pessoa (toda semana, todo mês, 2x por mês...) com feito / não feito por período, e as pendências de cada uma.

Banco: tabelas `projetos`, `frentes`, `projeto_historico`, `rotinas`, `rotina_ocorrencias`; em `tarefas`, `projeto_id`, `frente_id`, `escopo` (só tarefa solta) e `pauta`.
Atalhos: aperte `?` na tela.
