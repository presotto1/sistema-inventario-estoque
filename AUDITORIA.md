# Auditoria Técnica Completa — Sistema de Inventário de Estoque

- **Data da auditoria:** 2026-12-08
- **Escopo:** Inspeção estática e arquitetural integral do repositório (`index.html`, `css/style.css`, `js/*.js`, `lib/xlsx.full.min.js`, `tests/*.test.js`, `README.md`, `package.json`, `.gitignore`).
- **Regra seguida:** Nenhum arquivo de código, teste ou configuração existente foi alterado; este documento registra exclusivamente os achados verificados com arquivo e linha.

---

## Sumário Executivo

| Dimensão | Avaliação Geral | Principais Riscos |
| :--- | :---: | :--- |
| **1. Bugs e Edge Cases** | 🟡 Atenção | Fila de bipagem sem `try/catch` por item; `DB.add/put` resolvendo em `req.onsuccess` em vez de `tx.oncomplete`; restauração `replaceAllStores` sem lotes + pico duplo de RAM; exclusão/substituição não-atômicas. |
| **2. Segurança** | 🔴 Crítico | **SheetJS `0.18.5`** com CVEs conhecidos (CVE-2023-30533, CVE-2024-22363); ausência de CSP; `window.open` sem `noopener` + `document.write`; escape HTML usado dentro de bloco `<style>` (`@page`); ausência de limite de tamanho no upload. |
| **3. Performance (50k/100k)** | 🟡 Atenção | Motor em memória é rápido (<100 ms), mas há gargalos reais no navegador: `<select>` truncado em 1.500 SKUs (oculta 48.500), loop de `DB.delete` individual em vínculos órfãos, `replaceAllStores` monolítico e caches de 100k retidos em RAM. |
| **4. Arquitetura** | 🟡 Atenção | IIFEs monolíticas (`contagem.js` 2.514 linhas, `enderecos.js` 2.484 linhas, função de 627 linhas em `relatorios.js`), código morto (`#modal-editar-bipagem`), duplicação de lógica Excel/PDF e alto acoplamento por globais implícitos. |
| **5. Testes** | 🟡 Atenção | 69 testes unitários/integrados em Node com mocks em memória, mas **0 testes E2E em navegador real** (IndexedDB em disco, DOM real, upload de arquivos, impressão, reinício de aba). |
| **6. Acessibilidade / Coletor** | 🟠 Fraco | 8 modais sem `role="dialog"`, `aria-modal`, `Escape` ou *focus trap*; 0 `:focus-visible`; 0 `inputmode="numeric"`; 9 `<h1>` na mesma página; uso de `confirm()`/`alert()` nativos. |
| **7. DevOps** | 🔴 Ausente | Sem CI (GitHub Actions), sem linter/formatter (ESLint/Prettier/EditorConfig), sem `CHANGELOG.md`, sem `CONTRIBUTING.md`, sem releases/tags. |
| **8. Consistência README** | 🟡 Desatualizado | Faltam 5 arquivos de teste na lista, limite de PDF diverge (`1.000` vs `1.500`), regras de quantidade efetiva não documentadas na seção de negócio e menção ao modal de edição legado. |
| **9. Operação Real de Inventário** | 🟡 Parcial | Faltam contagem cega, rodadas formais (1ª/2ª/3ª contagem), consolidação multi-coletor, PWA instalável com Service Worker, leitura por câmera e controle de lote/validade/UM. |

### Contagem de Achados por Severidade

- 🔴 **Crítico:** 3 achados (**1 corrigido**, 2 pendentes)
- 🟠 **Alto:** 12 achados (**6 corrigidos**, 6 pendentes)
- 🟡 **Médio:** 16 achados (**1 corrigido**, 15 pendentes)
- 🔵 **Baixo:** 10 achados (**0 corrigidos**, 10 pendentes)
- **Total:** 41 achados (**8 corrigidos** na branch `correcoes-auditoria`, **33 pendentes**)

### Tabela de Status (Corrigido / Pendente)

| ID | Severidade | Resumo do Achado | Status | Commit |
| :--- | :---: | :--- | :---: | :---: |
| `CRIT-01` | 🔴 Crítico | SheetJS `0.18.5` com CVEs conhecidos | ⏳ Pendente | — |
| `CRIT-02` | 🔴 Crítico | Ausência de CSP e padrões incompatíveis com CSP estrita | ⏳ Pendente | — |
| `CRIT-03` | 🔴 Crítico | Perda silenciosa da fila de bipagens em caso de erro individual | ✅ **Corrigido** | `3b7a384` |
| `ALTO-01` | 🟠 Alto | Escritas IndexedDB resolvem em `req.onsuccess` em vez de `tx.oncomplete` | ✅ **Corrigido** | `a6856f8` |
| `ALTO-02` | 🟠 Alto | Trava de concorrência assimétrica entre fila e ajustes/estornos | ✅ **Corrigido** | `05f7722` |
| `ALTO-03` | 🟠 Alto | `DB.replaceAllStores` com pico duplo de RAM na restauração | ⏳ Pendente | — |
| `ALTO-04` | 🟠 Alto | Substituição na importação não-atômica e `DB.delete` 1-em-1 | ✅ **Corrigido** | `f20b147` |
| `ALTO-05` | 🟠 Alto | `excluirInventario` em 7 transações separadas sem atomicidade | ✅ **Corrigido** | `fd30982` |
| `ALTO-06` | 🟠 Alto | Catálogo truncado em 1.500 no seletor e tabelas cortadas sem aviso | ✅ **Corrigido** | `6ba0281` |
| `ALTO-07` | 🟠 Alto | `carregarUltimasBipagens` quebra após 60 estornos consecutivos | ✅ **Corrigido** | `a8bbcfd` |
| `ALTO-08` | 🟠 Alto | Sem validação de tamanho máximo / assinatura no upload | ⏳ Pendente | — |
| `ALTO-09` | 🟠 Alto | Injeção de string CSS em `@page` no relatório de impressão | ⏳ Pendente | — |
| `ALTO-10` | 🟠 Alto | `sanitizarCelulaExcel` incompleta para `\n` e `\|` (DDE) | ⏳ Pendente | — |
| `ALTO-11` | 🟠 Alto | Zero testes E2E em navegador real (Playwright) | ⏳ Pendente | — |
| `ALTO-12` | 🟠 Alto | Ausência de CI/CD, linter e padronização de código/EOL | ⏳ Pendente | — |
| `MED-01` | 🟡 Médio | `DB.abrir()` sem singleton de Promise em andamento | ⏳ Pendente | — |
| `MED-02` | 🟡 Médio | Listeners `async` sem `try/catch` e sem handler `unhandledrejection` | ⏳ Pendente | — |
| `MED-03` | 🟡 Médio | Precisão de ponto flutuante (IEEE-754) em cálculos monetários | ✅ **Corrigido** | `7f962e4` |
| `MED-04` | 🟡 Médio | `salvarItemManual` não invalida `analiticoListaCacheLoaded` | ⏳ Pendente | — |
| `MED-05` | 🟡 Médio | Código morto `#modal-editar-bipagem` e `salvarEdicaoBipagem` | ⏳ Pendente | — |
| `MED-06` | 🟡 Médio | Retenção de grandes arrays em memória ao trocar de tela | ⏳ Pendente | — |
| `MED-07` | 🟡 Médio | Filtro de período dessincroniza bipagens e estornos em dias distintos | ⏳ Pendente | — |
| `MED-08` | 🟡 Médio | Arquitetura monolítica com arquivos > 2.400 linhas | ⏳ Pendente | — |
| `MED-09` | 🟡 Médio | Duplicação de motores de exportação PDF/Excel e helpers | ⏳ Pendente | — |
| `MED-10` | 🟡 Médio | Acessibilidade insuficiente em modais (`role="dialog"`, `Escape`) | ⏳ Pendente | — |
| `MED-11` | 🟡 Médio | Usabilidade em celular e coletor RF (`inputmode`, `confirm`/`alert`) | ⏳ Pendente | — |
| `MED-12` | 🟡 Médio | Inconsistências entre `README.md` e o código atual | ⏳ Pendente | — |
| `MED-13` | 🟡 Médio | Ausência de PWA (`manifest.json` + Service Worker) offline HTTPS | ⏳ Pendente | — |
| `MED-14` | 🟡 Médio | `simularContagemArquivo` carrega todo o `.txt` em RAM | ⏳ Pendente | — |
| `MED-15` | 🟡 Médio | Falta de seleção de aba na importação de planilhas `.xlsx` | ⏳ Pendente | — |
| `MED-16` | 🟡 Médio | `comparativo.js` carrega todos os inventários ao abrir a tela | ⏳ Pendente | — |
| `BAIXO-01` a `BAIXO-10` | 🔵 Baixo | Melhorias incrementais de UX, DX, acessibilidade e limpeza | ⏳ Pendente | — |

