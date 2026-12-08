# 📦 Sistema de Inventário de Estoque

Aplicação web *client-side* (SPA estática em HTML, CSS e JavaScript puro) para **conferência física, contagem com leitor óptico de código de barras e auditoria de divergências de estoque**, com persistência local em **IndexedDB** e funcionamento 100% offline — inclusive abrindo `index.html` diretamente via `file://`.

> 🌐 **Demonstração ao vivo (GitHub Pages):** https://presotto1.github.io/sistema-inventario-estoque/  
> *(Clique em **⚡ Carregar Demo (500 SKUs)** na tela inicial para explorar todos os indicadores em 1 clique.)*

---

## 🎯 Propósito

Em operações de varejo, distribuidoras e almoxarifados, inventários apoiados em planilhas manuais frequentemente sofrem com corrupção de códigos EAN (perda de zeros à esquerda e conversão automática para notação científica `7,89E+12`), leituras duplicadas acidentais e lentidão na conciliação pós-contagem.

Este sistema resolve essas dores oferecendo:
- **Zero infraestrutura**: roda direto no navegador, sem servidor, backend ou instalação.
- **Integridade de códigos**: trata EAN e Código Interno estritamente como texto (`string`), preservando zeros à esquerda na importação, contagem e exportação Excel.
- **Desempenho para grandes catálogos**: projetado e testado para volumes de **50.000 produtos e 100.000 bipagens** com gravação em lotes, cache incremental `O(1)`, cursores reversos e paginação.

---

## ✨ Funcionalidades

- **Painel Executivo & Gestão de Ciclos (`Início`)**: dashboard gerencial estilo WMS/ERP com **7 KPIs** (acuracidade física, acuracidade financeira, valor total do estoque, divergência absoluta, SKUs inventariados, itens com divergência e progresso da contagem), **5 gráficos nativos em SVG/HTML5** (distribuição de itens, faltas vs. sobras, Curva ABC Pareto, Top 10 impacto financeiro e divergências por categoria), filtros por inventário (individual ou consolidado), período, categoria e status, além de criação/seleção/encerramento/exclusão de inventários e botão **⚡ Carregar Demo (500 SKUs)** em 1 clique.
- **Importação de Estoque (`Importar`)**: leitura de `.xlsx`, `.xls` e `.csv` via SheetJS local, pré-visualização das primeiras 20 linhas, mapeamento automático e memorizado de colunas, detecção de coluna duplicada, modos **Substituir** (com aviso e confirmação caso já existam bipagens) e **Mesclar**, validação linha a linha, exportação da lista completa de erros em `.xlsx` e download de planilha-modelo.
- **Contagem / Bipagem (`Contagem`)**: seleção obrigatória de operador ativo (quando o controle de operadores está habilitado), navegação sequencial por endereço físico (com troca de endereço via leitor de código de barras e conclusão por endereço sem encerrar o inventário), foco persistente para leitores ópticos HID, fila assíncrona anti-concorrência, proteção contra leitura duplicada `< 1s`, multiplicadores rápidos (`x1` a `x24` ou livre até `9.999`), feedback sonoro sintetizado via Web Audio API, cadastro manual de itens avulsos, edição via modal customizado e simulador em lote (`.txt`).
- **Endereçamento Físico de Estoque (`Endereços`)**: estrutura hierárquica configurável em até 8 níveis (`Depósito`, `Setor`, `Rua`, `Corredor`, `Módulo`, `Prateleira`, `Nível` e `Posição`), associação N:N de produtos a múltiplos endereços sem alterar os dados originais, importação de endereços/vínculos via Excel/CSV, criação de inventários completos ou parciais por localização, identificação de produtos sem endereço, produtos em endereços incorretos, movimentações entre posições, endereços com itens não previstos e ranking de impacto financeiro por endereço.
- **Operadores e Rastreabilidade (`Operadores`)**: cadastro e consulta de operadores (código/matrícula, nome, situação ativo/inativo sem perda de histórico), trilha imutável de auditoria registrando quem contou cada produto, data/hora, recontagens, edições (valor anterior → novo valor) e estornos, além de análise gerencial de itens contados e divergências (SKUs e R$) por operador e período.
- **Análise de Divergências (`Divergências`)**: cruzamento automático estoque × contagem, cards de KPI (**Acuracidade por SKU e Acuracidade Financeira**, faltas, sobras, saldo líquido e Curva ABC), consulta rápida de quem contou cada SKU (`🕵️`), busca com *debounce*, filtros por status e classe ABC, limites configuráveis de destaque visual (`|R$| >` e `|Un| >`), ordenação por coluna e paginação de 100 itens por página.
- **Histórico Comparativo (`Histórico`)**: comparação temporal entre 2 ou mais inventários efetivamente finalizados (preservando custos e cadastros históricos de cada época), alerta automático de compatibilidade de catálogo, gráficos de evolução da acuracidade e das divergências financeiras, classificação de SKUs que melhoraram/pioraram/entraram/saíram e análise completa de produtos com divergências recorrentes.
- **Relatórios e Exportação (`Relatórios`)**: central de **Apresentação Gerencial e Relatório Executivo** com seleção de seções, filtros (responsável, período, categoria, status e Curva ABC), interpretação gerencial objetiva baseada em dados reais, gráficos SVG vetoriais e 4 formatos de saída (**PDF Executivo Resumido A4**, **PDF Analítico Completo A4** com cabeçalho/rodapé e numeração de páginas, **Excel Executivo Resumido** e **Excel Analítico Completo** multi-abas), preservando integralmente os 5 relatórios Excel rápidos e 2 PDFs originais.
- **Backup e Teste de Carga (`Configurações`)**: exportação e restauração transacional de backup completo (`.json`) com controle de `versaoSchema` e rollback automático em caso de falha, além de gerador embutido de teste de estresse (50k produtos / 100k bipagens).

