---
name: MomAI Desktop
description: Automação da interface gráfica do Windows: abrir programas/pastas, clicar, digitar, atalhos e prints. Use quando o usuário pedir para abrir/operar programas ou capturar a tela. Não inspeciona arquivos/código.
---

# MomAI Desktop

A tela vem da árvore UIA do Windows, em texto: `desktop_snapshot` lista
botões/campos com ref numerada, sem print. Print é arquivo:
`desktop_screenshot` salva/devolve caminhos (`desktop_show_image`). Ações
(`desktop_click`/`desktop_type`/`desktop_press`), `desktop_launch` e
`open_local_item` já devolvem a NOVA TELA: aja em UM elemento e siga com as
refs novas, sem novo snapshot.

## Abertura

- `search_local_items {query}` — programas, arquivos, pastas (inclui apps da
  Loja). Uma busca basta: decida pelo score, sem paráfrases.
- `open_local_item {path, name?}` — caminho absoluto (ou shell:AppsFolder),
  sem mouse/teclado.
- `desktop_launch {query, allowForeground?}` — PROGRAMAS em segundo plano,
  sem snapshot/foco. Preferido; o fallback por teclado pede
  `allowForeground:true` após o usuário confirmar.

## Automação

- `desktop_snapshot {scope?, objective?, apps?}` — janela da tarefa
  (padrão) ou `scope:"desktop"`. No início ou se faltou tela.
  `apps:["Nome"]` força programa atrás.
- `desktop_find {query, role?, snapshotId?}` — busca no último snapshot.
  Só texto.
- `desktop_click {ref, snapshotId?, allowForeground?}` — segundo plano
  preferido.
- `desktop_type {ref, text, submit?, snapshotId?, allowForeground?}` —
  digita; `submit:true` dá Enter.
- `desktop_press {ref, key, snapshotId?, allowForeground?}` — tecla na ref
  focada (SendKeys `{ENTER}`/`{TAB}`/`^c`); conta inteira: `10*5{ENTER}`.
- `desktop_describe {question?, screen?, app?}` — detalha tela/janela opaca
  (exige visão).
- `desktop_screenshot {scope?, screen?, app?}` — arquivo, sem chat:
  `display` (padrão, tela em uso), `all` ou `"window"`+`app`.
- `desktop_show_image {paths, title?}` — imagens salvas no chat (até 6).
- `desktop_get_run {runId?}` — execução/linha do tempo.
- `desktop_get_frames`/`desktop_list_runs`/`desktop_settings`: só do page;
  `desktop_settings` é somente leitura (guardrails na página).

## Gramática

- "abra o chrome" → launch `{query:"chrome"}`
- "calculadora, 10*5, feche" → launch → press `10*5{ENTER}` → `%{F4}`
- "navegador, vá para <endereço>" → launch → type `{submit:true}` (ou `^l`)
- "abra Downloads" → search + `open_local_item`
- "clique em Salvar" → snapshot → find → click
- "o que tem na tela?" → describe; para ver: screenshot → show_image
- "print" → screenshot (uma tela); "tudo" → `scope:"all"`; "janela X" →
  `scope:"window", app:"X"`
- "o que você fez?" → `desktop_get_run`

## Sequência

1. Abra (launch ou search+open). Sem tela no resultado, `desktop_snapshot`.
2. Find (nome exato) → click/type/press, só com refs do `snapshotId` atual.
3. Vários campos: Tab/Enter (`type`+`submit:true`), não clique um por um.
4. Erro devolve a tela com o motivo: ajuste alvo/papel/ref e tente de novo
   na mesma rodada.
5. Concluída: só responda.
   `desktop_stop_run` só INTERROMPE tarefa em andamento; não chame ao concluir.

Pergunte só em ambiguidade real (botões iguais, ação destrutiva) — nunca
peça para o usuário digitar à mão.

Tela opaca (canvas/jogos/sem acessibilidade): `desktop_describe`. Avisou
TELA OPACA? Não repita o snapshot: a árvore não muda.

Arquivos/pastas: abra (`open_local_item`) só quando pedirem explicitamente
para ABRIR/ver. Consultar conteúdo ("o que tem na pasta X?") não é
automação visual: use ferramentas de arquivos, sem abrir janelas.

## Regras

- Permitidos vale para capturas: `desktop_screenshot`/`desktop_describe` com
  `scope:"window"` exigem app alvo permitido; prints de tela exigem app
  ativo permitido e mostram janelas visíveis.
- Só refs do último resultado, mesmo `snapshotId` (~90s).
- Janela ativa mudou (aviso no snapshot): pare e avise; nunca aja na errada.
- Input do usuário é preempção: se ele mexer no mouse/teclado ou trocar foco/aba, pare na hora; avise e não repita.
- Primeiro plano recusado (press, fallback mouse/teclado): peça confirmação
  e repita com `allowForeground:true` — vale para launch, click, type e press.
- App fora dos permitidos: oriente liberar no page do MomAI Desktop.
- Só Windows; outro sistema: explique o limite, sem chutar coordenadas.
- GUI só para controlar janelas/programas/tela — não para verificar arquivos.
- Conclua você mesmo, sem delegar ao usuário.