---

## Classificação Consolidada por Severidade

### 🔴 CRÍTICO

#### [CRIT-01] Biblioteca SheetJS (`lib/xlsx.full.min.js`) na versão `0.18.5` com CVEs conhecidos
- **Local:** `lib/xlsx.full.min.js` (versão verificada em runtime: `XLSX.version === "0.18.5"`), `js/importar.js:179-184`, `js/enderecos.js:460+`, `README.md:182`.
- **Descrição:** O projeto embute SheetJS Community Edition `0.18.5` (última versão publicada no npm em 2022) para fazer parsing de arquivos `.xlsx`/`.xls`/`.csv` enviados pelo usuário. Essa versão possui vulnerabilidades públicas conhecidas:
  - **CVE-2023-30533** (CVSS 7.8 — *Prototype Pollution* ao processar planilhas maliciosas em versões `< 0.19.3`).
  - **CVE-2024-22363** (CVSS 7.5 — *Regular Expression Denial of Service / ReDoS* em versões `< 0.20.2`).
- **Impacto:** Uma planilha `.xlsx` especialmente construída (ou corrompida externamente) pode poluir `Object.prototype` no contexto da página ou congelar permanentemente a aba do navegador durante a importação.
- **Mitigação:** Atualizar para o tarball oficial mais recente da SheetJS (`>= 0.20.3`, baixado do CDN oficial `cdn.sheetjs.com` e mantido offline em `lib/`) ou migrar para biblioteca mantida no npm (`exceljs` / `read-excel-file` + `write-excel-file`), além de executar o parsing em **Web Worker** com timeout.

#### [CRIT-02] Ausência total de Content Security Policy (CSP) e padrões incompatíveis com CSP estrita
- **Local:** `index.html:1-15`, `js/analise.js:1059`, `js/relatorios.js:1166-1167`, `js/analise.js:1014-1061`, `js/relatorios.js:1597-1604`.
- **Descrição:** `index.html` não define `<meta http-equiv="Content-Security-Policy" ...>`. Além disso, as janelas de impressão geradas por `window.open('', '_blank')` + `win.document.write(...)` injetam `<script>window.onload = () => window.print();</script>` (`js/analise.js:1059`) e handlers inline `onclick="window.print()"` / `onclick="window.close()"` (`js/relatorios.js:1166-1167`), que impediriam a ativação de `script-src 'self'` sem `'unsafe-inline'`. As chamadas `window.open('', '_blank')` também não passam `'noopener'`.
- **Impacto:** Sem CSP, qualquer falha futura de sanitização em um dos 90+ pontos de `innerHTML` ou qualquer *Prototype Pollution* (CRIT-01) resulta em execução irrestrita de JavaScript com acesso integral ao IndexedDB (todos os inventários e backups).
- **Mitigação:** Adicionar `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; object-src 'none'; base-uri 'self';">`, substituir `window.open` + `document.write` por `<iframe>` oculto ou `Blob URL` sem inline handlers, e remover `<script>`/`onclick=` inline.

#### [CRIT-03] ~~Perda silenciosa da fila de bipagens em caso de erro individual + Unhandled Promise Rejection~~ ✅ **CORRIGIDO**
- **Local:** `js/contagem.js:878-905`.
- **Status:** Corrigido na branch `correcoes-auditoria` (`try/catch` por item em `drenarFilaLeitura` com alerta sonoro + `toast` indicando o EAN que falhou, `.catch()` em `enfileirarBipagem` e teste de regressão em `tests/crit03_fila_bipagem.test.js`).
- **Descrição:** `enfileirarBipagem` chama `drenarFilaLeitura()` sem `.catch()`. Dentro de `drenarFilaLeitura()`, o laço `while (filaLeitura.length > 0)` faz `await processarBipagem(ean)` sem `try/catch` interno:
  ```js
  while (filaLeitura.length > 0) {
    const ean = filaLeitura.shift();
    await processarBipagem(ean); // se lançar erro, aborta o loop inteiro!
  }
  ```
- **Impacto:** Em leitura em rajada (coletor/leitor óptico), se uma única leitura falhar por `QuotaExceededError`, erro transitório do IndexedDB ou exceção inesperada, **todas as leituras já enfileiradas em `filaLeitura` ficam presas sem processamento** até uma nova bipagem, e a promise rejeitada não é tratada (sem feedback ao operador).
- **Mitigação:** Envolver `await processarBipagem(ean)` em `try { ... } catch (err) { console.error(err); toast('Falha ao registrar bipagem: ' + err.message, true); }` dentro do `while`, mantendo a drenagem dos demais itens.

---

### 🟠 ALTO

#### [ALTO-01] ~~Operações de escrita no IndexedDB resolvem em `req.onsuccess` em vez de `tx.oncomplete`~~ ✅ **CORRIGIDO**
- **Local:** `js/db.js:124-176`.
- **Status:** Corrigido na branch `correcoes-auditoria` (`add`, `put`, `delete` e `clear` agora passam pelo helper `escrever`, resolvendo apenas após `tx.oncomplete` e rejeitando em `req.onerror`, `tx.onerror` e `tx.onabort`; testes de regressão em `tests/alto01_transacoes_db.test.js`).
- **Descrição:** `add`, `put`, `remover` (`delete`) e `clear` usam `promessa(req)`, que resolve a Promise em `req.onsuccess` — antes de a transação IndexedDB ser efetivamente confirmada (`tx.oncomplete`).
- **Impacto:** Se o navegador abortar a transação no commit (ex.: disco cheio / `QuotaExceededError` na gravação física ou fechamento abrupto), o chamador (`processarBipagem`, `registrarAjusteManual`, `encerrarInventario`) já considerou a operação bem-sucedida e atualizou o cache em memória (`cachePorEan`), gerando dessincronia silenciosa entre tela e banco.
- **Mitigação:** Aguardar `tx.oncomplete` nas operações `readwrite` (capturando `req.result` em `req.onsuccess` e resolvendo apenas em `tx.oncomplete`, rejeitando em `tx.onerror`/`tx.onabort`).

