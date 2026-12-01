# Sistema de Inventário de Estoque

Aplicação web client-side para conferência, contagem e auditoria de estoque em tempo real com leitor óptico de código de barras, suporte a grandes volumes e banco de dados local IndexedDB.

---

## 📁 Estrutura do Projeto

```text
Inventario/
├── index.html                  # Interface SPA com 6 telas (Início, Importar, Contagem, Divergências, Relatórios, Configurações)
├── css/
│   └── style.css               # Estilos responsivos, botões grandes para operação em balcão/coletor, badges e temas
├── js/
│   ├── db.js                   # Camada de persistência IndexedDB com tratamento de Quota, cursores reversos O(limite) e transações seguras
│   ├── ui.js                   # Navegação sem recarregar (SPA), sanitização XSS, normalização de strings/EAN e proteção beforeunload
│   ├── app.js                  # Ciclo de vida dos inventários, bloqueio de inventário encerrado, backup JSON e gerador de estresse 50k/100k
│   ├── importar.js             # Leitura XLSX/CSV com células como texto ('s' / '@'), validações contra EANs exponenciais e duplicidades
│   ├── contagem.js             # Fila assíncrona anti-concorrência para leitor óptico, cache O(1) de métricas, Web Audio API e anti-duplicidade (<1s)
│   └── analise.js              # Cruzamento estoque x contagem, Curva ABC (80/15/5), debounce em filtros/busca e exportação Excel/PDF alinhada
├── lib/
│   └── xlsx.full.min.js        # Biblioteca SheetJS para manipulação de planilhas Excel no navegador
├── tests/
│   ├── normalizadores_importacao.test.js # Testes unitários (node:test) de EAN/Código, notação científica, quantidade e custo
│   ├── analise_regras.test.js            # Testes unitários de precedência de status, difPct, Curva ABC (80/95), avulsos e resumo
│   └── integracao_gabarito.test.js       # Teste de integração oficial (estoque_teste_500.xlsx x bipagens_teste.txt vs gabarito.txt)
├── tools/
│   └── gerar_dados_teste.py    # Script Python para geração dos datasets e arquivos de teste
├── dados_teste/                # Datasets de testes e validação automatizada
│   ├── estoque_teste_500.xlsx  # 500 produtos com EANs válidos (incluindo zeros à esquerda)
│   ├── estoque_teste_50000.xlsx# 50.000 produtos para teste de carga e performance
│   ├── estoque_com_erros.xlsx  # 100 produtos com 70 erros propositais (EAN vazio, duplicado, exponencial, texto, custo negativo)
│   ├── bipagens_teste.txt      # 13.999 bipagens simuladas para teste de divergências
│   ├── gabarito.txt            # Gabarito oficial das divergências das 13.999 bipagens
│   └── gabarito_erros.txt      # Gabarito de erros da planilha estoque_com_erros.xlsx
├── package.json                # Script mínimo de desenvolvimento ("npm test" via runner nativo node:test, zero dependências)
├── requirements.txt            # Dependências Python opcionais (pandas, openpyxl) para tools/gerar_dados_teste.py
├── .gitignore                  # Regras de arquivos ignorados pelo Git (OS, editores, venv, backups/exportações locais)
├── .nojekyll                   # Desativa processamento Jekyll no deploy estático do GitHub Pages
├── LICENSE                     # Licença MIT
├── README.md                   # Documentação principal do projeto, instruções de uso, testes e deploy no GitHub Pages
└── AGENTS.md                   # Documentação técnica interna para agentes e desenvolvedores
```

---

## 🛡️ Registro de Auditoria Sênior e Correções Aplicadas

1. **Gestão de Inventário Encerrado (Bloqueio de Edição):**
   - Inventários marcados como `encerrado` não perdem mais a seleção na tela Início, permitindo consulta contínua nas telas de Divergências e Relatórios.
   - Telas de **Importar** e **Contagem** bloqueiam qualquer adição, edição ou exclusão caso o inventário ativo esteja encerrado.
2. **Robustez na Importação:**
   - Detecção de arquivos vazios (0 bytes), planilhas corrompidas ou sem linhas preenchidas com mensagens de erro claras.
   - Linhas em branco no meio do arquivo são filtradas preservando a numeração exata da linha do Excel no relatório de erros (`_numLinhaExcel`).
   - Modo "Mesclar" agora valida contra EANs já existentes no inventário no banco de dados.