---

## 🖼️ Screenshots

### 1. Dashboard Executivo e Gestão de Ciclos
![Dashboard Executivo e Gestão de Ciclos](img/01_dashboard_executivo.png)

### 2. Importação e Validação de Planilhas
![Importação e Validação de Planilhas](img/02_importacao.png)

### 3. Contagem Física por Código de Barras
![Contagem Física por Código de Barras](img/03_contagem.png)

### 4. Painel Analítico — Produtos Contados
![Painel Analítico de Produtos Contados](img/04_produtos_contados.png)

### 5. Correção Manual de Quantidade e Histórico de Auditoria
![Modal de Ajuste Manual e Histórico de Auditoria](img/05_modal_ajuste_historico.png)

### 6. Endereçamento Físico (WMS)
![Endereçamento Físico WMS](img/06_enderecamento.png)

### 7. Operadores e Rastreabilidade
![Operadores e Rastreabilidade](img/07_operadores.png)

### 8. Análise de Divergências, Acuracidade e Curva ABC
![Análise de Divergências, Acuracidade e Curva ABC](img/08_divergencias.png)

### 9. Histórico Comparativo de Inventários
![Histórico Comparativo de Inventários](img/09_historico_comparativo.png)

### 10. Central de Relatórios Executivos (PDF A4 e Excel)
![Central de Relatórios Executivos](img/10_relatorios.png)

### 11. Configurações, Backup Atômico e Teste de Carga
![Configurações, Backup e Teste de Carga](img/11_configuracoes.png)

---

## 🚀 Como Rodar

Não há etapa de build nem dependências de runtime.

### Opção 1 — Direto no navegador (`file://`)
1. Baixe ou clone este repositório.
2. Abra o arquivo `index.html` com duplo clique em qualquer navegador moderno (Chrome, Edge ou Firefox).

### Opção 2 — Servidor HTTP local (`http.server`)
Recomendado caso queira testar sob uma origem HTTP (`http://localhost:8000`):

```bash
python -m http.server 8000
```

Depois acesse `http://localhost:8000` no navegador.

---

## 📄 Formato da Planilha de Importação