#### [ALTO-02] ~~Trava de concorrência assimétrica entre `filaLeitura` e operações de ajuste/estorno~~ ✅ **CORRIGIDO**
- **Local:** `js/contagem.js:18-20, 878-915, 1170-1300, 1720-1755, 1875-1915, 2375-2510`.
- **Status:** Corrigido na branch `correcoes-auditoria` (todas as mutações de contagem — bipagem, cadastro manual de avulso, ajuste manual, estorno individual, desfazer última bipagem e excluir bipagem — agora passam pela fila FIFO única `executarNaFilaContagem`, uma por vez, e `aguardarFilaLeitura` com timeout silencioso de 1,5 s foi removido; testes em `tests/alto02_fila_unica_contagem.test.js`).
- **Descrição:** `submeterAjusteManualEan` e `solicitarEstornoBipagemNoModal` aguardam `aguardarFilaLeitura()` e usam a flag `ajusteEmAndamento`, mas:
  1. `processarBipagem` **não** verifica nem aguarda `ajusteEmAndamento` — se o leitor óptico disparar durante um ajuste/estorno, `processarBipagem` lê/escreve concorrentemente.
  2. `desfazerUltimaBipagem` (`1702`) e `excluirBipagem` (`1853`) **não** verificam `ajusteEmAndamento` nem aguardam `filaLeitura`, podendo disparar cliques duplos simultâneos.
  3. `aguardarFilaLeitura()` (`2350-2356`) desiste silenciosamente após 100 tentativas (1,5 s) e prossegue mesmo se a fila ainda estiver drenando.
- **Mitigação:** Serializar **todas** as mutações de contagem (`processarBipagem`, `salvarItemManual`, `submeterAjusteManualEan`, `solicitarEstornoBipagemNoModal`, `desfazerUltimaBipagem`, `excluirBipagem`) em uma única fila/mutex assíncrono (`executarNaFilaDeContagem(fn)`).

#### [ALTO-03] `DB.replaceAllStores` enfileira 150k+ escritas sincronamente em uma única transação + pico duplo de memória na restauração
- **Local:** `js/db.js:256-275`, `js/app.js:549-600`.
- **Descrição:** `importarBackupJson` carrega **todas** as 10 stores atuais para `estadoAnterior` na RAM (`app.js:550-561`) mesmo quando `DB.replaceAllStores` (atômico) está disponível, mantendo simultaneamente em memória o JSON inteiro do backup + o banco anterior inteiro (~200–400 MB em bases 50k/100k). Em seguida, `DB.replaceAllStores` executa um loop síncrono de `st.add()` para todos os registros sem *chunking* nem pausa, travando a thread principal e podendo falhar por limite de IPC/transação no Chrome/Edge mobile.
- **Mitigação:** Só carregar `estadoAnterior` no caminho de fallback (quando `replaceAllStores` não existir) ou implementar restauração em *staging* / lotes controlados com aviso de progresso e limite de memória; testar restauração real com backup de 50k/100k no Chromium.

#### [ALTO-04] ~~Exclusão de 1-em-1 de `vinculosEndereco` órfãos na importação (até 50.000 transações) e substituição não-atômica~~ ✅ **CORRIGIDO**
- **Local:** `js/db.js:235-251`, `js/importar.js:720-792`.
- **Status:** Corrigido na branch `correcoes-auditoria` (criado `DB.deleteMany(nome, ids)` em transação única `readwrite` e alterado o modo Substituir em `gravarNoBanco` para gravar os novos produtos antes de remover os antigos e os vínculos órfãos em lote único, revertendo inserções parciais em caso de falha; testes em `tests/alto04_substituir_importacao.test.js`).
- **Descrição:** No modo **Substituir**, `gravarNoBanco` apaga `produtos` (`deleteWhere`), depois executa `await DB.delete('vinculosEndereco', vincsAntigos[i].id)` dentro de um `for` (1 transação IndexedDB por vínculo órfão!), e só então chama `DB.addMany('produtos', produtosValidos)`.
- **Impacto:**
  1. Se houver 10.000 vínculos órfãos, serão abertas **10.000 transações sequenciais**, travando a importação por dezenas de segundos.
  2. Se `DB.addMany` falhar no meio (ex.: `QuotaExceededError`), os produtos anteriores já foram apagados sem rollback, deixando o inventário vazio/corrompido.
- **Mitigação:** Criar `DB.deleteMany(nome, ids)` em transação em lote e guardar salvaguarda ou validar quota estimada (`navigator.storage.estimate()`) antes de apagar.

#### [ALTO-05] ~~`excluirInventario` executa 7 transações separadas sem atomicidade~~ ✅ **CORRIGIDO**
- **Local:** `js/db.js:251-311`, `js/app.js:54-71`.
- **Status:** Corrigido na branch `correcoes-auditoria` (adicionado `DB.deleteAtomic` em transação única `readwrite` cobrindo todas as 8 stores — `bipagens`, `ajustesContagem`, `produtos`, `logs`, `vinculosEndereco`, `enderecosInventario`, `inventarios` e `configuracoes` — garantindo comportamento tudo-ou-nada; testes em `tests/alto05_exclusao_atomica_inventario.test.js`).
- **Descrição:** `excluirInventario` chama 6 `DB.deleteWhere(...)` sequenciais seguidos de `DB.delete('inventarios', id)` em 7 transações independentes.
- **Impacto:** Se o navegador for fechado ou ocorrer erro no meio, o inventário permanece parcialmente excluído (ex.: sem bipagens, mas ainda listado como ativo com produtos).
- **Mitigação:** Executar a exclusão em ordem segura ou dentro de uma única transação `readwrite` abrangendo todas as stores afetadas.

#### [ALTO-06] ~~Catálogo truncado silenciosamente em 1.500 itens no seletor de vinculação de endereços (e tabelas truncadas sem paginação)~~ ✅ **CORRIGIDO**
- **Local:** `index.html:926-929`, `js/enderecos.js:1910-2065, 2190, 2441, 2479`, `js/comparativo.js:992-994, 1051-1053`.
- **Status:** Corrigido na branch `correcoes-auditoria` (substituído `<select id="vinc-select-produto">` com corte em 1.500 itens por campo de busca `<input>` + `<datalist id="vinc-produtos-datalist">` que pesquisa todo o catálogo por EAN, código ou descrição; adicionada mensagem explícita `"Mostrando X de Y registros"` em todas as 7 tabelas cortadas em `js/enderecos.js` e `js/comparativo.js`; testes em `tests/alto06_seletor_e_truncamento.test.js`).
- **Descrição:** Em `js/enderecos.js:1935`, `catalogados.slice(0, 1500)` limita o `<select>` de produtos a 1.500 opções sem qualquer aviso ou busca server/indexada. Em um inventário de 50.000 produtos, **48.500 SKUs ficam inacessíveis** para vinculação manual. Da mesma forma, várias tabelas em `enderecos.js` e `comparativo.js` aplicam `.slice(0, 200/250/300)` sem paginação nem mensagem indicando registros ocultos.
- **Mitigação:** Substituir o `<select>` gigante por um campo de busca/autocomplete por EAN/SKU (usando índice `inv_ean`/`inv_codigo`) e adicionar paginação ou aviso explícito de truncamento nas tabelas limitadas.