3. **Performance e Integridade na Contagem:**
   - Adicionada fila assíncrona de leituras (`filaLeitura`) para leitores ópticos ultra-rápidos ou leituras em rajada, eliminando condições de corrida.
   - Substituído `DB.getAll` repetido a cada bipagem por cache incremental em memória (`cachePorEan`, `cacheTotalPecas`) atualizado em O(1).
   - Tabela de últimas 20 bipagens migrada para cursor reverso no IndexedDB (`DB.getLast`) operando em tempo constante O(20), mesmo com 100.000 bipagens.
   - Corrigido evento `onclick` inline que quebrava por falta de escape; migrado para delegação de eventos via `data-acao` e `addEventListener`.
4. **Alinhamento dos Relatórios com a Análise:**
   - Função `calcularResumo` unificada e compartilhada entre a tela de Divergências e as exportações Excel/Impressão.
   - Proteção contra Formula Injection (CSV/Excel DDE Injection) para caracteres como `=`, `+`, `-`, `@`.
5. **Prevenção de Perda de Dados:**
   - Hook `window.beforeunload` ativado durante transações de importação ou simulação em lote para alertar o usuário caso feche a aba acidentalmente.
   - Tratamento explícito de `QuotaExceededError` no IndexedDB.

### 🔄 Correções Complementares de Auditoria (Etapas 1 a 4)

* **Etapa 1 — Validações Estritas na Importação (`js/importar.js`):**
  - **Parsing e integridade de quantidades:** criação de `parseQuantidade`, rejeitando valores negativos ("Quantidade Inválida") e fracionários/decimais ("Quantidade Fracionária", ex.: 5,5), eliminando o arredondamento silencioso com `Math.round`.
  - **Parsing flexível de custo:** implementação de `parseCusto` com suporte completo a valores formatados no padrão brasileiro com milhar (ex.: `"1.234,56"`, `"R$ 1.234,56"`) e notação com ponto (`"1234.56"`), mantendo erros de custo inválido/negativo.
  - **Notação científica rigorosa:** remoção de testes com `includes('E+')` / `includes('E-')` que geravam falsos positivos em códigos alfanuméricos; validação restrita à regex `/^[0-9]+([.,][0-9]+)?E[+-]?[0-9]+$/i`.
  - **Auto-detecção robusta de colunas:** mapeamento em duas passadas (1ª: match exato de alias; 2ª: match parcial exigindo 4+ caracteres), impedindo colisão ou reuso de colunas já mapeadas.

* **Etapa 2 — Preferências em Banco e Métricas Confiáveis (`js/contagem.js`):**
  - **Persistência em IndexedDB:** eliminação do uso de `localStorage` para preferências do operador e local de contagem, migrando para a store `configuracoes` (`pref_operador`, `pref_local`) com carregamento assíncrono em `aoAbrirTela`.
  - **Desbloqueio de leitura repetida:** reset imediato de `ultimoEan` e `ultimoTimestamp` ao desfazer, editar ou excluir bipagens, permitindo que uma leitura legítima subsequente do mesmo código seja aceita sem bloqueio.
  - **Contador "Produtos lidos" confiável:** contagem filtrada com `Set` contendo apenas os EANs do cadastro original, garantindo que a métrica reflita o progresso real sem que itens avulsos excedam o total do cadastro (ex.: "12 de 10").

* **Etapa 3 — Backup Transacional, Exclusão Segura e Robustez (`js/app.js`, `js/db.js`, `index.html`):**
  - **Backup integral com logs:** exportação e restauração da store `logs`, mantendo total retrocompatibilidade com arquivos de backup antigos sem logs.
  - **Restauração transacional e à prova de falhas:** pré-validação integral da estrutura e chaves do arquivo JSON em memória antes da limpeza das tabelas; criação de snapshot em memória dos dados existentes com rollback automático em caso de erro na gravação; adição da operação atômica `DB.clearMany`.
  - **Tratamento de falhas no teste de estresse:** descarte automático do inventário temporário via `excluirInventario` antes de restaurar o inventário ativo anterior caso ocorra erro em `gerarTesteCarga50k100k`.
  - **Exclusão segura de inventários:** remoção da senha estática `3131`, substituída pela confirmação explícita digitando o nome exato do inventário.
  - **Alerta de concorrência de abas:** tratamento do evento `onversionchange` do IndexedDB avisando o usuário sobre alterações concorrentes em outra aba.