Você pode baixar um exemplo pronto clicando em **Baixar planilha-modelo** na tela **Importar**, ou importar arquivos `.xlsx`, `.xls` ou `.csv` contendo as seguintes colunas (os nomes são detectados automaticamente por *aliases* e podem ser mapeados manualmente):

| Coluna | Obrigatória | Regras e Exemplo |
| :--- | :---: | :--- |
| **Código Interno** | Sim | Texto preservando zeros à esquerda (ex.: `P00001`). Não pode ficar em branco. |
| **EAN** | Sim | Texto preservando zeros à esquerda (ex.: `0789123456789`). Rejeita vazio, duplicado e notação científica (`7.89E+12`). |
| **Descrição** | Sim | Nome do produto (ex.: `Arroz Branco Tipo 1 5kg`). Não pode ficar em branco. |
| **Categoria** | Não | Departamento/seção (padrão: `Geral`). |
| **Localização** | Não | Corredor/gôndola em maiúsculas (padrão: `-`). |
| **Qtd Estoque** | Sim | Inteiro `>= 0`. Rejeita vazios, negativos, textos e quantidades fracionárias (`5,5`). |
| **Custo Unitário** | Não | Decimal `>= 0` (padrão: `0`). Aceita padrão BR (`R$ 1.234,56`) e ponto (`1234.56`). Rejeita negativos e textos. |

---

## 📐 Regras de Negócio Resumidas

- **Diferenças por item**:
  - `difQtd = qtdContada - qtdEstoque`
  - `difValor = round(difQtd * custoUnitario, 2)`
  - `difPct = (difQtd / qtdEstoque) * 100` (quando `qtdEstoque > 0`; se `qtdEstoque === 0`, retorna `100%` se `qtdContada > 0` ou `0%` caso contrário).
- **Precedência de Status**:
  1. `NAO_CADASTRADO`: item avulso cadastrado durante a contagem (`cadastradoNaContagem`) ou EAN bipado inexistente no cadastro.
  2. `NAO_CONTADO`: `qtdContada === 0` e `qtdEstoque > 0`.
  3. `FALTA`: `difQtd < 0` (com `qtdContada > 0`).
  4. `SOBRA`: `difQtd > 0`.
  5. `OK`: `difQtd === 0`.
- **Acuracidade por SKU**: `(Itens OK / Total de Produtos Cadastrados) * 100` (exclui itens `NAO_CADASTRADO` do denominador).
- **Acuracidade Financeira (%)**: `max(0, (1 - (Σ|difValor| dos cadastrados / Σ(qtdEstoque * custoUnitario) dos cadastrados)) * 100)` quando o valor total do estoque é `> 0` (caso contrário, `100%` se não houver divergências ou `0%` se houver).
- **Curva ABC (Impacto Financeiro)**: calculada apenas sobre itens divergentes com `|difValor| > 0`, ordenados por `|difValor|` decrescente, avaliando o percentual acumulado **antes** de somar o item atual (`< 80%` Classe **A**, `>= 80%` e `< 95%` Classe **B**, `>= 95%` Classe **C**). Itens `OK`, itens com `difValor === 0` ou cenários com `totalImpacto === 0` recebem `-`.

---

## 🧪 Como Testar

