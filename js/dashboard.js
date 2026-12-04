/* Módulo do Dashboard Executivo de Inventário (Tela Inicial). Expõe o objeto global Dashboard. */
const Dashboard = (() => {
  const { $, esc, fmtNum, fmtMoeda, formatarData } =
    typeof UI !== 'undefined' ? UI : require('./ui.js');

  const estadoFiltros = {
    modoConsolidado: false,
    dataDe: '',
    dataAte: '',
    categoria: 'TODAS',
    status: 'TODOS'
  };

  let eventosLigados = false;

  function inicializar() {
    if (eventosLigados || typeof document === 'undefined') return;
    ligarEventos();
    eventosLigados = true;
  }

  function temFiltrosAtivos() {
    return Boolean(
      estadoFiltros.modoConsolidado ||
      estadoFiltros.dataDe ||
      estadoFiltros.dataAte ||
      estadoFiltros.categoria !== 'TODAS' ||
      estadoFiltros.status !== 'TODOS'
    );
  }

  function limparFiltros() {
    estadoFiltros.modoConsolidado = false;
    estadoFiltros.dataDe = '';
    estadoFiltros.dataAte = '';
    estadoFiltros.categoria = 'TODAS';
    estadoFiltros.status = 'TODOS';

    const elDe = $('#dash-filtro-de');
    const elAte = $('#dash-filtro-ate');
    const elCat = $('#dash-filtro-categoria');
    const elStatus = $('#dash-filtro-status');
    if (elDe) elDe.value = '';
    if (elAte) elAte.value = '';
    if (elCat) elCat.value = 'TODAS';
    if (elStatus) elStatus.value = 'TODOS';
  }

  function ligarEventos() {
    const selInv = $('#dash-filtro-inv');
    const inputDe = $('#dash-filtro-de');
    const inputAte = $('#dash-filtro-ate');
    const selCat = $('#dash-filtro-categoria');
    const selStatus = $('#dash-filtro-status');
    const btnLimpar = $('#btn-dash-limpar');
    const btnIrGestao = $('#btn-ir-gestao-inv');
    const boxVazio = $('#dash-estado-vazio');

    if (selInv) {
      selInv.addEventListener('change', async () => {
        const val = selInv.value;
        if (val === 'CONSOLIDADO') {
          estadoFiltros.modoConsolidado = true;
          estadoFiltros.categoria = 'TODAS';
          await atualizar();
        } else if (val) {
          estadoFiltros.modoConsolidado = false;
          estadoFiltros.categoria = 'TODAS';
          await App.abrirInventario(Number(val));
          await App.renderInicio();
        }
      });
    }

    if (inputDe) {
      inputDe.addEventListener('change', () => {
        estadoFiltros.dataDe = inputDe.value || '';
        atualizar();
      });
    }

    if (inputAte) {
      inputAte.addEventListener('change', () => {
        estadoFiltros.dataAte = inputAte.value || '';
        atualizar();
      });
    }

    if (selCat) {
      selCat.addEventListener('change', () => {
        estadoFiltros.categoria = selCat.value || 'TODAS';
        atualizar();
      });
    }

    if (selStatus) {
      selStatus.addEventListener('change', () => {
        estadoFiltros.status = selStatus.value || 'TODOS';
        atualizar();
      });
    }

    if (btnLimpar) {
      btnLimpar.addEventListener('click', () => {
        limparFiltros();
        atualizar();
      });
    }

    if (btnIrGestao) {
      btnIrGestao.addEventListener('click', () => {
        const sec = $('#secao-gestao-ciclos');
        if (sec) sec.scrollIntoView({ behavior: 'smooth' });
        const inputNome = $('#inv-nome');
        if (inputNome) setTimeout(() => inputNome.focus(), 220);
      });
    }

    if (boxVazio) {
      boxVazio.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-dash-acao]');
        if (!btn) return;
        const acao = btn.dataset.dashAcao;
        if (acao === 'carregar-demo') {
          App.carregarDemonstracao();
        } else if (acao === 'novo-inv') {
          const sec = $('#secao-gestao-ciclos');
          if (sec) sec.scrollIntoView({ behavior: 'smooth' });
          const inputNome = $('#inv-nome');
          if (inputNome) setTimeout(() => inputNome.focus(), 200);
        } else if (acao === 'ir-importar') {
          UI.mostrar('importar');
        } else if (acao === 'ir-contagem') {
          UI.mostrar('contagem');
        } else if (acao === 'limpar-filtros') {
          limparFiltros();
          atualizar();
        }
      });
    }
  }

  /* Verifica se a data de um inventário está dentro do intervalo [dataDe, dataAte] */
  function inventarioDentroDoPeriodo(inv, dataDe, dataAte) {
    if (!dataDe && !dataAte) return true;
    const d = Analise.extrairDataIso(inv.data);
    if (!d) return false;
    if (dataDe && d < dataDe) return false;
    if (dataAte && d > dataAte) return false;
    return true;
  }

  function atualizarSelectInventarios(todosInventarios, invSelecionadoId) {
    const sel = $('#dash-filtro-inv');
    if (!sel) return;

    let html = '';
    if (!invSelecionadoId && !estadoFiltros.modoConsolidado) {
      html += '<option value="">-- Selecione um inventário --</option>';
    }
    if (todosInventarios.length > 1) {
      const selCons = estadoFiltros.modoConsolidado ? 'selected' : '';
      html += `<option value="CONSOLIDADO" ${selCons}>📊 Consolidado (${todosInventarios.length} inventários)</option>`;
    }

    for (let i = 0; i < todosInventarios.length; i++) {
      const inv = todosInventarios[i];
      const statusTxt = inv.status === 'aberto' ? 'Aberto' : 'Encerrado';
      const selected = (!estadoFiltros.modoConsolidado && invSelecionadoId === inv.id) ? 'selected' : '';
      html += `<option value="${Number(inv.id)}" ${selected}>${esc(inv.nome)} (${formatarData(inv.data)} · ${statusTxt})</option>`;
    }
    sel.innerHTML = html;
  }

  function atualizarSelectCategorias(dadosBase) {
    const sel = $('#dash-filtro-categoria');
    if (!sel) return;

    const setCat = new Set();
    for (let i = 0; i < dadosBase.length; i++) {
      const c = String(dadosBase[i].categoria ?? '').trim();
      if (c && c !== '-') setCat.add(c);
    }
    const categorias = [...setCat].sort((a, b) => a.localeCompare(b));

    if (estadoFiltros.categoria !== 'TODAS' && !setCat.has(estadoFiltros.categoria)) {
      estadoFiltros.categoria = 'TODAS';
    }

    let html = '<option value="TODAS">Todas as categorias</option>';
    for (let i = 0; i < categorias.length; i++) {
      const c = categorias[i];
      const selected = estadoFiltros.categoria === c ? 'selected' : '';
      html += `<option value="${esc(c)}" ${selected}>${esc(c)}</option>`;
    }
    sel.innerHTML = html;
  }

  function exibirEstadoVazio({ icone, titulo, descricao, acoesHtml }) {
    const elConteudo = $('#dash-conteudo');
    const elVazio = $('#dash-estado-vazio');
    if (elConteudo) elConteudo.style.display = 'none';
    if (!elVazio) return;

    elVazio.innerHTML = `
      <div class="dash-empty-ico">${icone}</div>
      <div class="dash-empty-title">${esc(titulo)}</div>
      <p class="dash-empty-desc">${esc(descricao)}</p>
      <div class="dash-empty-actions">${acoesHtml || ''}</div>
    `;
    elVazio.style.display = 'block';
  }

  /* Carrega dados reais do IndexedDB aplicando filtros e renderiza KPIs + Gráficos */
  async function atualizar() {
    if (typeof document === 'undefined' || !$('#dash-conteudo')) return;

    const cardFiltros = $('#dash-filtros-card');
    const btnLimpar = $('#btn-dash-limpar');
    const subtitulo = $('#dash-subtitulo');
    const infoContexto = $('#dash-contexto-info');

    const todosInventarios = (await DB.getAll('inventarios')).sort((a, b) => b.id - a.id);

    // 1. Nenhum inventário cadastrado no sistema
    if (todosInventarios.length === 0) {
      estadoFiltros.modoConsolidado = false;
      if (cardFiltros) cardFiltros.style.display = 'none';
      if (subtitulo) {
        subtitulo.textContent = 'Nenhum ciclo registrado — inicie um novo inventário ou carregue a demonstração';
      }
      exibirEstadoVazio({
        icone: '📦',
        titulo: 'Nenhum inventário registrado',
        descricao: 'Crie um novo inventário abaixo para importar sua planilha de estoque ou carregue a demonstração de 500 SKUs em 1 clique para explorar os indicadores e gráficos.',
        acoesHtml: `
          <button type="button" class="btn btn-primary" data-dash-acao="carregar-demo">⚡ Carregar Demo (500 SKUs)</button>
          <button type="button" class="btn" data-dash-acao="novo-inv">➕ Criar Novo Inventário</button>
        `
      });
      return;
    }

    if (todosInventarios.length === 1 && estadoFiltros.modoConsolidado) {
      estadoFiltros.modoConsolidado = false;
    }

    const ativo = await App.obterAtivo();
    if (cardFiltros) cardFiltros.style.display = 'block';
    if (btnLimpar) btnLimpar.style.display = temFiltrosAtivos() ? 'inline-block' : 'none';

    atualizarSelectInventarios(todosInventarios, ativo ? ativo.id : null);

    // 2. Existem inventários, mas nenhum selecionado e não está em modo consolidado
    if (!ativo && !estadoFiltros.modoConsolidado) {
      if (subtitulo) subtitulo.textContent = 'Selecione um inventário na barra acima ou na lista de ciclos abaixo';
      if (infoContexto) infoContexto.textContent = `${fmtNum(todosInventarios.length)} inventário(s) disponível(is)`;
      exibirEstadoVazio({
        icone: '🗂️',
        titulo: 'Nenhum inventário selecionado',
        descricao: 'Escolha um inventário no seletor acima ou na lista de histórico abaixo para visualizar os indicadores executivos.',
        acoesHtml: todosInventarios.length > 1
          ? '<button type="button" class="btn" data-dash-acao="novo-inv">Ver Lista de Inventários</button>'
          : ''
      });
      return;
    }

    const { dataDe, dataAte } = estadoFiltros;
    if (dataDe && dataAte && dataDe > dataAte) {
      if (infoContexto) infoContexto.textContent = 'Período inválido: a data inicial é posterior à data final.';
      exibirEstadoVazio({
        icone: '📅',
        titulo: 'Intervalo de datas inválido',
        descricao: 'A data inicial selecionada é maior que a data final. Ajuste o período ou limpe os filtros.',
        acoesHtml: '<button type="button" class="btn btn-primary" data-dash-acao="limpar-filtros">✕ Limpar Filtros</button>'
      });
      return;
    }

    let dadosBase = [];
    let totalProdutosBrutos = 0;
    let totalBipagensBrutas = 0;
    let invAlvo = ativo;

    if (estadoFiltros.modoConsolidado) {
      const invsElegiveis = todosInventarios.filter(inv => inventarioDentroDoPeriodo(inv, dataDe, dataAte));
      if (invsElegiveis.length === 0) {
        if (infoContexto) infoContexto.textContent = '0 inventários no período informado';
        exibirEstadoVazio({
          icone: '📅',
          titulo: 'Nenhum inventário no período selecionado',
          descricao: 'Não há ciclos de inventário com data dentro do período filtrado.',
          acoesHtml: '<button type="button" class="btn btn-primary" data-dash-acao="limpar-filtros">✕ Limpar Filtros</button>'
        });
        return;
      }

      const acumulado = [];
      for (let i = 0; i < invsElegiveis.length; i++) {
        const inv = invsElegiveis[i];
        const prods = await DB.getAll('produtos', 'inventarioId', inv.id);
        const bips = await DB.getAll('bipagens', 'inventarioId', inv.id);
        const ajustes = await DB.getAll('ajustesContagem', 'inventarioId', inv.id);
        totalProdutosBrutos += prods.length;
        const bipsPeriodo = Analise.filtrarBipagensPorPeriodo(bips, dataDe, dataAte, inv.data);
        const ajustesPeriodo = Analise.filtrarBipagensPorPeriodo(ajustes, dataDe, dataAte, inv.data);
        totalBipagensBrutas += bipsPeriodo.length;
        const cruzadosInv = Analise.cruzarDados(prods, bipsPeriodo, ajustesPeriodo);
        for (let j = 0; j < cruzadosInv.length; j++) {
          acumulado.push(cruzadosInv[j]);
        }
      }
      dadosBase = Analise.aplicarCurvaAbc(acumulado);
      if (subtitulo) {
        subtitulo.textContent = `Visão Consolidada · ${fmtNum(invsElegiveis.length)} inventário(s) analisado(s)`;
      }
    } else {
      const prods = await DB.getAll('produtos', 'inventarioId', invAlvo.id);
      const bips = await DB.getAll('bipagens', 'inventarioId', invAlvo.id);
      const ajustes = await DB.getAll('ajustesContagem', 'inventarioId', invAlvo.id);
      totalProdutosBrutos = prods.length;

      const invNoPeriodo = inventarioDentroDoPeriodo(invAlvo, dataDe, dataAte);
      const bipsNoPeriodo = Analise.filtrarBipagensPorPeriodo(bips, dataDe, dataAte, invAlvo.data);
      const ajustesNoPeriodo = Analise.filtrarBipagensPorPeriodo(ajustes, dataDe, dataAte, invAlvo.data);

      if ((dataDe || dataAte) && !invNoPeriodo && bipsNoPeriodo.length === 0) {
        if (infoContexto) {
          infoContexto.textContent = `Inventário "${invAlvo.nome}" (${formatarData(invAlvo.data)}) fora do período selecionado`;
        }
        exibirEstadoVazio({
          icone: '📅',
          titulo: 'Sem dados no período selecionado',
          descricao: `O inventário "${invAlvo.nome}" (${formatarData(invAlvo.data)}) não possui cadastro ou leituras registradas no período filtrado.`,
          acoesHtml: '<button type="button" class="btn btn-primary" data-dash-acao="limpar-filtros">✕ Limpar Filtros</button>'
        });
        return;
      }

      totalBipagensBrutas = bipsNoPeriodo.length;
      dadosBase = Analise.cruzarDados(prods, bipsNoPeriodo, ajustesNoPeriodo);

      if (subtitulo) {
        const stLabel = invAlvo.status === 'aberto' ? 'Aberto' : 'Encerrado (Somente Leitura)';
        subtitulo.textContent = `${invAlvo.nome} · Data: ${formatarData(invAlvo.data)} · Status: ${stLabel}`;
      }
    }

    atualizarSelectCategorias(dadosBase);

    // 3. Inventário criado, porém ainda sem produtos nem bipagens
    if (totalProdutosBrutos === 0 && totalBipagensBrutas === 0) {
      if (infoContexto) infoContexto.textContent = 'Inventário sem produtos e sem leituras';
      const podeEditar = !invAlvo || invAlvo.status === 'aberto';
      exibirEstadoVazio({
        icone: '📥',
        titulo: 'Inventário sem dados cadastrados',
        descricao: estadoFiltros.modoConsolidado
          ? 'Os inventários selecionados ainda não possuem produtos importados nem bipagens registradas.'
          : `O inventário "${invAlvo.nome}" está vazio. Importe uma planilha de estoque ou inicie a contagem para visualizar os indicadores.`,
        acoesHtml: podeEditar
          ? `<button type="button" class="btn btn-primary" data-dash-acao="ir-importar">📥 Importar Planilha</button>
             <button type="button" class="btn" data-dash-acao="ir-contagem">🔫 Ir para Contagem</button>`
          : ''
      });
      return;
    }

    // 4. Aplica filtros de Categoria e Status sobre os dados cruzados
    const dadosFiltrados = Analise.filtrarItensDashboard(dadosBase, {
      categoria: estadoFiltros.categoria,
      status: estadoFiltros.status
    });

    if (dadosFiltrados.length === 0) {
      if (infoContexto) {
        infoContexto.textContent = `0 de ${fmtNum(dadosBase.length)} registros correspondem aos filtros atuais`;
      }
      exibirEstadoVazio({
        icone: '🔍',
        titulo: 'Nenhum item encontrado para os filtros',
        descricao: 'Não há produtos que atendam simultaneamente aos filtros de categoria e status selecionados.',
        acoesHtml: '<button type="button" class="btn btn-primary" data-dash-acao="limpar-filtros">✕ Limpar Filtros</button>'
      });
      return;
    }

    // 5. Calcula todas as métricas e gráficos reutilizando Analise.calcularAgregacoesDashboard
    const ag = Analise.calcularAgregacoesDashboard(dadosFiltrados);

    $('#dash-estado-vazio').style.display = 'none';
    $('#dash-conteudo').style.display = 'block';

    if (infoContexto) {
      const sufixoFiltro = temFiltrosAtivos() ? ' (recorte filtrado)' : ' (visão integral sincronizada com Relatórios)';
      infoContexto.textContent = `Analisando ${fmtNum(dadosFiltrados.length)} registro(s) e ${fmtNum(totalBipagensBrutas)} leitura(s)${sufixoFiltro}`;
    }

    renderizarKpis(ag.resumo);
    renderGraficoDistribuicao(ag.distribuicaoItens);
    renderGraficoFaltasSobras(ag.impactoFinanceiro);
    renderGraficoCurvaAbc(ag.curvaAbc);
    renderGraficoTop10(ag.topImpacto);
    renderGraficoCategorias(ag.porCategoria);
  }

  function definirClasseSaude(el, classe) {
    if (!el) return;
    el.classList.remove('saude-ok', 'saude-alerta', 'saude-critico');
    if (classe) el.classList.add(classe);
  }

  function renderizarKpis(r) {
    const numFisica = parseFloat(r.acuraciaPct) || 0;
    const numFin = parseFloat(r.acuracidadeFinanceiraPct) || 0;
    const numProg = parseFloat(r.progressoPct) || 0;

    // 1. Acuracidade Física
    $('#kpi-val-fisica').textContent = `${r.acuraciaPct.replace('.', ',')}%`;
    $('#kpi-bar-fisica').style.width = `${Math.min(100, Math.max(0, numFisica))}%`;
    $('#kpi-sub-fisica').textContent = `${fmtNum(r.corretos)} de ${fmtNum(r.totalCadastrados)} SKUs exatos`;
    definirClasseSaude(
      $('#kpi-card-fisica'),
      r.totalCadastrados === 0 ? '' : (numFisica >= 95 ? 'saude-ok' : (numFisica >= 80 ? 'saude-alerta' : 'saude-critico'))
    );

    // 2. Acuracidade Financeira
    $('#kpi-val-financeira').textContent = `${r.acuracidadeFinanceiraPct.replace('.', ',')}%`;
    $('#kpi-bar-financeira').style.width = `${Math.min(100, Math.max(0, numFin))}%`;
    $('#kpi-sub-financeira').textContent = `Sobre ${fmtMoeda(r.valorTotalEstoque)} em estoque`;
    definirClasseSaude(
      $('#kpi-card-financeira'),
      r.totalCadastrados === 0 ? '' : (numFin >= 98 ? 'saude-ok' : (numFin >= 90 ? 'saude-alerta' : 'saude-critico'))
    );

    // 3. Valor Total do Estoque Inventariado
    $('#kpi-val-estoque').textContent = fmtMoeda(r.valorTotalEstoque);
    $('#kpi-sub-estoque').textContent = `${fmtNum(r.totalUnidadesEstoque)} un em ${fmtNum(r.totalCadastrados)} SKUs cadastrados`;

    // 4. Valor Absoluto das Divergências
    $('#kpi-val-divergencia').textContent = fmtMoeda(r.totalDivergenciaAbsVal);
    const sinalSaldo = r.saldoVal > 0 ? '+' : '';
    $('#kpi-sub-divergencia').textContent = `Saldo líquido: ${sinalSaldo}${fmtMoeda(r.saldoVal)}`;
    definirClasseSaude(
      $('#kpi-card-divergencia-val'),
      r.totalDivergenciaAbsVal === 0 ? 'saude-ok' : (r.saldoVal < 0 ? 'saude-critico' : 'saude-alerta')
    );

    // 5. Quantidade de SKUs Inventariados
    $('#kpi-val-skus').textContent = `${fmtNum(r.skusInventariados)} / ${fmtNum(r.totalCadastrados)}`;
    const txtAvulsos = r.qtdNaoCadastrado > 0 ? ` · +${fmtNum(r.qtdNaoCadastrado)} avulso(s)` : '';
    $('#kpi-sub-skus').textContent = `${fmtNum(r.totalUnidadesContadas)} un contadas${txtAvulsos}`;

    // 6. Quantidade de Itens com Divergência
    $('#kpi-val-itens-div').textContent = fmtNum(r.totalDivergentes);
    $('#kpi-sub-itens-div').textContent = `${fmtNum(r.qtdFaltasTotal)} faltas · ${fmtNum(r.qtdSobrasTotal)} excedentes`;

    // 7. Percentual de Progresso do Inventário
    $('#kpi-val-progresso').textContent = `${r.progressoPct.replace('.', ',')}%`;
    $('#kpi-bar-progresso').style.width = `${Math.min(100, Math.max(0, numProg))}%`;
    $('#kpi-sub-progresso').textContent = `${fmtNum(r.skusInventariados)} de ${fmtNum(r.totalCadastrados)} SKUs lidos`;
    definirClasseSaude(
      $('#kpi-card-progresso'),
      r.totalCadastrados === 0 ? '' : (numProg >= 100 ? 'saude-ok' : (numProg >= 50 ? 'saude-alerta' : 'saude-critico'))
    );
  }

  /* Gráfico 1 — Donut SVG: Corretos, Faltantes e Excedentes */
  function renderGraficoDistribuicao(dist) {
    const el = $('#chart-distribuicao');
    if (!el) return;

    if (dist.total === 0) {
      el.innerHTML = '<div class="dash-chart-empty">Sem itens para exibir distribuição.</div>';
      return;
    }

    const r = 64;
    const circ = 2 * Math.PI * r;
    const fatias = [
      { label: 'Corretos (OK)', qtd: dist.corretos, cor: '#22c55e', det: 'Contagem igual ao estoque' },
      { label: 'Faltantes', qtd: dist.faltantes, cor: '#ef4444', det: `${fmtNum(dist.faltasParciais)} parciais · ${fmtNum(dist.naoContados)} não contados` },
      { label: 'Excedentes', qtd: dist.excedentes, cor: '#f59e0b', det: `${fmtNum(dist.sobrasCadastradas)} cadastrados · ${fmtNum(dist.avulsos)} avulsos` }
    ];

    let offsetAcum = 0;
    const arcosSvg = fatias.map(f => {
      if (f.qtd <= 0) return '';
      const comp = (f.qtd / dist.total) * circ;
      const svg = `<circle cx="90" cy="90" r="${r}" fill="transparent" stroke="${f.cor}" stroke-width="22"
        stroke-dasharray="${comp.toFixed(2)} ${(circ - comp).toFixed(2)}"
        stroke-dashoffset="${(-offsetAcum).toFixed(2)}" transform="rotate(-90 90 90)">
        <title>${esc(f.label)}: ${fmtNum(f.qtd)} (${((f.qtd / dist.total) * 100).toFixed(1).replace('.', ',')}%)</title>
      </circle>`;
      offsetAcum += comp;
      return svg;
    }).join('');

    const legendaHtml = fatias.map(f => {
      const pct = ((f.qtd / dist.total) * 100).toFixed(1).replace('.', ',');
      return `
        <div class="dash-legenda-item">
          <div class="dash-legenda-esq">
            <span class="dash-dot" style="background:${f.cor}"></span>
            <div>
              <div class="dash-legenda-titulo">${esc(f.label)}</div>
              <div class="dash-legenda-detalhe">${esc(f.det)}</div>
            </div>
          </div>
          <div class="dash-legenda-valor">
            ${fmtNum(f.qtd)}
            <span class="dash-legenda-pct">${pct}%</span>
          </div>
        </div>
      `;
    }).join('');

    el.innerHTML = `
      <div class="dash-donut-wrap">
        <svg class="dash-donut-svg" viewBox="0 0 180 180" role="img" aria-label="Distribuição de itens">
          <circle cx="90" cy="90" r="${r}" fill="transparent" stroke="#1e1e1e" stroke-width="22"></circle>
          ${arcosSvg}
          <text x="90" y="86" text-anchor="middle" fill="#ffffff" font-size="22" font-weight="800">${esc(fmtNum(dist.total))}</text>
          <text x="90" y="105" text-anchor="middle" fill="#999999" font-size="10" letter-spacing="1.5">ITENS</text>
        </svg>
        <div class="dash-legenda-lista">${legendaHtml}</div>
      </div>
    `;
  }

  /* Gráfico 2 — Comparativo Financeiro: Faltas vs. Sobras */
  function renderGraficoFaltasSobras(imp) {
    const el = $('#chart-faltas-sobras');
    if (!el) return;

    const maxVal = Math.max(imp.faltaAbsVal, imp.sobraAbsVal);
    if (maxVal === 0 && imp.faltaItens === 0 && imp.sobraItens === 0) {
      el.innerHTML = '<div class="dash-chart-empty">Nenhuma falta ou sobra registrada no escopo atual.</div>';
      return;
    }

    const pctFalta = maxVal > 0 ? Math.max(2, (imp.faltaAbsVal / maxVal) * 100) : 0;
    const pctSobra = maxVal > 0 ? Math.max(2, (imp.sobraAbsVal / maxVal) * 100) : 0;
    const corSaldo = imp.saldoVal < 0 ? 'var(--err)' : (imp.saldoVal > 0 ? 'var(--warn)' : 'var(--ok)');
    const sinalSaldo = imp.saldoVal > 0 ? '+' : '';
    const sinalUn = imp.saldoUn > 0 ? '+' : '';

    el.innerHTML = `
      <div class="dash-fin-box">
        <div class="dash-fin-row">
          <div class="dash-fin-top">
            <span><strong style="color:#f87171">FALTAS</strong> <span class="muted">(${fmtNum(imp.faltaItens)} SKUs · ${fmtNum(imp.faltaUn)} un)</span></span>
            <strong style="color:#f87171">${fmtMoeda(imp.faltaVal)}</strong>
          </div>
          <div class="dash-fin-track">
            <div class="dash-fin-fill-falta" style="width:${imp.faltaAbsVal > 0 ? pctFalta.toFixed(1) : 0}%"></div>
          </div>
        </div>

        <div class="dash-fin-row">
          <div class="dash-fin-top">
            <span><strong style="color:#fbbf24">SOBRAS</strong> <span class="muted">(${fmtNum(imp.sobraItens)} SKUs · +${fmtNum(imp.sobraUn)} un)</span></span>
            <strong style="color:#fbbf24">+${fmtMoeda(imp.sobraAbsVal)}</strong>
          </div>
          <div class="dash-fin-track">
            <div class="dash-fin-fill-sobra" style="width:${imp.sobraAbsVal > 0 ? pctSobra.toFixed(1) : 0}%"></div>
          </div>
        </div>

        <div class="dash-fin-saldo">
          <div>
            <strong style="text-transform:uppercase; font-size:11px; letter-spacing:1.2px; color:#cfcfcf;">Saldo Patrimonial Líquido</strong>
            <div class="muted" style="font-size:11px;">Diferença líquida (${sinalUn}${fmtNum(imp.saldoUn)} unidades)</div>
          </div>
          <strong style="font-size:18px; color:${corSaldo};">${sinalSaldo}${fmtMoeda(imp.saldoVal)}</strong>
        </div>
      </div>
    `;
  }

  /* Gráfico 3 — Curva ABC das Divergências (Pareto SVG: Colunas + Linha Acumulada) */
  function renderGraficoCurvaAbc(abc) {
    const el = $('#chart-curva-abc');
    if (!el) return;

    if (abc.totalImpacto <= 0) {
      const extra = abc.semImpactoQtd > 0
        ? ` (${fmtNum(abc.semImpactoQtd)} item(ns) divergente(s) com custo R$ 0,00 sem classe ABC).`
        : '.';
      el.innerHTML = `<div class="dash-chart-empty">Sem divergências com impacto financeiro (R$) para formar a Curva ABC${esc(extra)}</div>`;
      return;
    }

    const cores = { A: '#ef4444', B: '#f59e0b', C: '#737373' };
    const xs = [95, 210, 325];
    const baseY = 148;
    const altMax = 112;

    const maxClasseVal = Math.max(...abc.classes.map(c => c.valor), 1);
    const barrasSvg = abc.classes.map((c, idx) => {
      const h = Math.max(c.valor > 0 ? 4 : 0, (c.valor / maxClasseVal) * altMax);
      const y = baseY - h;
      const x = xs[idx] - 28;
      return `
        <rect x="${x}" y="${y.toFixed(1)}" width="56" height="${h.toFixed(1)}" fill="${cores[c.classe]}" opacity="0.88">
          <title>Classe ${c.classe}: ${fmtMoeda(c.valor)} (${c.pct.toFixed(1).replace('.', ',')}%)</title>
        </rect>
        <text x="${xs[idx]}" y="${Math.max(14, y - 6).toFixed(1)}" text-anchor="middle" fill="#e6e6e6" font-size="11" font-weight="700">${c.pct.toFixed(1).replace('.', ',')}%</text>
        <text x="${xs[idx]}" y="168" text-anchor="middle" fill="#ffffff" font-size="12" font-weight="700">Classe ${c.classe}</text>
      `;
    }).join('');

    const pontosCurva = abc.classes.map((c, idx) => {
      const py = baseY - (c.pctAcumulado / 100) * altMax;
      return { x: xs[idx], y: py, pctAcum: c.pctAcumulado };
    });

    const polylinePts = pontosCurva.map(p => `${p.x},${p.y.toFixed(1)}`).join(' ');
    const nosCurvaSvg = pontosCurva.map(p => `
      <circle cx="${p.x}" cy="${p.y.toFixed(1)}" r="4" fill="#ffffff" stroke="#0a0a0a" stroke-width="1.5">
        <title>Acumulado: ${p.pctAcum.toFixed(1).replace('.', ',')}%</title>
      </circle>
    `).join('');

    const y80 = (baseY - 0.8 * altMax).toFixed(1);

    const cardsAbc = abc.classes.map(c => `
      <div class="dash-abc-mini">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
          <span class="badge-abc ${c.classe}">Classe ${c.classe}</span>
          <strong>${fmtNum(c.qtd)} SKUs</strong>
        </div>
        <div style="font-weight:700; color:#fff;">${fmtMoeda(c.valor)}</div>
        <div class="muted" style="font-size:11px;">Acum.: ${c.pctAcumulado.toFixed(1).replace('.', ',')}%</div>
      </div>
    `).join('');

    el.innerHTML = `
      <div class="dash-abc-wrap">
        <svg class="dash-abc-svg" viewBox="0 0 420 180" role="img" aria-label="Curva ABC de divergências">
          <line x1="36" y1="${y80}" x2="390" y2="${y80}" stroke="#2b2b2b" stroke-dasharray="4 4"></line>
          <text x="394" y="${Number(y80) + 3}" fill="#777" font-size="9">80%</text>
          <line x1="36" y1="${baseY}" x2="390" y2="${baseY}" stroke="#333333"></line>
          ${barrasSvg}
          <polyline fill="none" stroke="#ffffff" stroke-width="2" points="${polylinePts}"></polyline>
          ${nosCurvaSvg}
        </svg>
        <div class="dash-abc-resumo">${cardsAbc}</div>
      </div>
    `;
  }

  /* Gráfico 4 — Top 10 Produtos com Maior Impacto Financeiro */
  function renderGraficoTop10(top10) {
    const el = $('#chart-top10');
    if (!el) return;

    if (!top10 || top10.length === 0) {
      el.innerHTML = '<div class="dash-chart-empty">Nenhum produto com impacto financeiro (R$) encontrado para os filtros atuais.</div>';
      return;
    }

    const maxImpacto = top10[0].impactoAbs || 1;
    const linhasHtml = top10.map((item, idx) => {
      const pct = Math.max(3, (item.impactoAbs / maxImpacto) * 100);
      const ehFalta = item.difValor < 0;
      const clsBarra = ehFalta ? 'dash-rank-bar-falta' : 'dash-rank-bar-sobra';
      const corTexto = ehFalta ? '#f87171' : '#fbbf24';
      const sinal = item.difValor > 0 ? '+' : '';
      const sinalUn = item.difQtd > 0 ? '+' : '';
      const abcBadge = item.curvaAbc !== '-'
        ? `<span class="badge-abc ${esc(item.curvaAbc)}" style="margin-right:6px; padding:1px 5px; font-size:10px;">${esc(item.curvaAbc)}</span>`
        : '';

      return `
        <div class="dash-rank-item" title="${esc(item.codigo)} — ${esc(item.descricao)} (${sinalUn}${fmtNum(item.difQtd)} un | ${sinal}${fmtMoeda(item.difValor)})">
          <div class="dash-rank-info">
            <span class="dash-rank-cod">${idx + 1}.</span>${abcBadge}<strong>${esc(item.descricao)}</strong>
          </div>
          <div class="dash-rank-track">
            <div class="${clsBarra}" style="width:${pct.toFixed(1)}%"></div>
          </div>
          <div class="dash-rank-val" style="color:${corTexto}">${sinal}${fmtMoeda(item.difValor)}</div>
        </div>
      `;
    }).join('');

    el.innerHTML = `<div class="dash-rank-lista">${linhasHtml}</div>`;
  }

  /* Gráfico 5 — Distribuição de Divergências por Categoria */
  function renderGraficoCategorias(porCategoria) {
    const el = $('#chart-categorias');
    if (!el) return;

    if (!porCategoria || porCategoria.length === 0) {
      el.innerHTML = '<div class="dash-chart-empty">Nenhuma divergência por categoria disponível para o escopo selecionado.</div>';
      return;
    }

    let listaExibir = porCategoria;
    if (porCategoria.length > 12) {
      const principais = porCategoria.slice(0, 11);
      const resto = porCategoria.slice(11);
      const agregada = resto.reduce((acc, c) => {
        acc.qtdDivergentes += c.qtdDivergentes;
        acc.qtdFaltas += c.qtdFaltas;
        acc.qtdSobras += c.qtdSobras;
        acc.impactoAbs += c.impactoAbs;
        acc.faltaAbsVal += c.faltaAbsVal;
        acc.sobraAbsVal += c.sobraAbsVal;
        return acc;
      }, {
        categoria: `Outras (${resto.length} categorias)`,
        qtdDivergentes: 0,
        qtdFaltas: 0,
        qtdSobras: 0,
        impactoAbs: 0,
        faltaAbsVal: 0,
        sobraAbsVal: 0
      });
      listaExibir = [...principais, agregada];
    }

    const usaValor = listaExibir.some(c => c.impactoAbs > 0);
    const maxRef = usaValor
      ? Math.max(...listaExibir.map(c => c.impactoAbs), 1)
      : Math.max(...listaExibir.map(c => c.qtdDivergentes), 1);

    const linhasHtml = listaExibir.map(c => {
      let largFalta = 0;
      let largSobra = 0;

      if (usaValor) {
        largFalta = (c.faltaAbsVal / maxRef) * 100;
        largSobra = (c.sobraAbsVal / maxRef) * 100;
        // Caso categoria tenha apenas avulsos com custo 0 em meio a categorias com valor
        if (c.impactoAbs === 0 && c.qtdDivergentes > 0) {
          largSobra = 2;
        }
      } else {
        largFalta = (c.qtdFaltas / maxRef) * 100;
        largSobra = (c.qtdSobras / maxRef) * 100;
      }

      return `
        <div class="dash-rank-item" title="${esc(c.categoria)}: ${fmtNum(c.qtdDivergentes)} SKUs divergentes (${fmtNum(c.qtdFaltas)} faltas / ${fmtNum(c.qtdSobras)} sobras) — Impacto |R$|: ${fmtMoeda(c.impactoAbs)}">
          <div class="dash-rank-info">
            <strong>${esc(c.categoria)}</strong>
            <span class="muted" style="font-size:11px; margin-left:6px;">(${fmtNum(c.qtdDivergentes)} SKUs: ${fmtNum(c.qtdFaltas)}F / ${fmtNum(c.qtdSobras)}S)</span>
          </div>
          <div class="dash-rank-track">
            <div class="dash-rank-bar-falta" style="width:${largFalta.toFixed(1)}%"></div>
            <div class="dash-rank-bar-sobra" style="width:${largSobra.toFixed(1)}%"></div>
          </div>
          <div class="dash-rank-val">${fmtMoeda(c.impactoAbs)}</div>
        </div>
      `;
    }).join('');

    el.innerHTML = `<div class="dash-rank-lista">${linhasHtml}</div>`;
  }

  return {
    inicializar,
    atualizar,
    limparFiltros,
    inventarioDentroDoPeriodo
  };
})();

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    Dashboard.inicializar();
  });
}

if (typeof module !== 'undefined') {
  module.exports = Dashboard;
}