* **Etapa 4 — Curva ABC, Itens Avulsos e Exportação Limpa (`js/analise.js`):**
  - **Nova Curva ABC por acumulado anterior:** cálculo do percentual acumulado sobre `|difValor|` ANTES de somar o item atual (`< 80%` Classe A; `>= 80%` e `< 95%` Classe B; `>= 95%` Classe C), garantindo que o item na fronteira fique na classe superior. Atribuição de classe `'-'` a todos os itens se `totalImpacto === 0`.
  - **Classificação correta de avulsos:** itens não cadastrados com `difValor === 0` recebem classe `'-'` em vez de `'C'` fixa; ajuste em `calcularResumo` para desconsiderar `'-'` de qualquer classe.
  - **Exportação Excel nativa e sem apóstrofes:** formatação de colunas de texto com `t: 's'` e máscara `z: '@'`, garantindo preservação de zeros à esquerda e compatibilidade sem prefixar apóstrofes literais (`'`).
  - **Alinhamento dos relatórios:** dados e totais da aba "Resumo" do Excel batendo 100% com os cards de resumo da tela de Divergências.

### 🔒 Fase 1 — Proteção de Dados (`js/db.js`, `js/app.js`, `js/importar.js`, `index.html`)

* **Persistência do armazenamento local (`js/app.js`, `index.html`):**
  - Chamada assíncrona não bloqueante a `navigator.storage.persist()` na inicialização (`App.iniciar` -> `verificarPersistenciaArmazenamento`) com tratamento de erros.
  - Exibição de aviso discreto (`#aviso-persistencia`) na tela **Início** caso o armazenamento local não seja marcado como persistente pelo navegador.
* **Backup sugerido no encerramento (`js/app.js`):**
  - Ao encerrar um inventário, oferta imediata de download automático do backup JSON atualizado (com opção de recusar sem impedir o encerramento).
* **Versionamento de schema no Backup JSON (`js/app.js`, `js/db.js`):**
  - Inclusão de `"versaoSchema"` (espelhando `DB.VERSAO = 1`) no arquivo JSON exportado.
  - Na restauração (`validarBackupJson`), rejeição explícita de backups gerados em versões futuras (`versaoSchema > DB.VERSAO`) ou com valor inválido, mantendo total retrocompatibilidade com backups antigos sem `versaoSchema`.
* **Estrutura de migrações do IndexedDB (`js/db.js`):**
  - Refatoração de `onupgradeneeded` para `migrarEstrutura(db, oldVersion)` com blocos condicionais por versão (`if (oldVersion < 1)`), mantendo o schema atual em `VERSAO = 1`.
* **Proteção contra substituição acidental com contagem em andamento (`js/importar.js`):**
  - No modo **"Substituir"**, caso o inventário ativo já possua bipagens registradas, exibição de alerta informando a quantidade exata de bipagens e exigência de confirmação explícita antes de apagar os produtos anteriores.

### 🔧 Correções de Qualidade e Integridade (Itens a–h)

* **a) Destaque estrito `>` em Divergências (`js/analise.js`):**
  - Alinhamento do destaque visual para operador estrito `>` (coerente com o rótulo `Destacar |R$| >` e `ou |Un| >`), tratando campo vazio ou `0` como critério desativado (sem destaque).
* **b) Modal customizado na edição de bipagem (`index.html`, `js/contagem.js`):**
  - Substituição de `prompt()` nativo pelo modal `#modal-editar-bipagem`, no mesmo padrão visual dos demais modais, com validação estrita de inteiro no intervalo `1..9999`.
* **c) Limpeza de produto avulso órfão (`js/contagem.js`):**
  - Ao desfazer ou excluir a última bipagem de um item com `cadastradoNaContagem: true`, o registro correspondente em `produtos` é removido automaticamente caso não reste nenhuma bipagem para aquele `(inventarioId, ean)`, evitando registros fantasmas (`NAO_CADASTRADO` com `qtdContada = 0`) na análise.
* **d) Remoção do fallback `|| 1` em bipagens (`js/analise.js`):**
  - Em `cruzarProdutosContagens`, bipagens com quantidade inválida (`<= 0`, não inteira ou não numérica) são ignoradas explicitamente com registro em `console.warn` e aviso via `toast`, nunca convertidas silenciosamente em `1`.
* **e) Validação estrita de Código e Descrição na importação (`js/importar.js`):**
  - Linhas com `Código Interno` ou `Descrição` em branco passam a gerar erros explícitos (`Código Vazio` e `Descrição Vazia`), alinhando a validação linha a linha com a obrigatoriedade marcada na UI.