#### [ALTO-07] ~~`carregarUltimasBipagens` busca apenas os últimos 60 registros — quebra após 60 estornos consecutivos~~ ✅ **CORRIGIDO**
- **Local:** `js/db.js:205-233`, `js/contagem.js:1772-1778`.
- **Status:** Corrigido na branch `correcoes-auditoria` (`DB.getLast` agora aceita um predicado opcional `filtroFn` e percorre o cursor reverso até reunir `limite` registros ativos ou chegar ao início do store; `carregarUltimasBipagens` usa o filtro de bipagens não estornadas com `limite = 20`; testes em `tests/alto07_ultimas_bipagens.test.js`).
- **Descrição:** `DB.getLast('bipagens', 'inventarioId', inventarioAtivo.id, 60)` recupera apenas os 60 registros mais recentes e depois filtra `!cacheIdsBipagensEstornadas.has(b.id)`.
- **Impacto:** Se existirem mais de 60 bipagens estornadas no topo do histórico (ex.: erro de leitura em lote seguido de estornos), a tela exibe `"Nenhuma bipagem ativa registrada neste inventário"` e esconde `#btn-desfazer`, embora existam centenas de bipagens ativas anteriores.
- **Mitigação:** Passar um predicado de filtro para `DB.getLast` (ex.: `DB.getLastFiltrado(..., filtroFn, 20)`) que continue percorrendo o cursor reverso até coletar 20 registros ativos ou atingir o início do store.

#### [ALTO-08] Sem validação de tamanho máximo de arquivo no upload (risco de OOM / travamento da aba)
- **Local:** `js/importar.js:154-238`, `js/app.js:537-545`, `js/contagem.js:1920-1922`, `js/enderecos.js:1570+`.
- **Descrição:** Nenhum ponto de leitura de arquivo (`processarArquivo`, `importarBackupJson`, `simularContagemArquivo`, importação de endereços) verifica `file.size` antes de carregar o arquivo inteiro em RAM via `FileReader.readAsArrayBuffer(file)` ou `await file.text()`, nem valida *magic bytes* (`PK\x03\x04` para `.xlsx`, `D0 CF 11 E0` para `.xls`).
- **Impacto:** Um usuário selecionando um arquivo de 150 MB+ ou um binário renomeado para `.xlsx`/`.json` pode derrubar a aba por falta de memória (especialmente em coletores Android com 2–4 GB de RAM).
- **Mitigação:** Impor limite explícito configurável (ex.: 25 MB para planilhas/TXT, 100 MB para backups JSON) com alerta amigável e validar assinatura básica de arquivo.