### Testes automatizados (Node.js 20+, zero dependências)
```bash
npm test
```
A suíte utiliza o runner nativo `node:test` e cobre:
- `tests/normalizadores_importacao.test.js`: normalizadores de EAN/código, zeros à esquerda, notação científica, `parseQuantidade`, `parseCusto` e sanitização Excel.
- `tests/analise_regras.test.js`: precedência de status, `difPct` com estoque `0`, fronteiras `80%`/`95%` da Curva ABC, `totalImpacto = 0`, avulsos e `calcularResumo`.
- `tests/dashboard_executivo.test.js`: KPIs, gráficos, estados vazios e filtros executivos sincronizados com os relatórios.
- `tests/operadores_rastreabilidade.test.js`: cadastro de operadores, rastreabilidade de contagens/recontagens/edições/estornos e análise gerencial.
- `tests/historico_comparativo.test.js`: evolução entre inventários finalizados, compatibilidade de catálogos, preservação de custos históricos e recorrências.
- `tests/enderecamento_fisico.test.js`: estrutura configurável de 8 níveis, múltiplos endereços por SKU, preservação dos dados originais, inventário parcial por localização, conclusão por endereço e movimentações entre posições.
- `tests/relatorios_gerenciais.test.js`: conferência de cálculos executivos, interpretação gerencial sem dados fictícios, seleção de seções, filtros, geração de HTML A4 (PDF/impressão) e Excel multi-abas com SheetJS.
- `tests/auditoria_sistema_completo.test.js`: auditoria integral cobrindo funcionamento offline, integridade de seletores DOM e media queries responsivas, `estoque_com_erros.xlsx`, compatibilidade com inventários legados, pré-validação de backups corrompidos e carga `50k × 100k`.
- `tests/integracao_gabarito.test.js`: integração completa cruzando `dados_teste/estoque_teste_500.xlsx` com `dados_teste/bipagens_teste.txt` (13.999 bipagens) contra todas as 150 divergências e totais de `dados_teste/gabarito.txt`.

### Demonstração rápida (1 clique)
1. Abra o sistema (`index.html` ou GitHub Pages) e clique em **⚡ Carregar Demo (500 SKUs)** na tela **Início**.
2. Acesse **Divergências** e **Relatórios** para explorar KPIs (Acuracidade SKU e Financeira), Curva ABC, filtros, paginação e exportação Excel/PDF imediatamente, sem precisar subir planilhas.

### Testes manuais com a massa incluída (`dados_teste/`)
1. Importe `dados_teste/estoque_com_erros.xlsx` e confirme a detecção de **70 erros** e **30 linhas válidas**.
2. Importe `dados_teste/estoque_teste_500.xlsx` em modo **Substituir**.
3. Na tela **Contagem**, clique em **⚡ Simular contagem (.txt)** e carregue `dados_teste/bipagens_teste.txt`.
4. Na tela **Divergências**, valide **75,0% de acuracidade** (375 OK, 50 faltas parciais, 25 não contados, 50 sobras e 25 não cadastrados).

*(Opcional)* Para regerar os arquivos de `dados_teste/` via Python:
```bash
pip install -r requirements.txt
python tools/gerar_dados_teste.py
```

---

## 🌐 Deploy no GitHub Pages

Como o projeto é 100% estático na raiz (e inclui `.nojekyll`), o deploy no GitHub Pages não exige build:

1. Crie um repositório no GitHub e envie o código da branch `main`:
   ```bash
   git remote add origin https://github.com/<SEU_USUARIO>/<SEU_REPOSITORIO>.git
   git push -u origin main
   ```
2. No GitHub, acesse **Settings → Pages**.
3. Em **Build and deployment → Source**, selecione **Deploy from a branch**.
4. Escolha a branch **`main`** e a pasta **`/ (root)`**, e clique em **Save**.
5. Em alguns instantes, a aplicação estará disponível em `https://<SEU_USUARIO>.github.io/<SEU_REPOSITORIO>/`.

---

## ⚠️ Limitações Conhecidas

- **Armazenamento local por navegador/dispositivo**: os dados ficam no IndexedDB do navegador atual; não há sincronização multi-dispositivo nem consolidação automática entre múltiplos operadores simultâneos (faça backups `.json` regularmente).
- **Sem backend ou autenticação**: projetado para operação local/offline de balcão ou coletor individual.
- **Impressão/PDF limitada a 1.000 itens**: para inventários maiores, utilize a exportação Excel (`.xlsx`), que não tem limite de linhas.
- **Indicadores não implementados**: não possui cálculo de giro/cobertura histórica de vendas ou validação de dígito verificador EAN-13 na importação.
- **Biblioteca SheetJS embutida**: `lib/xlsx.full.min.js` utiliza SheetJS CE `v0.18.5` localmente para funcionamento offline.
- **Tema único escuro**: não há alternância para tema claro.

---

## 📝 Licença

Distribuído sob a licença **MIT**. Consulte o arquivo [LICENSE](LICENSE) para mais detalhes.