* **f) Detecção de coluna duplicada no mapeamento (`index.html`, `js/importar.js`):**
  - Aviso inline imediato (`#alerta-map-duplicado`) e bloqueio na validação caso a mesma coluna da planilha seja mapeada para dois ou mais campos.
* **g) Exportação completa da lista de erros (`index.html`, `js/importar.js`):**
  - Adição do botão `#btn-exportar-erros` (`exportarErrosXlsx`) para baixar em `.xlsx` todos os erros detectados (sem o limite visual de 200 linhas da tabela), com colunas de texto sanitizadas e formatadas como `'s'` / `'@'`.
* **h) Sanitização contra Formula Injection no Excel (`js/ui.js`, `js/analise.js`, `js/importar.js`):**
  - Uso efetivo de `UI.sanitizarCelulaExcel()` (ajustada para preservar o placeholder isolado `"-"` e neutralizar `=`, `+`, `-`, `@`, `\t`, `\r`) em `ativo.nome` na aba `Resumo` (junto com `t: 's'; z: '@'`) e em todos os campos textuais vindos do usuário na aba `Itens` e na exportação de erros, mantendo EANs iniciados em zero sem apóstrofe literal.

### 🧪 Suíte de Testes Automatizados (`package.json`, `tests/`, `js/ui.js`, `js/importar.js`, `js/analise.js`)

* **Exportação condicional CommonJS sem afetar o navegador:**
  - Adição de `if (typeof module !== 'undefined') module.exports = {...}` ao final de `js/ui.js`, `js/importar.js` e `js/analise.js` (com extração das funções puras internas `classificarStatus`, `aplicarCurvaAbc` e `cruzarDados`), preservando integralmente o funcionamento via `<script>` / `file://`.
* **Runner nativo `node:test` (`npm test`):**
  - Suíte zero-dependências cobrindo normalizadores, zeros à esquerda, notação científica, `parseQuantidade`, `parseCusto`, precedência de status, `difPct` com estoque `0`, fronteiras `80%`/`95%` da Curva ABC, `totalImpacto = 0`, avulsos e integração completa contra `dados_teste/gabarito.txt` (500 produtos x 13.999 bipagens).

### 📦 Higiene do Repositório, Documentação e GitHub Pages

* **Limpeza de artefatos legados:** remoção de `EXTRACAO_CODIGO_FONTE_Inventario.txt` e do diretório depreciado `balanco/`.
* **Arquivos de portfólio e deploy:** criação de `README.md`, `LICENSE` (MIT), `.gitignore`, `.nojekyll` e `requirements.txt` (`pandas`, `openpyxl` para `tools/gerar_dados_teste.py`).
* **Versionamento:** repositório Git inicializado na branch `main` com commit inicial limpo e instruções de publicação no GitHub Pages no `README.md`.

---

## 🧪 Checklist de Testes Manuais

### 1. Início e Bloqueio de Inventário Encerrado
- [ ] Abrir a tela Início (ex.: via `file://`) e verificar que o boot ocorre sem bloqueio e, se o armazenamento não for persistente, exibe aviso discreto recomendando backups regulares.
- [ ] Criar novo inventário e verificar criação no IndexedDB.
- [ ] Clicar em "Encerrar inventário": verificar a oferta opcional de download do backup JSON (testar aceitar e recusar), confirmar que o status muda para "Encerrado", a tela Início mantém o inventário selecionado e oferece os botões "Ver Divergências" e "Exportar Relatórios".
- [ ] Ir para **Importar** e **Contagem** com o inventário encerrado: verificar se o alerta de bloqueio impede novas leituras ou importações.
- [ ] Excluir inventário: confirmar que o sistema solicita digitar o nome do inventário para confirmação (sem senha fixa `3131`).

### 2. Importação e Validações de Dados
- [ ] Tentar carregar um arquivo vazio de 0 bytes: verificar mensagem de erro amigável sem travar.
- [ ] Importar `dados_teste/estoque_com_erros.xlsx`: verificar detecção dos 70 erros (notação científica `7.89E+12`, custos negativos, EANs vazios/duplicados e quantidades de texto) e 30 linhas válidas, e testar o botão "Exportar lista completa de erros (.xlsx)".
- [ ] Mapear a mesma coluna da planilha para dois campos diferentes: verificar o aviso inline e o bloqueio ao tentar validar.
- [ ] Importar linha com Código Interno ou Descrição em branco: confirmar geração dos erros "Código Vazio" e "Descrição Vazia".
- [ ] Importar valor de custo formatado no padrão brasileiro (ex.: `"1.234,56"` ou `"R$ 1.234,56"`): confirmar que é interpretado como `1234.56` sem erro.
- [ ] Importar quantidade fracionária (ex.: `5,5`) e quantidade negativa (ex.: `-5`): confirmar geração dos erros "Quantidade Fracionária" e "Quantidade Inválida", sem arredondamento silencioso.
- [ ] Importar `dados_teste/estoque_teste_500.xlsx` no modo "Substituir": confirmar gravação de 500 produtos e preservação de zeros à esquerda nos códigos e EANs.
- [ ] Com pelo menos 1 bipagem registrada no inventário, tentar reimportar uma planilha no modo "Substituir": verificar que o sistema exibe aviso com a contagem exata de bipagens e exige confirmação (cancelar mantém o cadastro intacto).