#### [ALTO-09] Injeção de string CSS em `@page` no HTML de impressão (`js/relatorios.js`)
- **Local:** `js/relatorios.js:948-962`.
- **Descrição:** `gerarHtmlRelatorioImpressao` interpola `esc(id.nome)` dentro de propriedades CSS `content: "${esc(id.nome)}";` no bloco `<style>`. A função `esc()` escapa apenas entidades HTML (`& < > " '`), **não** sequências de escape CSS (como barra invertida `\` no final do texto, que escapa a aspa de fechamento do `content`, ou quebras de linha `\n` dentro de string CSS).
- **Impacto:** Um nome de inventário contendo `\` (ex.: `Estoque Setor A\`) corrompe a regra `@page` do relatório PDF; nomes maliciosos podem quebrar o contexto CSS de impressão.
- **Mitigação:** Criar helper dedicado `escCssString(s)` que neutralize `\`, `"`, `'`, `\n`, `\r` e `<` antes de interpolar em `content: "..."`.

#### [ALTO-10] `sanitizarCelulaExcel` incompleta para DDE/Formula Injection em LibreOffice/Excel
- **Local:** `js/ui.js:76-83`, `js/analise.js:930-945`, `js/importar.js:770-795`, `js/relatorios.js:1235-1391`.
- **Descrição:**
  1. `sanitizarCelulaExcel` verifica `/^[=+\-@\t\r]/`, mas não contempla `\n` (quebra de linha inicial) nem `|` (pipe usado em fórmulas DDE no LibreOffice Calc) e faz `.trim()` antes — se uma célula vier com `\u00A0=CMD|...` ou `\n=1+1`, pode escapar dependendo do parser.
  2. Em `js/relatorios.js:1247`, na aba `Resumo_Executivo`, apenas `B2`, `B4` e `B7` recebem `t = 's'; z = '@'` (outras células de texto como `C2..C20` não recebem explicitamente).
- **Mitigação:** Expandir a regex para `/^[\s\u00A0]*[=+\-@|\t\r\n]/` (preservando `"-"` isolado) e aplicar `t = 's'; z = '@'` em todas as colunas textuais de todas as abas geradas.

#### [ALTO-11] Zero testes automatizados E2E em navegador real (UI, IndexedDB em disco, reload, uploads e exports)
- **Local:** `tests/*.test.js` (14 arquivos, 69 testes), `package.json:1-9`.
- **Descrição:** Toda a suíte roda em Node.js com bancos em memória (`criarDbV4Memoria`) e DOMs parciais em `vm`. Como demonstrado na própria Etapa 6 (quando o bug crítico `resolverOperadorParaBipagem` passou por 65 testes Node), fluxos reais de browser — persistência pós-reload no IndexedDB nativo, eventos reais de teclado/foco, `FileReader` com `.xlsx`, download de `.json`/`.xlsx`, pop-up de impressão e layout mobile — **não possuem cobertura automatizada**.
- **Mitigação:** Adotar **Playwright** (seção 5 abaixo) executando os fluxos críticos contra servidor HTTP local em Chromium headless e mobile viewport.

#### [ALTO-12] Ausência completa de CI/CD, linter e padronização de código/EOL
- **Local:** Raiz do repositório (ausência de `.github/`, `.eslintrc*`, `.prettierrc*`, `.editorconfig`, `CHANGELOG.md`, `CONTRIBUTING.md`), `package.json:1-9`.
- **Descrição:** Não existe pipeline de integração contínua para rodar `npm test` em pushes/PRs, nem linter para detectar erros estáticos como chamadas a funções inexistentes (`no-undef` teria bloqueado `resolverOperadorParaBipagem` instantaneamente!). Além disso, o Git emite avisos constantes de `LF will be replaced by CRLF` por falta de `.gitattributes` / `.editorconfig`.
- **Mitigação:** Criar `.github/workflows/ci.yml`, `eslint.config.mjs` (com `no-undef`, `no-unused-vars`, `no-floating-promises`), `.editorconfig`, `.gitattributes`, `CHANGELOG.md` e `CONTRIBUTING.md`.

---

### 🟡 MÉDIO

#### [MED-01] `DB.abrir()` sem singleton de Promise em andamento (race condition no boot)
- **Local:** `js/db.js:102-122`.
- **Descrição:** `if (conexao) return Promise.resolve(conexao);` só protege após `req.onsuccess`. Chamadas concorrentes no `DOMContentLoaded` (`Promise.all([DB.get(...), DB.getAll(...)])`) disparam múltiplos `indexedDB.open(NOME, VERSAO)` em paralelo.
- **Mitigação:** Armazenar `let promessaConexao = null` enquanto a abertura estiver pendente e limpar em erro/close.

#### [MED-02] 9 listeners `async` sem `try/catch` e ausência de handler global `unhandledrejection`
- **Local:** `js/analise.js:90`, `js/app.js:171, 211`, `js/comparativo.js:491`, `js/contagem.js:247, 267, 275`, `js/dashboard.js:60`, `js/operadores.js:674`.
- **Descrição:** Handlers `addEventListener(..., async () => { ... })` sem `try/catch` silenciam erros em rejeições não tratadas (sem feedback visual `toast` ao usuário).
- **Mitigação:** Envolver handlers `async` em helper `comErroTratado(fn)` e registrar `window.addEventListener('unhandledrejection', ...)` para exibir erro amigável e logar no console.

#### [MED-03] ~~Precisão de ponto flutuante (IEEE-754) em cálculos monetários~~ ✅ **CORRIGIDO**
- **Local:** `js/ui.js:110-120`, `js/analise.js:319, 399-470, 514-516, 626, 680-683`, `js/comparativo.js:212, 248, 389, 414-415`, `js/operadores.js:590-591`, `js/relatorios.js:39-41`.
- **Status:** Corrigido na branch `correcoes-auditoria` (criado helper único `UI.arredondarCentavos` em `js/ui.js` sem erro binário IEEE-754 — ex.: `1.005 -> 1.01`, `-1.005 -> -1.01` — aplicado em todos os cálculos monetários de `js/analise.js`, `js/comparativo.js`, `js/operadores.js` e `js/relatorios.js`, com acumulação em centavos inteiros em `calcularResumo`; gabarito oficial preservado 100%; testes em `tests/med03_arredondamento_centavos.test.js`).
- **Descrição:** O código usa `Math.round(valor * 100) / 100` em dezenas de pontos. Em JavaScript IEEE-754, valores como `1.005 * 100` resultam em `100.49999999999999` → arredondado para `1.00` em vez de `1.01`. Além disso, `valorTotalEstoque` soma `qtd * custo` em float sem arredondamento por item, enquanto `totalFaltaVal` soma `difValor` já arredondados por item, podendo gerar discrepância de R$ 0,01–0,05 em grandes volumes.
- **Mitigação:** Centralizar aritmética monetária em centavos inteiros (`Math.round((v + Number.EPSILON) * 100)` ou `arredondarCentavos` único em `UI`/`Analise`) e operar somatórios em inteiros de centavos antes de dividir por `100`.

#### [MED-04] `salvarItemManual` não invalida `analiticoListaCacheLoaded`
- **Local:** `js/contagem.js:1151-1255`.
- **Descrição:** Ao cadastrar um item avulso pelo modal `#modal-manual`, o cache `cachePorEan` é atualizado, mas `analiticoListaCacheLoaded` não é resetado para `false`, deixando o painel **Produtos Contados** desatualizado se já tiver sido carregado antes.
- **Mitigação:** Definir `analiticoListaCacheLoaded = false;` ao final de `salvarItemManual` e atualizar a aba analítica se estiver ativa.

#### [MED-05] Código morto remanescente: `#modal-editar-bipagem` e `salvarEdicaoBipagem`
- **Local:** `index.html:593-616` (aprox.), `js/contagem.js:16, 430-431, 1783-1850`.
- **Descrição:** Após a Etapa 6 redirecionar `editarBipagem(id)` para `abrirModalProdutoContagem(bipagem.ean)`, o modal `#modal-editar-bipagem`, a variável `idBipagemEditando` e as funções `fecharModalEditarBipagem` / `salvarEdicaoBipagem` nunca mais são abertas nem acionadas.
- **Mitigação:** Remover o HTML morto e as funções não utilizadas (ajustando qualquer teste que ainda referencie esse ID).

#### [MED-06] Retenção de grandes arrays em memória ao trocar de tela (vazamento lógico de memória)
- **Local:** `js/contagem.js:43` (`analiticoListaCache`, `cacheProdutosMapa`), `js/analise.js` (`dadosCompletos`, `dadosFiltrados`), `js/importar.js:120-123` (`dadosPlanilha`, `produtosValidos`), `js/dashboard.js:295-315` (`CONSOLIDADO`).
- **Descrição:** Caches de 50k produtos / 100k bipagens permanecem alocados nas closures de cada módulo mesmo quando o usuário navega para outra tela. Em `dashboard.js` modo `CONSOLIDADO`, todos os inventários são carregados e concatenados simultaneamente em `dadosBase`.
- **Mitigação:** Limpar `analiticoListaCache`, `dadosCompletos` e `dadosPlanilha` ao sair da respectiva tela via `UI.aoMudarTela(...)` e agregar inventários no modo consolidado incrementalmente por resumo/categoria em vez de concatenar todas as linhas brutas.

#### [MED-07] Filtro de período (`dataDe`/`dataAte`) dessincroniza bipagens e estornos em dias diferentes
- **Local:** `js/dashboard.js:303-342`, `js/relatorios.js:119-121`, `js/operadores.js:434-437`.
- **Descrição:** `filtrarBipagensPorPeriodo` filtra `bipagens` e `ajustes` de forma independente pela data do evento. Se uma bipagem de `+10` ocorre no Dia 1 e seu estorno `-10` no Dia 2: filtrar apenas o Dia 1 mantém `+10` (como se não tivesse sido estornada); filtrar apenas o Dia 2 gera `max(0, -10) = 0`.
- **Mitigação:** Associar `ESTORNO_BIPAGEM` ao período da bipagem original (ou exibir aviso explícito de filtro temporal parcial quando houver estornos fora da janela).

#### [MED-08] Arquitetura monolítica com arquivos > 2.400 linhas e funções de até 627 linhas
- **Local:** `js/contagem.js` (2.514 linhas), `js/enderecos.js` (2.484 linhas), `css/style.css` (2.107 linhas), `index.html` (1.956 linhas), `js/relatorios.js` (1.647 linhas). Maiores funções: `gerarHtmlRelatorioImpressao` (`js/relatorios.js:579`, ~627 linhas), `analisarInventarioPorEndereco` (`js/enderecos.js:860`, ~463 linhas), `montarDadosRelatorioGerencial` (`js/relatorios.js:88`, ~285 linhas), `compararInventariosFinalizados` (`js/comparativo.js:173`, ~270 linhas).
- **Impacto:** Alta carga cognitiva para manutenção, risco elevado de regressões e dificuldade de reutilizar subcomponentes.
- **Mitigação:** Separar camada de **domínio puro** (`js/domain/*.js`) da camada de **UI/controlador** (`js/ui/*.js`), mantendo compatibilidade com `<script>` estático (ou ESM nativo via HTTP + build opcional para `file://`).

#### [MED-09] Duplicação de motores de exportação PDF/Excel e helpers entre módulos
- **Local:** Impressão/PDF duplicada em `js/analise.js:1012-1062` e `js/relatorios.js:579-1205`; formatação de texto SheetJS repetida em `js/analise.js:936-950`, `js/importar.js:780-800`, `js/enderecos.js:1886-1898` e `js/relatorios.js:1195-1210`; `criarDbV4Memoria` duplicada em 4 arquivos de teste (`motor_contagem_auditoria.test.js`, `painel_analitico_contagem.test.js`, `integracao_motor_modulos.test.js`, `regressao_integridade_etapa5.test.js`).
- **Mitigação:** Extrair `js/excel_helper.js` (ou utilitário em `UI`) e `tests/helpers/db_v4_mock.js` compartilhado.

#### [MED-10] Acessibilidade insuficiente em modais (sem `role="dialog"`, `aria-modal`, `Escape` nem *focus trap*)
- **Local:** `index.html` (8 elementos `.modal-overlay`), `js/contagem.js`, `js/app.js`, `js/operadores.js`, `js/enderecos.js`.
- **Descrição:** Nenhum dos 8 modais possui `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, fechamento por tecla `Escape` ou retenção de foco via `Tab`. Há também **9 tags `<h1>`** simultâneas no documento (uma por `<section>`, mesmo ocultas) e ausência de *skip link*.
- **Mitigação:** Adicionar atributos ARIA nos modais, um gerenciador central de modal em `UI` (fechar com `Escape`, *focus trap* e restauração de foco ao elemento acionador) e `aria-hidden="true"` nas telas inativas.

#### [MED-11] Usabilidade em celular e coletor RF (teclado virtual, alvos de toque, `confirm()`/`alert()` e tabelas largas)
- **Local:** `index.html` (`#input-ean`, `#campo-multiplicador`, `#ajuste-nova-qtd`), `css/style.css`, `js/contagem.js:214-220, 1712, 1864, 2418`, `js/app.js:516`, `js/importar.js:705`.
- **Descrição:**
  1. Zero atributos `inputmode` (`inputmode="numeric"` / `"decimal"`) nos campos de quantidade/custo/EAN; em coletores Android com leitor HID, focar `#input-ean` força a abertura constante do teclado virtual ocupando metade da tela (precisa opção "Modo Coletor HID" com `inputmode="none"`).
  2. O listener global `document.addEventListener('click', ...)` em `js/contagem.js:214-220` devolve o foco para `#input-ean` em qualquer toque fora de inputs/botões, dificultando selecionar/copiar texto ou rolar tabelas no celular.
  3. Uso de `confirm()` e `alert()` nativos (bloqueantes e frequentemente suprimidos/quebrados em WebViews de coletores).
  4. Ausência de `:focus-visible` e `@media (prefers-reduced-motion: reduce)` em `css/style.css`.

#### [MED-12] Inconsistências entre `README.md` e o código atual
- **Local:** `README.md:25, 107-121, 131-140, 180`.
- **Descrição:**
  1. `README.md:131-140` lista apenas **9** arquivos de teste, omitindo os **5** novos (`motor_contagem_auditoria.test.js`, `painel_analitico_contagem.test.js`, `integracao_motor_modulos.test.js`, `regressao_integridade_etapa5.test.js`, `auditoria_etapa6_correcoes.test.js`).
  2. `README.md:180` afirma *"Impressão/PDF limitada a 1.000 itens"*, mas `js/relatorios.js:903` usa `limiteLinhasPrint = 1500` (apenas o relatório legado `js/analise.js:1013` usa `1000`).
  3. `README.md:25` não descreve o painel **Produtos Contados**, os ajustes manuais imutáveis e os estornos individuais na lista de funcionalidades de Contagem, e ainda cita *"edição via modal customizado"* (hoje código morto).
  4. `README.md:107-121` não documenta a fórmula centralizada da quantidade efetiva (`max(0, bruto + estornos + ajustesManuais)`) nem `valorTotalContado` / `totalProdutosAjustados`.

#### [MED-13] Ausência de mecanismo PWA (`manifest.json` + Service Worker) para uso offline real via HTTPS/GitHub Pages
- **Local:** Raiz do projeto e `index.html:1-15`.
- **Descrição:** Embora o sistema funcione offline via `file://`, quando acessado via GitHub Pages (URL divulgada no `README.md:5`) em um celular ou coletor, **não funciona offline se o Wi-Fi cair no galpão** porque não há `manifest.json` nem Service Worker cacheando `index.html`, `css/style.css`, `js/*.js` e `lib/xlsx.full.min.js`.

#### [MED-14] `simularContagemArquivo` grava 100% em memória e não respeita limite de tamanho nem invalida cache analítico explicitamente se falhar
- **Local:** `js/contagem.js:1887-2010`.
- **Descrição:** Lê o `.txt` inteiro com `file.text()`, cria todos os objetos de bipagem em um único array na RAM e depois chama `DB.addMany`. Em um `.txt` com 200k+ linhas, pode pressionar a RAM antes de gravar o primeiro lote.

#### [MED-15] Falta de suporte à seleção de aba na importação de planilhas `.xlsx`
- **Local:** `js/importar.js:190-191`.
- **Descrição:** O importador lê fixamente `wb.SheetNames[0]` sem permitir escolher a aba quando a planilha do ERP possui múltiplas abas (ex.: aba "Resumo" na posição 0 e "Estoque" na posição 1).

#### [MED-16] `comparativo.js` carrega todas as bipagens e ajustes de todos os inventários finalizados ao abrir a tela
- **Local:** `js/comparativo.js:555-568`.
- **Descrição:** Ao abrir a aba **Histórico**, o sistema lê e cruza todos os inventários finalizados (`produtos`, `bipagens`, `ajustesContagem`) em memória mesmo antes de o usuário selecionar quais deseja comparar. Com 5 inventários de 50k SKUs, isso pode consumir > 500 MB de RAM.
- **Mitigação:** Persistir um snapshot resumido (`resumoExecutivo`) no registro do inventário no momento do encerramento (`encerrarInventario`), carregando os itens detalhados apenas dos inventários selecionados para comparação.

---

### 🔵 BAIXO

#### [BAIXO-01] Arquivos locais `inventario_export_1.txt`, `2.txt`, `3.txt` (~2,1 MB) presentes no workspace
- **Local:** Raiz do workspace (`inventario_export_1.txt`, `inventario_export_2.txt`, `inventario_export_3.txt`). Já ignorados no `.gitignore`, mas ocupam espaço local desnecessário.

#### [BAIXO-02] `package.json` sem campo `engines` nem scripts auxiliares (`lint`, `test:e2e`, `serve`)
- **Local:** `package.json:1-9`. `README.md:127` declara `Node.js 20+`, mas `package.json` não declara `"engines": { "node": ">=20.0.0" }`.

#### [BAIXO-03] `AudioContext` mantido aberto indefinidamente após primeira bipagem
- **Local:** `js/contagem.js:10, 60-84`. Baixo impacto, mas convém respeitar política de *autoplay* (`audioCtx.resume()`) e oferecer botão de mudo (mute) para ambientes silenciosos.

#### [BAIXO-04] Falta de validação opcional de dígito verificador EAN-13 / EAN-8 / UPC-A
- **Local:** `js/importar.js`, `js/contagem.js`, `README.md:181`. Um aviso não-bloqueante para EAN-13 com dígito verificador inválido ajudaria a flagrar erros de digitação na planilha ou leitura corrompida.

#### [BAIXO-05] Ausência de confirmação diferenciada para ajustes manuais de grande magnitude ou zeramento
- **Local:** `js/contagem.js:2357-2405`, `index.html:650-678`. Mostrar prévia em tempo real do delta (`200 → 195 (-5)`) e solicitar confirmação extra ao zerar um item ou alterar em mais de 50 unidades reduz erros operacionais.

#### [BAIXO-06] Ausência de tema claro (*high-contrast light mode*) para uso sob sol/iluminação forte de galpão
- **Local:** `css/style.css:1-60`, `README.md:183`. Telas escuras em coletores móveis sob luz intensa de doca têm baixa legibilidade.

#### [BAIXO-07] `UI.esc` não escapa `/` ou backticks, e `index.html` mantém 1956 linhas em um único arquivo estático
- **Local:** `js/ui.js:65-73`, `index.html:1-1956`. Seguro para conteúdo textual e atributos entre aspas duplas, mas exigir padronização de aspas em templates.

#### [BAIXO-08] Sem versionamento semântico / tags Git ou `CHANGELOG.md`
- **Local:** Repositório Git (sem tags de release nem `CHANGELOG.md`).

#### [BAIXO-09] Sem proteção contra exportação de nome de arquivo vazio ou reservado no Windows
- **Local:** `js/analise.js:1006`, `js/relatorios.js:1610`, `js/app.js:495`. Se `ativo.nome` for composto apenas por acentos/símbolos, `replace(/[^a-zA-Z0-9_-]/g, '_')` gera `____`, e nomes reservados (`CON`, `PRN`, `AUX`) não são tratados.

#### [BAIXO-10] `UI.mostrar` não notifica leitores de tela ao trocar de aba
- **Local:** `js/ui.js:14-28`. Focar o cabeçalho da nova tela ou anunciar a troca em região `aria-live="polite"` melhora a navegação assistiva.

---

## Detalhamento por Dimensão Solicitada

### 1. Bugs e Edge Cases
- **Fila de bipagem:** [CRIT-03] (erro em um item abandona o restante da fila + promise rejeitada), [ALTO-02] (trava assimétrica com `ajusteEmAndamento` e sem serialização em `desfazerUltimaBipagem`/`excluirBipagem`), [ALTO-07] (`getLast(..., 60)` quebra após 60 estornos consecutivos), [MED-04] (`salvarItemManual` não invalida `analiticoListaCacheLoaded`).
- **Transações IndexedDB:** [ALTO-01] (`promessa(req)` resolve em `req.onsuccess` em vez de `tx.oncomplete`), [ALTO-04] (`for` de `DB.delete` individual em `vinculosEndereco` + substituição não-atômica), [ALTO-05] (`excluirInventario` em 7 transações), [MED-01] (`DB.abrir()` sem promise singleton).
- **Rollback de backup:** [ALTO-03] (pico duplo de RAM ao salvar `estadoAnterior` mesmo com `replaceAllStores` + risco de travamento da UI em 150k registros numa única transação sem lotes).
- **Arredondamento (centavos/float):** [MED-03] (`Math.round(x * 100) / 100` sujeito a erro binário IEEE-754 e acúmulo de float não arredondado em `valorTotalEstoque`).
- **Erros em Promises:** [CRIT-03], [MED-02] (9 listeners `async` sem `try/catch` e sem handler global `unhandledrejection`).

### 2. Segurança
- **SheetJS `0.18.5`:** [CRIT-01] (CVE-2023-30533 e CVE-2024-22363).
- **CSP e `window.open`/`document.write`:** [CRIT-02] (sem CSP, inline `<script>`/`onclick=` nos relatórios de impressão, `window.open` sem `noopener`).
- **XSS (`innerHTML`) e CSS Injection:** A varredura nos ~90 pontos de `innerHTML` mostrou uso consistente de `UI.esc()` nos dados do usuário nas tabelas da SPA (ponto positivo), porém encontrou injeção em string CSS `@page` (`js/relatorios.js:948-962`, [ALTO-09]).
- **Formula Injection:** `UI.sanitizarCelulaExcel` cobre `= + - @ \t \r`, mas não cobre `\n` nem `|` ([ALTO-10]).
- **Validação de arquivos importados:** Sem limite de `file.size`, sem verificação de *magic bytes* e sem isolamento em Web Worker ([ALTO-08]).

### 3. Performance (50k produtos / 100k bipagens)
- **Pontos fortes confirmados:** Motor em memória `calcularQuantidadesEfetivas` (~12 ms em 50k/100k), `cruzarDados + calcularResumo` (~39 ms), `obterResumoContagemPorEan` com `inv_ean` (O(log N) ao abrir modal), cache incremental `O(1)` na bipagem, paginação nas tabelas de Divergências (100/pág) e Produtos Contados (50/pág).
- **Gargalos reais em produção:** [ALTO-03] (`replaceAllStores` de 150k registros em um loop síncrono + 2x RAM), [ALTO-04] (loop de `DB.delete` individual em `vinculosEndereco`), [ALTO-06] (`<select>` truncado em 1.500 SKUs e tabelas com `.slice` fixo sem paginação), [MED-06] (caches grandes mantidos em RAM entre telas e modo consolidado concatenando todos os inventários), [MED-16] (tela Histórico carregando todos os inventários finalizados ao abrir).

### 4. Arquitetura
- **Organização atual:** 12 arquivos JS somando **15.862 linhas** de código de aplicação (com `contagem.js` = 2.514 e `enderecos.js` = 2.484) + `index.html` (1.956 linhas) + `css/style.css` (2.107 linhas).
- **Problemas estruturais:** [MED-05] (código morto `#modal-editar-bipagem`), [MED-08] (funções de 270–627 linhas misturando domínio, template HTML e manipulação DOM), [MED-09] (duplicação de PDF, helpers SheetJS e mocks de teste), acoplamento via globais implícitos (`App`, `DB`, `UI`, `Analise`, `Contagem`, `Operadores`, `Enderecos`, `Comparativo`, `Relatorios`, `Dashboard`).

### 5. Testes e Proposta de E2E com Playwright
- **O que está coberto hoje (69 testes Node):** Regras puras de importação, normalização, Curva ABC, acuracidade, motor de contagem/ajustes/estornos, integração dos 12 módulos em memória, migração simulada de schema `v0..v3 -> v4`, HTML A4 e geração de workbook SheetJS.
- **O que NÃO está coberto:**
  1. IndexedDB real em disco (persistência após `page.reload()` e novo contexto do navegador, `QuotaExceededError`, `onversionchange` entre 2 abas abertas).
  2. Fluxo real de UI no DOM completo (`index.html` + `css/style.css` + todos os scripts carregados juntos).
  3. Upload real de `dados_teste/estoque_teste_500.xlsx`, `estoque_com_erros.xlsx` e `bipagens_teste.txt` via `setInputFiles`.
  4. Download real e reimportação de backup `.json` (exportar → apagar tudo → restaurar → recarregar aba → conferir saldos e histórico).
  5. Fluxo completo de bipagem rápida via teclado (`Enter` em rajada + anti-duplicidade `< 1s`), ajuste manual e estorno individual pelo modal em navegador real.
  6. Responsividade visual e interação em viewport mobile (`375×812`).
- **Proposta de suíte E2E com Playwright (`tests/e2e/`):**
  - `e2e/01-ciclo-completo-persistencia.spec.js`: criar inventário → importar `estoque_teste_500.xlsx` → simular `bipagens_teste.txt` → conferir 75,0% em Divergências → **`page.reload()`** → confirmar persistência intacta no IndexedDB real.
  - `e2e/02-painel-produtos-contados-auditoria.spec.js`: cadastrar operador → bipar 3x mesmo EAN → abrir **Produtos Contados** → pesquisar/filtrar → abrir modal → ajustar quantidade com motivo → estornar 1 bipagem → tentar estorno duplicado → verificar consistência no Dashboard, Divergências, Operadores e Relatórios.
  - `e2e/03-multi-endereco-wms.spec.js`: criar 2 endereços → vincular SKU aos dois → bipar nos 2 endereços → ajustar apenas no endereço 1 → confirmar endereço 2 inalterado e consolidado exato.
  - `e2e/04-backup-restauracao-real.spec.js`: exportar `.json` via `page.waitForEvent('download')` → excluir inventário → restaurar o `.json` baixado → recarregar página → validar ausência de duplicação em `bipagens` e `ajustesContagem`.
  - `e2e/05-mobile-acessibilidade.spec.js`: testar em `375×812` (menu drawer, sem overflow horizontal de página, foco de teclado e modais).

### 6. Acessibilidade e Usabilidade em Celular / Coletor
- Achados detalhados em [MED-10], [MED-11], [BAIXO-03], [BAIXO-05], [BAIXO-06], [BAIXO-10].
- Prioridade prática para operação em campo (coletor Android/smartphone): modo **Coletor HID (`inputmode="none"`)**, substituição de `confirm()`/`alert()` por modal acessível (com `role="dialog"` + `Escape`), `inputmode="numeric"` nos campos numéricos e botões com área mínima de toque `44×44 px`.

### 7. DevOps
- Ausentes: `.github/workflows/ci.yml` (rodar `npm test`, ESLint e Playwright), `eslint.config.mjs`, `.prettierrc`, `.editorconfig`, `.gitattributes` (normalização LF), `CHANGELOG.md`, `CONTRIBUTING.md`, tags/releases semânticas e `"engines"` em `package.json` ([ALTO-12], [BAIXO-02], [BAIXO-08]).

### 8. Consistência entre `README.md` e Código
- Achados detalhados em [MED-12]: lista de testes desatualizada (9 de 14), limite PDF divergente (`1.000` vs `1.500`), documentação ausente da quantidade efetiva e do painel Produtos Contados nas seções de Funcionalidades/Regras, e menção residual ao modal antigo de edição.

### 9. Funcionalidades Ausentes para Inventário Real em Produção
1. **Contagem Cega (*Blind Count*):** opção de ocultar `qtdEstoque` esperado durante a contagem para impedir que o operador "ajuste no olho" ao ver o saldo teórico.
2. **Rodadas Formais de Contagem (1ª / 2ª / 3ª Recontagem):** gerar automaticamente uma fila de recontagem apenas dos itens divergentes da 1ª rodada, exigindo operador diferente na 2ª/3ª rodada (segregação de função / *maker-checker*).
3. **Consolidação Multi-Coletor (Offline-first):** hoje não há backend (limitação documentada), mas em inventários reais de galpão múltiplos coletores contam setores distintos simultaneamente; uma função **"Exportar Lote de Contagem do Coletor (.json)" + "Mesclar Lotes de Coletores"** (com UUID por evento para idempotência) resolveria multi-operador real mantendo a arquitetura 100% client-side!
4. **PWA Instalável (`manifest.json` + Service Worker):** indispensável para operação offline real via GitHub Pages / HTTPS em coletores e celulares ([MED-13]).
5. **Leitura de Código de Barras por Câmera:** integração com `BarcodeDetector` nativo (fallback `html5-qrcode` / `ZXing` local) para smartphones sem leitor óptico externo.
6. **Lote, Data de Validade e Número de Série:** essencial para alimentos, farmácia, cosméticos e eletrônicos (incluindo alertas de vencimento/FEFO).
7. **Unidades de Medida e Fator de Conversão (`UN`, `CX`, `FD`, `KG`):** bipar código DUN-14 / caixa master multiplicando automaticamente pelo fator cadastrado (ex.: `1 CX = 12 UN`) e suporte opcional a itens pesáveis/fracionados (`KG`/`L`).
8. **Assinatura / Aprovação Formal de Encerramento e Exportação para ERP:** termo de conferência com responsável/auditor e exportação em layout CSV/TXT configurável para reimportação de acerto de estoque no ERP.

---

## Roadmap Sugerido (Prioridade × Esforço Estimado)

| Fase | Prioridade | Itens Cobertos | Esforço Estimado | Entregável Principal |
| :--- | :---: | :--- | :---: | :--- |
| **Fase A — Segurança e Estabilidade Crítica** | 🔴 P0 | CRIT-01 (atualizar SheetJS), CRIT-02 (CSP + remover `document.write`/inline JS), CRIT-03 (`try/catch` na fila de bipagem), ALTO-01 (`tx.oncomplete` no `db.js`), ALTO-02 (mutex único na contagem), ALTO-08 (limite de tamanho no upload), ALTO-09 (`escCssString`), ALTO-10 (`sanitizarCelulaExcel`) | **3–4 dias** | Zero CVEs conhecidos, CSP ativa e gravação/fila à prova de falhas |
| **Fase B — Qualidade, CI e Testes E2E** | 🟠 P1 | ALTO-11 (suíte Playwright E2E com IndexedDB real + reload), ALTO-12 (GitHub Actions CI + ESLint `no-undef` + `.editorconfig`/`.gitattributes` + `CHANGELOG.md` + `CONTRIBUTING.md`), MED-02 (handlers `async` + `unhandledrejection`), MED-05 (remover código morto), MED-12 (atualizar `README.md`) | **2–3 dias** | CI verde em cada PR, 5 specs E2E em Chromium real e README 100% sincronizado |
| **Fase C — Escala 50k/100k e Integridade Transacional** | 🟠 P1 | ALTO-03 (restaurar backup em lotes seguros sem 2x RAM), ALTO-04 (`DB.deleteMany` + salvaguarda na substituição), ALTO-05 (`excluirInventario` atômico), ALTO-06 (autocomplete no vínculo de endereços + paginação nas tabelas truncadas), ALTO-07 (`DB.getLast` filtrado), MED-01 (`promessaConexao`), MED-03 (centavos inteiros), MED-04, MED-06, MED-16 (snapshots de resumo) | **3–4 dias** | Operação fluida e segura com 50k produtos / 100k bipagens em dispositivos móveis |
| **Fase D — PWA, Coletor e Acessibilidade** | 🟡 P2 | MED-10 (modais ARIA + `Escape` + *focus trap* + 1 `<h1>`), MED-11 (`inputmode` + Modo Coletor HID + substituir `confirm()`/`alert()` + `:focus-visible`), MED-13 (`manifest.json` + Service Worker offline), BAIXO-03/05/06 (mute, confirmação de grande ajuste, tema claro) | **3–4 dias** | App instalável offline (PWA) e ergonômico para coletores Android e teclado |
| **Fase E — Refatoração Modular** | 🟡 P2 | MED-08 (quebrar `contagem.js`, `enderecos.js`, `relatorios.js` em domínio vs. UI), MED-09 (unificar helpers Excel/PDF e mocks de teste), MED-15 (seleção de aba `.xlsx`) | **4–5 dias** | Base modular de fácil manutenção com funções `< 80` linhas |
| **Fase F — Evolução para Inventário Profissional** | 🔵 P3 | Contagem cega, rodadas formais (1ª/2ª/3ª com segregação de operador), exportação/mesclagem multi-coletor via UUID, leitura por câmera (`BarcodeDetector`), lote/validade e fator de conversão (`CX → UN`) | **2–3 semanas** | Sistema pronto para operação multi-equipe em almoxarifados e varejo real |