### 3. Contagem e Bipagem
- [ ] Digitar código existente e teclar Enter: ouvir tom agudo sintetizado e verificar card de estoque esperado vs contado.
- [ ] Teclar Enter duas vezes no mesmo EAN em menos de 1 segundo: verificar aviso de leitura repetida ignorada (<1s).
- [ ] Bipar um código, clicar em "Desfazer" e bipar o mesmo código logo em seguida: verificar que a nova bipagem é aceita imediatamente sem ser bloqueada.
- [ ] Digitar EAN inexistente (`0000000000000`): ouvir tom grave e testar botão de cadastro manual.
- [ ] Bipar com multiplicador (ex: x5 ou x12): verificar acréscimo correto na contagem.
- [ ] Preencher operador e local, recarregar a página e reabrir a contagem: verificar que os valores foram preservados do IndexedDB (sem `localStorage`).
- [ ] Editar e excluir itens na lista das últimas 20 bipagens: confirmar abertura do modal customizado na edição (validando inteiros entre 1 e 9.999), atualização imediata dos totais e remoção automática do produto avulso ao excluir/desfazer sua última bipagem.
- [ ] Clicar em "⚡ Simular contagem (.txt)" e carregar `dados_teste/bipagens_teste.txt`: verificar barra de progresso, conferindo que o indicador "Produtos lidos" nunca ultrapassa o total de itens originais cadastrados.

### 4. Divergências e Curva ABC
- [ ] Na tela **Divergências**, conferir se a acuracidade exibe exatamente **75,0%** (375 itens OK de 500).
- [ ] Verificar o total de 150 divergências batendo 100% com o `dados_teste/gabarito.txt`:
  - 50 faltas parciais
  - 25 não contados (zero)
  - 50 sobras
  - 25 itens não cadastrados (avulsos)
- [ ] Conferir a classificação da Curva ABC (classes A, B e C), validando que itens avulsos com `difValor = 0` exibem badge `-` e não entram na classe C.
- [ ] Filtrar por Curva ABC (Classe A, B e C) e ordenar por colunas clicando no cabeçalho.
- [ ] Alterar limites de destaque (ex: `|R$| > 200`): conferir que apenas valores estritamente maiores (`>`) recebem destaque e que campos vazios ou `0` desativam o destaque.

### 5. Relatórios e Exportação
- [ ] Acessar **Relatórios**: verificar que o resumo inicial bate perfeitamente com os cards de Divergências.
- [ ] Exportar **Divergências Gerais (.xlsx)** e abrir no Excel: conferir que EANs iniciados em zero (ex: `0789...`) mantêm o zero e estão como texto nativo, sem apóstrofe `'` visível nas células.
- [ ] Conferir a aba "Resumo" do arquivo Excel gerado, garantindo que os totais batem 100% com os cards de Divergências.
- [ ] Clicar em **Imprimir Divergências (PDF)** e conferir a folha de impressão limpa.

### 6. Configurações, Backup e Teste de Carga (50k / 100k)
- [ ] Na tela **Configurações**, clicar em "Exportar Backup (.json)" e verificar download do arquivo JSON completo contendo `"versaoSchema": 1` e a store `logs`.
- [ ] Restaurar backup inválido, corrompido ou com `"versaoSchema": 99` (versão futura): verificar que o sistema emite alerta claro de validação prévia e mantém os dados atuais intactos, sem perda.
- [ ] Restaurar backup legado (sem o campo `"versaoSchema"`) e backup atual válido: conferir restauração fidedigna dos dados em ambos os casos.
- [ ] Clicar em "🚀 Executar Teste de Carga (50k Prods / 100k Bips)": acompanhar as barras de progresso sem travamento da aba e validar a paginação de 100 itens por página na tela de Divergências.
