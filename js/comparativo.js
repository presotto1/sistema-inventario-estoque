/* Módulo de Histórico Comparativo de Inventários e Análise de Recorrência. Expõe o objeto global Comparativo. */
const Comparativo = (() => {
  const _UI = typeof UI !== 'undefined' ? UI : require('./ui.js');
  const _Analise = () => (typeof Analise !== 'undefined' ? Analise : require('./analise.js'));
  const _DB = (dbRef) => dbRef || (typeof DB !== 'undefined' ? DB : null);

  const { $, $$, esc, toast, fmtNum, fmtMoeda, formatarData, debounce } = _UI;

  const estado = {
    idsSelecionados: new Set(),
    idsEncerradosConhecidos: new Set(),
    limpouManualmente: false,
    dataDe: '',
    dataAte: '',
    categoria: 'TODAS',
    abaDetalhe: 'recorrentes',
    filtroEvolucaoSku: 'TODOS',
    buscaSku: ''
  };

  let ultimoResultadoComparacao = null;
  let eventosLigados = false;

  /* ------------------------------------------------------------------
     1. Funções Puras de Snapshot, Compatibilidade, Comparação e Recorrência
     ------------------------------------------------------------------ */

  /* Filtra lista de inventários pelo intervalo [dataDe, dataAte] usando inv.data */
  function filtrarInventariosPorPeriodo(inventarios = [], dataDe = '', dataAte = '') {
    if (!dataDe && !dataAte) return [...inventarios];
    const AnaliseMod = _Analise();
    return inventarios.filter(inv => {
      const dt = AnaliseMod.extrairDataIso(inv.data);
      if (!dt) return false;
      if (dataDe && dt < dataDe) return false;
      if (dataAte && dt > dataAte) return false;
      return true;
    });
  }

  /* Monta snapshot imutável de um inventário usando APENAS seus próprios produtos, custos, bipagens e ajustes originais */
  function prepararSnapshotInventario(inv, produtos = [], bipagens = [], { categoria = 'TODAS', ajustes = [] } = {}) {
    const AnaliseMod = _Analise();
    const cruzadosCompletos = AnaliseMod.cruzarDados(produtos, bipagens, ajustes);
    const itensEscopo = categoria && categoria !== 'TODAS'
      ? AnaliseMod.filtrarItensDashboard(cruzadosCompletos, { categoria, status: 'TODOS' })
      : cruzadosCompletos;

    const resumo = AnaliseMod.calcularResumo(itensEscopo);

    // Conjunto de categorias reais existentes neste inventário
    const categoriasPresentes = new Set();
    for (let i = 0; i < cruzadosCompletos.length; i++) {
      const c = String(cruzadosCompletos[i].categoria ?? '').trim();
      if (c && c !== '-') categoriasPresentes.add(c);
    }

    return {
      inventario: {
        id: inv.id,
        nome: String(inv.nome || `Inventário #${inv.id}`),
        data: String(inv.data || ''),
        status: inv.status === 'encerrado' ? 'encerrado' : 'aberto',
        criadoEm: inv.criadoEm || '',
        encerradoEm: inv.encerradoEm || null
      },
      resumo,
      itens: itensEscopo,
      categoriasPresentes: [...categoriasPresentes]
    };
  }

  /* Ordena snapshots cronologicamente (do mais antigo ao mais recente) */
  function ordenarSnapshotsCronologicamente(snapshots = []) {
    return [...snapshots].sort((a, b) => {
      const cmpData = String(a.inventario.data || '').localeCompare(String(b.inventario.data || ''));
      if (cmpData !== 0) return cmpData;
      const cmpEnc = String(a.inventario.encerradoEm || '').localeCompare(String(b.inventario.encerradoEm || ''));
      if (cmpEnc !== 0) return cmpEnc;
      return Number(a.inventario.id || 0) - Number(b.inventario.id || 0);
    });
  }

  /* Avalia compatibilidade entre as bases de produtos cadastrados dos inventários selecionados */
  function avaliarCompatibilidadeBases(snapshotsOrdenados = []) {
    if (snapshotsOrdenados.length < 2) {
      return {
        nivel: 'insuficiente',
        compativel: true,
        similaridadePct: 100,
        skusUniao: 0,
        skusComunsTodos: 0,
        skusComunsExtremos: 0,
        skusNovosUltimo: 0,
        skusRemovidosUltimo: 0,
        mensagem: ''
      };
    }

    const conjuntosCadastrados = snapshotsOrdenados.map(snap => {
      const set = new Set();
      for (let i = 0; i < snap.itens.length; i++) {
        const it = snap.itens[i];
        if (it.status !== 'NAO_CADASTRADO' && it.ean) {
          set.add(it.ean);
        }
      }
      return set;
    });

    const uniao = new Set();
    for (let i = 0; i < conjuntosCadastrados.length; i++) {
      for (const ean of conjuntosCadastrados[i]) uniao.add(ean);
    }

    let comunsTodos = 0;
    for (const ean of uniao) {
      if (conjuntosCadastrados.every(s => s.has(ean))) {
        comunsTodos++;
      }
    }

    const primeiroSet = conjuntosCadastrados[0];
    const ultimoSet = conjuntosCadastrados[conjuntosCadastrados.length - 1];

    let comunsExtremos = 0;
    let novosUltimo = 0;
    let removidosUltimo = 0;

    for (const ean of ultimoSet) {
      if (primeiroSet.has(ean)) comunsExtremos++;
      else novosUltimo++;
    }
    for (const ean of primeiroSet) {
      if (!ultimoSet.has(ean)) removidosUltimo++;
    }

    const similaridadePct = uniao.size > 0
      ? Math.round(((comunsTodos / uniao.size) * 100) * 10) / 10
      : 0;

    let nivel = 'total'; // 'total' | 'parcial' | 'incompativel'
    let mensagem = '';

    if (uniao.size === 0) {
      nivel = 'incompativel';
      mensagem = 'Os inventários selecionados não possuem produtos cadastrados em comum neste filtro.';
    } else if (similaridadePct === 100) {
      nivel = 'total';
      mensagem = `Bases 100% compatíveis: os ${uniao.size} SKUs cadastrados são idênticos em todos os inventários comparados.`;
    } else if (similaridadePct >= 35 && comunsTodos > 0) {
      nivel = 'parcial';
      mensagem = `Variação parcial de catálogo (${similaridadePct.toFixed(1).replace('.', ',')}% de interseção): ${comunsTodos} SKUs comuns em todos os ciclos, ${novosUltimo} novo(s) e ${removidosUltimo} removido(s) entre o 1º e o último inventário.`;
    } else {
      nivel = 'incompativel';
      mensagem = `Bases de produtos incompatíveis ou distintas (${similaridadePct.toFixed(1).replace('.', ',')}% de interseção): apenas ${comunsTodos} de ${uniao.size} SKUs coincidem entre todos os inventários selecionados. Evite tirar conclusões agregadas sem filtrar a mesma categoria/catálogo.`;
    }

    return {
      nivel,
      compativel: nivel !== 'incompativel',
      similaridadePct,
      skusUniao: uniao.size,
      skusComunsTodos: comunsTodos,
      skusComunsExtremos: comunsExtremos,
      skusNovosUltimo: novosUltimo,
      skusRemovidosUltimo: removidosUltimo,
      mensagem
    };
  }

  /* Motor principal: compara apenas inventários efetivamente finalizados ('encerrado') */
  function compararInventariosFinalizados(snapshots = []) {
    const ignoradosAbertos = snapshots.filter(s => s.inventario.status !== 'encerrado').length;
    const finalizados = ordenarSnapshotsCronologicamente(
      snapshots.filter(s => s.inventario.status === 'encerrado')
    );

    if (finalizados.length < 2) {
      return {
        possuiDadosSuficientes: false,
        ignoradosAbertos,
        quantidadeFinalizados: finalizados.length,
        motivoInsuficiente: finalizados.length === 0
          ? 'Nenhum inventário finalizado selecionado. Encerre e selecione pelo menos 2 inventários concluídos para comparar a evolução.'
          : 'Apenas 1 inventário finalizado selecionado. Selecione pelo menos 2 inventários finalizados para visualizar evolução e recorrência.',
        compatibilidade: avaliarCompatibilidadeBases(finalizados),
        evolucaoCiclos: [],
        variacaoPeriodo: null,
        evolucaoProdutos: [],
        resumoEvolucaoProdutos: { melhoraram: 0, pioraram: 0, mantiveramDivergencia: 0, estaveisOk: 0, novos: 0, removidos: 0 },
        recorrencias: []
      };
    }

    const compatibilidade = avaliarCompatibilidadeBases(finalizados);

    // 1. Série temporal de evolução dos indicadores ciclo a ciclo
    const evolucaoCiclos = finalizados.map((snap, idx) => {
      const r = snap.resumo;
      const acuraciaFisica = Number(r.acuraciaPct) || 0;
      const acuraciaFinanceira = Number(r.acuracidadeFinanceiraPct) || 0;
      const ant = idx > 0 ? finalizados[idx - 1].resumo : null;

      const deltaFisicaPp = ant !== null
        ? Math.round((acuraciaFisica - (Number(ant.acuraciaPct) || 0)) * 10) / 10
        : null;
      const deltaFinanceiraPp = ant !== null
        ? Math.round((acuraciaFinanceira - (Number(ant.acuracidadeFinanceiraPct) || 0)) * 10) / 10
        : null;
      const deltaDivergenciaAbsVal = ant !== null
        ? Math.round((r.totalDivergenciaAbsVal - ant.totalDivergenciaAbsVal) * 100) / 100
        : null;

      return {
        id: snap.inventario.id,
        nome: snap.inventario.nome,
        data: snap.inventario.data,
        encerradoEm: snap.inventario.encerradoEm,
        skusCadastrados: r.totalCadastrados,
        acuraciaFisica,
        acuraciaFinanceira,
        valorTotalEstoque: r.valorTotalEstoque,
        totalDivergentes: r.totalDivergentes,
        qtdFaltas: r.qtdFaltasTotal,
        unidadesFaltas: Math.abs(r.totalFaltaUn),
        valorFaltasAbs: Math.abs(r.totalFaltaVal),
        qtdSobras: r.qtdSobrasTotal,
        unidadesSobras: r.totalSobraUn,
        valorSobrasAbs: Math.abs(r.totalSobraVal),
        totalDivergenciaAbsVal: r.totalDivergenciaAbsVal,
        saldoVal: r.saldoVal,
        deltaFisicaPp,
        deltaFinanceiraPp,
        deltaDivergenciaAbsVal
      };
    });

    const primeiroCiclo = evolucaoCiclos[0];
    const ultimoCiclo = evolucaoCiclos[evolucaoCiclos.length - 1];
    const variacaoPeriodo = {
      deNome: primeiroCiclo.nome,
      deData: primeiroCiclo.data,
      paraNome: ultimoCiclo.nome,
      paraData: ultimoCiclo.data,
      deltaFisicaPp: Math.round((ultimoCiclo.acuraciaFisica - primeiroCiclo.acuraciaFisica) * 10) / 10,
      deltaFinanceiraPp: Math.round((ultimoCiclo.acuraciaFinanceira - primeiroCiclo.acuraciaFinanceira) * 10) / 10,
      deltaDivergenciaAbsVal: Math.round((ultimoCiclo.totalDivergenciaAbsVal - primeiroCiclo.totalDivergenciaAbsVal) * 100) / 100,
      deltaQtdFaltas: ultimoCiclo.qtdFaltas - primeiroCiclo.qtdFaltas,
      deltaQtdSobras: ultimoCiclo.qtdSobras - primeiroCiclo.qtdSobras
    };

    // 2. Mapeia histórico individual de cada SKU através dos N inventários finalizados
    const historicoPorEan = new Map();

    for (let idxInv = 0; idxInv < finalizados.length; idxInv++) {
      const snap = finalizados[idxInv];
      const invMeta = snap.inventario;

      for (let j = 0; j < snap.itens.length; j++) {
        const it = snap.itens[j];
        const ean = String(it.ean || '');
        if (!ean) continue;

        let reg = historicoPorEan.get(ean);
        if (!reg) {
          reg = {
            ean,
            codigo: it.codigo || '-',
            descricao: it.descricao || 'Sem descrição',
            categoria: it.categoria || 'Geral',
            aparicoesPorCiclo: new Map(),
            qtdInventariosPresente: 0,
            qtdInventariosComDivergencia: 0,
            qtdOcorrenciasFalta: 0,
            qtdOcorrenciasSobra: 0,
            unidadesFaltaAcumuladas: 0,
            unidadesSobraAcumuladas: 0,
            impactoFinanceiroAcumuladoAbs: 0,
            saldoFinanceiroAcumulado: 0,
            ultimaOcorrenciaDivergencia: null
          };
          historicoPorEan.set(ean, reg);
        }

        // Atualiza metadados descritivos para o registro mais recente onde não seja avulso genérico
        if (it.codigo && it.codigo !== 'INEXISTENTE') reg.codigo = it.codigo;
        if (it.descricao && it.descricao !== '(Item não cadastrado)') reg.descricao = it.descricao;
        if (it.categoria && it.categoria !== 'Não Cadastrado') reg.categoria = it.categoria;

        reg.aparicoesPorCiclo.set(idxInv, it);
        if (it.status !== 'NAO_CADASTRADO') {
          reg.qtdInventariosPresente += 1;
        }

        if (it.status !== 'OK') {
          reg.qtdInventariosComDivergencia += 1;
          if (it.difQtd < 0 || it.status === 'FALTA' || it.status === 'NAO_CONTADO') {
            reg.qtdOcorrenciasFalta += 1;
            reg.unidadesFaltaAcumuladas += Math.abs(it.difQtd);
          } else if (it.difQtd > 0 || it.status === 'SOBRA' || it.status === 'NAO_CADASTRADO') {
            reg.qtdOcorrenciasSobra += 1;
            reg.unidadesSobraAcumuladas += Math.abs(it.difQtd);
          }
          reg.impactoFinanceiroAcumuladoAbs += Math.abs(it.difValor);
          reg.saldoFinanceiroAcumulado += it.difValor;
          reg.ultimaOcorrenciaDivergencia = {
            inventarioId: invMeta.id,
            inventarioNome: invMeta.nome,
            data: invMeta.data,
            status: it.status,
            difQtd: it.difQtd,
            difValor: it.difValor
          };
        }
      }
    }

    // 3. Classifica evolução de cada SKU entre o primeiro inventário (0) e o último inventário (N-1)
    const idxPrimeiro = 0;
    const idxUltimo = finalizados.length - 1;
    const evolucaoProdutos = [];
    const resumoEvolucaoProdutos = {
      melhoraram: 0,
      pioraram: 0,
      mantiveramDivergencia: 0,
      estaveisOk: 0,
      novos: 0,
      removidos: 0
    };

    for (const reg of historicoPorEan.values()) {
      const itemIni = reg.aparicoesPorCiclo.get(idxPrimeiro) || null;
      const itemFim = reg.aparicoesPorCiclo.get(idxUltimo) || null;
      const cadIni = itemIni && itemIni.status !== 'NAO_CADASTRADO';
      const cadFim = itemFim && itemFim.status !== 'NAO_CADASTRADO';

      let classificacaoEvolucao = '';

      if (!cadIni && cadFim) {
        classificacaoEvolucao = 'NOVO_NO_CATALOGO';
        resumoEvolucaoProdutos.novos++;
      } else if (cadIni && !cadFim) {
        classificacaoEvolucao = 'REMOVIDO_DO_CATALOGO';
        resumoEvolucaoProdutos.removidos++;
      } else if (itemIni && itemFim) {
        const absValIni = Math.abs(itemIni.difValor);
        const absValFim = Math.abs(itemFim.difValor);
        const absQtdIni = Math.abs(itemIni.difQtd);
        const absQtdFim = Math.abs(itemFim.difQtd);

        if (itemIni.status === 'OK' && itemFim.status === 'OK') {
          classificacaoEvolucao = 'ESTAVEL_OK';
          resumoEvolucaoProdutos.estaveisOk++;
        } else if (itemIni.status !== 'OK' && itemFim.status === 'OK') {
          classificacaoEvolucao = 'MELHOROU';
          resumoEvolucaoProdutos.melhoraram++;
        } else if (itemIni.status === 'OK' && itemFim.status !== 'OK') {
          classificacaoEvolucao = 'PIOROU';
          resumoEvolucaoProdutos.pioraram++;
        } else if (absValFim < absValIni || (absValFim === absValIni && absQtdFim < absQtdIni)) {
          classificacaoEvolucao = 'MELHOROU';
          resumoEvolucaoProdutos.melhoraram++;
        } else if (absValFim > absValIni || (absValFim === absValIni && absQtdFim > absQtdIni)) {
          classificacaoEvolucao = 'PIOROU';
          resumoEvolucaoProdutos.pioraram++;
        } else {
          classificacaoEvolucao = 'MANTEVE_DIVERGENCIA';
          resumoEvolucaoProdutos.mantiveramDivergencia++;
        }
      } else {
        // Item avulso presente apenas em algum inventário intermediário
        continue;
      }

      evolucaoProdutos.push({
        ean: reg.ean,
        codigo: reg.codigo,
        descricao: reg.descricao,
        categoria: reg.categoria,
        classificacaoEvolucao,
        qtdInventariosComDivergencia: reg.qtdInventariosComDivergencia,
        statusInicial: itemIni ? itemIni.status : '-',
        difQtdInicial: itemIni ? itemIni.difQtd : null,
        difValorInicial: itemIni ? itemIni.difValor : null,
        statusFinal: itemFim ? itemFim.status : '-',
        difQtdFinal: itemFim ? itemFim.difQtd : null,
        difValorFinal: itemFim ? itemFim.difValor : null,
        impactoFinanceiroAcumuladoAbs: Math.round(reg.impactoFinanceiroAcumuladoAbs * 100) / 100
      });
    }

    evolucaoProdutos.sort((a, b) =>
      (b.impactoFinanceiroAcumuladoAbs - a.impactoFinanceiroAcumuladoAbs) ||
      (b.qtdInventariosComDivergencia - a.qtdInventariosComDivergencia) ||
      a.codigo.localeCompare(b.codigo)
    );

    // 4. Visão de Análise de Recorrência (produtos com divergência em 2 ou mais inventários finalizados)
    const recorrencias = [];
    for (const reg of historicoPorEan.values()) {
      if (reg.qtdInventariosComDivergencia < 2) continue;
      recorrencias.push({
        ean: reg.ean,
        codigo: reg.codigo,
        descricao: reg.descricao,
        categoria: reg.categoria,
        qtdInventariosComDivergencia: reg.qtdInventariosComDivergencia,
        totalInventariosComparados: finalizados.length,
        qtdOcorrenciasFalta: reg.qtdOcorrenciasFalta,
        qtdOcorrenciasSobra: reg.qtdOcorrenciasSobra,
        unidadesFaltaAcumuladas: reg.unidadesFaltaAcumuladas,
        unidadesSobraAcumuladas: reg.unidadesSobraAcumuladas,
        impactoFinanceiroAcumuladoAbs: Math.round(reg.impactoFinanceiroAcumuladoAbs * 100) / 100,
        saldoFinanceiroAcumulado: Math.round(reg.saldoFinanceiroAcumulado * 100) / 100,
        ultimaOcorrencia: reg.ultimaOcorrenciaDivergencia
      });
    }

    recorrencias.sort((a, b) =>
      (b.qtdInventariosComDivergencia - a.qtdInventariosComDivergencia) ||
      (b.impactoFinanceiroAcumuladoAbs - a.impactoFinanceiroAcumuladoAbs) ||
      a.codigo.localeCompare(b.codigo)
    );

    return {
      possuiDadosSuficientes: true,
      ignoradosAbertos,
      quantidadeFinalizados: finalizados.length,
      motivoInsuficiente: '',
      compatibilidade,
      evolucaoCiclos,
      variacaoPeriodo,
      evolucaoProdutos,
      resumoEvolucaoProdutos,
      recorrencias
    };
  }

  /* ------------------------------------------------------------------
     2. Controlador de Interface e Gráficos SVG (Tela Histórico Comparativo)
     ------------------------------------------------------------------ */
  function inicializar() {
    if (eventosLigados || typeof document === 'undefined') return;
    ligarEventosUI();
    eventosLigados = true;
  }

  function ligarEventosUI() {
    const sec = $('#tela-comparativo');
    if (!sec) return;

    const inputDe = $('#comp-filtro-de');
    const inputAte = $('#comp-filtro-ate');
    const selCat = $('#comp-filtro-categoria');
    const btnLimparFiltros = $('#btn-comp-limpar-filtros');
    const btnSelTodos = $('#btn-comp-sel-todos');
    const btnLimparSel = $('#btn-comp-limpar-sel');

    if (inputDe) {
      inputDe.addEventListener('change', () => {
        estado.dataDe = inputDe.value || '';
        renderTelaComparativo();
      });
    }
    if (inputAte) {
      inputAte.addEventListener('change', () => {
        estado.dataAte = inputAte.value || '';
        renderTelaComparativo();
      });
    }
    if (selCat) {
      selCat.addEventListener('change', () => {
        estado.categoria = selCat.value || 'TODAS';
        renderTelaComparativo();
      });
    }
    if (btnLimparFiltros) {
      btnLimparFiltros.addEventListener('click', () => {
        estado.dataDe = '';
        estado.dataAte = '';
        estado.categoria = 'TODAS';
        if (inputDe) inputDe.value = '';
        if (inputAte) inputAte.value = '';
        if (selCat) selCat.value = 'TODAS';
        renderTelaComparativo();
      });
    }

    if (btnSelTodos) {
      btnSelTodos.addEventListener('click', async () => {
        estado.limpouManualmente = false;
        const todos = await DB.getAll('inventarios');
        const visiveis = filtrarInventariosPorPeriodo(todos, estado.dataDe, estado.dataAte);
        visiveis.forEach(i => {
          if (i.status === 'encerrado') estado.idsSelecionados.add(i.id);
        });
        renderTelaComparativo();
      });
    }

    if (btnLimparSel) {
      btnLimparSel.addEventListener('click', () => {
        estado.limpouManualmente = true;
        estado.idsSelecionados.clear();
        renderTelaComparativo();
      });
    }

    // Checkboxes da tabela de histórico de inventários
    const tbodyHistInv = $('#tbody-comp-inventarios');
    if (tbodyHistInv) {
      tbodyHistInv.addEventListener('change', (e) => {
        const chk = e.target.closest('input[data-comp-inv-id]');
        if (!chk) return;
        const id = Number(chk.dataset.compInvId);
        if (chk.checked) estado.idsSelecionados.add(id);
        else estado.idsSelecionados.delete(id);
        renderTelaComparativo();
      });
    }

    // Sub-abas de tabelas analíticas (Produtos Recorrentes vs Evolução entre Ciclos)
    $$('.comp-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        estado.abaDetalhe = btn.dataset.compTab;
        $$('.comp-tab-btn').forEach(b => b.classList.toggle('ativo', b.dataset.compTab === estado.abaDetalhe));
        $$('.comp-subpainel').forEach(p => p.classList.toggle('ativo', p.id === `comp-painel-${estado.abaDetalhe}`));
      });
    });

    const selEvoSku = $('#comp-filtro-evolucao-sku');
    if (selEvoSku) {
      selEvoSku.addEventListener('change', () => {
        estado.filtroEvolucaoSku = selEvoSku.value || 'TODOS';
        renderTabelaEvolucaoSkus();
      });
    }

    const inputBuscaSku = $('#comp-busca-sku');
    if (inputBuscaSku) {
      inputBuscaSku.addEventListener('input', debounce(() => {
        estado.buscaSku = inputBuscaSku.value || '';
        renderTabelaRecorrencias();
        renderTabelaEvolucaoSkus();
      }, 150));
    }
  }

  async function aoAbrirTela() {
    await renderTelaComparativo();
  }

  async function carregarTodosSnapshots(inventarios, categoria) {
    const snapshots = [];
    for (let i = 0; i < inventarios.length; i++) {
      const inv = inventarios[i];
      const [prods, bips, ajustes] = await Promise.all([
        DB.getAll('produtos', 'inventarioId', inv.id),
        DB.getAll('bipagens', 'inventarioId', inv.id),
        DB.getAll('ajustesContagem', 'inventarioId', inv.id)
      ]);
      snapshots.push(prepararSnapshotInventario(inv, prods, bips, { categoria, ajustes }));
    }
    return snapshots;
  }

  function atualizarSelectCategoriasComparativo(snapshots) {
    const sel = $('#comp-filtro-categoria');
    if (!sel) return;
    const cats = new Set();
    for (let i = 0; i < snapshots.length; i++) {
      snapshots[i].categoriasPresentes.forEach(c => cats.add(c));
    }
    if (estado.categoria !== 'TODAS' && !cats.has(estado.categoria)) {
      estado.categoria = 'TODAS';
    }
    const ordenadas = [...cats].sort((a, b) => a.localeCompare(b));
    sel.innerHTML = '<option value="TODAS">Todas as categorias</option>' +
      ordenadas.map(c => `<option value="${esc(c)}" ${estado.categoria === c ? 'selected' : ''}>${esc(c)}</option>`).join('');
  }

  async function renderTelaComparativo() {
    const todosInventarios = (await DB.getAll('inventarios')).sort((a, b) =>
      String(b.data || '').localeCompare(String(a.data || '')) || (b.id - a.id)
    );

    const invsNoPeriodo = filtrarInventariosPorPeriodo(todosInventarios, estado.dataDe, estado.dataAte);

    // Sincroniza IDs encerrados existentes e auto-seleciona novos inventários encerrados (salvo se o usuário limpou a seleção manualmente)
    const idsExistentes = new Set(todosInventarios.filter(i => i.status === 'encerrado').map(i => i.id));
    for (const id of [...estado.idsSelecionados]) {
      if (!idsExistentes.has(id)) estado.idsSelecionados.delete(id);
    }
    for (const id of [...estado.idsEncerradosConhecidos]) {
      if (!idsExistentes.has(id)) estado.idsEncerradosConhecidos.delete(id);
    }
    for (const id of idsExistentes) {
      if (!estado.idsEncerradosConhecidos.has(id)) {
        estado.idsEncerradosConhecidos.add(id);
        if (!estado.limpouManualmente) {
          estado.idsSelecionados.add(id);
        }
      }
    }

    const btnLimparFiltros = $('#btn-comp-limpar-filtros');
    if (btnLimparFiltros) {
      btnLimparFiltros.style.display = (estado.dataDe || estado.dataAte || estado.categoria !== 'TODAS') ? 'inline-block' : 'none';
    }

    const snapshotsPeriodo = await carregarTodosSnapshots(invsNoPeriodo, estado.categoria);
    atualizarSelectCategoriasComparativo(snapshotsPeriodo);

    renderTabelaHistoricoInventarios(snapshotsPeriodo);

    // Filtra apenas os snapshots selecionados no período atual
    const snapshotsSelecionados = snapshotsPeriodo.filter(s => estado.idsSelecionados.has(s.inventario.id));
    const resultado = compararInventariosFinalizados(snapshotsSelecionados);
    ultimoResultadoComparacao = resultado;

    renderSecaoComparativa(resultado);
  }

  function renderTabelaHistoricoInventarios(snapshots) {
    const tbody = $('#tbody-comp-inventarios');
    const info = $('#comp-info-historico');
    if (!tbody) return;

    const qtdEncerrados = snapshots.filter(s => s.inventario.status === 'encerrado').length;
    const qtdSelVisiveis = snapshots.filter(s => s.inventario.status === 'encerrado' && estado.idsSelecionados.has(s.inventario.id)).length;

    if (info) {
      info.textContent = `${fmtNum(snapshots.length)} inventário(s) listado(s) · ${fmtNum(qtdEncerrados)} finalizado(s) · ${fmtNum(qtdSelVisiveis)} selecionado(s) para comparação`;
    }

    if (snapshots.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="muted" style="text-align:center;">Nenhum inventário encontrado para o período informado.</td></tr>';
      return;
    }

    tbody.innerHTML = snapshots.map(snap => {
      const inv = snap.inventario;
      const r = snap.resumo;
      const encerrado = inv.status === 'encerrado';
      const checked = encerrado && estado.idsSelecionados.has(inv.id) ? 'checked' : '';
      const disabled = encerrado ? '' : 'disabled title="Apenas inventários finalizados (encerrados) podem ser incluídos em comparações históricas"';
      const badge = encerrado
        ? '<span class="badge badge-encerrado" style="border-color:var(--ok); color:var(--ok);">Finalizado</span>'
        : '<span class="badge badge-aberto" style="border-color:var(--warn); color:var(--warn);">Em andamento</span>';
      const corSaldo = r.saldoVal < 0 ? 'color:var(--err)' : (r.saldoVal > 0 ? 'color:var(--warn)' : 'color:var(--ok)');
      const sinal = r.saldoVal > 0 ? '+' : '';

      return `
        <tr style="${!encerrado ? 'opacity:0.68;' : ''}">
          <td style="text-align:center;">
            <input type="checkbox" data-comp-inv-id="${Number(inv.id)}" ${checked} ${disabled} style="width:18px; height:18px; accent-color:#ffffff; cursor:${encerrado ? 'pointer' : 'not-allowed'};">
          </td>
          <td>${esc(formatarData(inv.data))}</td>
          <td>
            <strong>${esc(inv.nome)}</strong>
            ${!encerrado ? '<div class="muted" style="font-size:11px;">Encerre na tela Início para habilitar comparação</div>' : ''}
          </td>
          <td style="text-align:center">${badge}</td>
          <td style="text-align:right">${fmtNum(r.totalCadastrados)}</td>
          <td style="text-align:right"><strong>${r.acuraciaPct.replace('.', ',')}%</strong></td>
          <td style="text-align:right"><strong>${r.acuracidadeFinanceiraPct.replace('.', ',')}%</strong></td>
          <td style="text-align:right">
            <strong>${fmtMoeda(r.totalDivergenciaAbsVal)}</strong>
            <div style="font-size:11px; ${corSaldo}">Líq.: ${sinal}${fmtMoeda(r.saldoVal)}</div>
          </td>
        </tr>
      `;
    }).join('');
  }

  function renderSecaoComparativa(res) {
    const boxInsuficiente = $('#comp-estado-insuficiente');
    const boxConteudo = $('#comp-conteudo-analitico');
    const boxCompat = $('#comp-alerta-compatibilidade');

    if (!res.possuiDadosSuficientes) {
      if (boxConteudo) boxConteudo.style.display = 'none';
      if (boxCompat) boxCompat.style.display = 'none';
      if (boxInsuficiente) {
        boxInsuficiente.innerHTML = `
          <div class="dash-empty-ico">📈</div>
          <div class="dash-empty-title">Dados insuficientes para evolução comparativa</div>
          <p class="dash-empty-desc">${esc(res.motivoInsuficiente)}</p>
        `;
        boxInsuficiente.style.display = 'block';
      }
      return;
    }

    if (boxInsuficiente) boxInsuficiente.style.display = 'none';
    if (boxConteudo) boxConteudo.style.display = 'block';

    // Banner de compatibilidade das bases de produtos
    if (boxCompat) {
      const c = res.compatibilidade;
      const estiloPorNivel = {
        total: 'border-color: var(--ok); background: #09170e; color: #86efac;',
        parcial: 'border-color: var(--warn); background: #1c1507; color: #fde68a;',
        incompativel: 'border-color: var(--err); background: #220909; color: #fca5a5;'
      };
      const ico = c.nivel === 'total' ? '✅' : (c.nivel === 'parcial' ? 'ℹ️' : '⚠️');
      boxCompat.style.cssText = `display:block; padding:12px 16px; margin-bottom:20px; border:1px solid; font-size:13px; ${estiloPorNivel[c.nivel] || ''}`;
      boxCompat.innerHTML = `${ico} <strong>Compatibilidade de Catálogo:</strong> ${esc(c.mensagem)}`;
    }

    renderCardsVariacao(res);
    renderGraficoEvolucaoAcuracidade(res.evolucaoCiclos);
    renderGraficoEvolucaoDivergencias(res.evolucaoCiclos);
    renderComparacaoVisualCiclos(res.evolucaoCiclos);
    renderGraficoRankingReincidentes(res.recorrencias);
    renderTabelaRecorrencias();
    renderTabelaEvolucaoSkus();
  }

  function fmtDeltaPp(val) {
    if (val === null || val === undefined) return '0,0 p.p.';
    const s = val > 0 ? '+' : '';
    return `${s}${val.toFixed(1).replace('.', ',')} p.p.`;
  }

  function renderCardsVariacao(res) {
    const v = res.variacaoPeriodo;
    const rEvo = res.resumoEvolucaoProdutos;

    const elFis = $('#comp-kpi-fisica');
    const elFin = $('#comp-kpi-financeira');
    const elDiv = $('#comp-kpi-divergencia');
    const elSkus = $('#comp-kpi-skus-evo');
    const elRec = $('#comp-kpi-recorrentes');

    if (elFis) {
      elFis.textContent = fmtDeltaPp(v.deltaFisicaPp);
      elFis.style.color = v.deltaFisicaPp > 0 ? 'var(--ok)' : (v.deltaFisicaPp < 0 ? 'var(--err)' : 'var(--txt-bright)');
      $('#comp-sub-fisica').textContent = `${esc(v.deNome)} → ${esc(v.paraNome)}`;
    }
    if (elFin) {
      elFin.textContent = fmtDeltaPp(v.deltaFinanceiraPp);
      elFin.style.color = v.deltaFinanceiraPp > 0 ? 'var(--ok)' : (v.deltaFinanceiraPp < 0 ? 'var(--err)' : 'var(--txt-bright)');
      $('#comp-sub-financeira').textContent = `Evolução patrimonial entre extremos`;
    }
    if (elDiv) {
      const s = v.deltaDivergenciaAbsVal > 0 ? '+' : '';
      elDiv.textContent = `${s}${fmtMoeda(v.deltaDivergenciaAbsVal)}`;
      // Reduzir divergência (< 0) é positivo (verde)!
      elDiv.style.color = v.deltaDivergenciaAbsVal < 0 ? 'var(--ok)' : (v.deltaDivergenciaAbsVal > 0 ? 'var(--err)' : 'var(--txt-bright)');
      $('#comp-sub-divergencia').textContent = `Faltas: ${v.deltaQtdFaltas > 0 ? '+' : ''}${v.deltaQtdFaltas} · Sobras: ${v.deltaQtdSobras > 0 ? '+' : ''}${v.deltaQtdSobras} SKUs`;
    }
    if (elSkus) {
      elSkus.textContent = `${fmtNum(rEvo.melhoraram)} ↑ / ${fmtNum(rEvo.pioraram)} ↓`;
      $('#comp-sub-skus-evo').textContent = `${fmtNum(rEvo.novos)} novos · ${fmtNum(rEvo.removidos)} removidos`;
    }
    if (elRec) {
      elRec.textContent = fmtNum(res.recorrencias.length);
      $('#comp-sub-recorrentes').textContent = `SKUs divergentes em 2+ ciclos`;
    }
  }

  /* Gráfico SVG 1: Evolução da Acuracidade Física e Financeira ao longo do tempo */
  function renderGraficoEvolucaoAcuracidade(ciclos) {
    const el = $('#comp-chart-acuracidade');
    if (!el) return;

    const W = 520;
    const H = 205;
    const padL = 42;
    const padR = 26;
    const padT = 22;
    const padB = 42;
    const utilW = W - padL - padR;
    const utilH = H - padT - padB;

    const posX = (i) => padL + (ciclos.length === 1 ? utilW / 2 : (i / (ciclos.length - 1)) * utilW);
    const posY = (pct) => padT + utilH - (Math.min(100, Math.max(0, pct)) / 100) * utilH;

    const ptsFisica = ciclos.map((c, i) => `${posX(i).toFixed(1)},${posY(c.acuraciaFisica).toFixed(1)}`).join(' ');
    const ptsFin = ciclos.map((c, i) => `${posX(i).toFixed(1)},${posY(c.acuraciaFinanceira).toFixed(1)}`).join(' ');

    const grades = [0, 50, 80, 100].map(g => {
      const y = posY(g).toFixed(1);
      return `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#222" stroke-dasharray="${g === 0 ? '' : '3 3'}"></line>
        <text x="${padL - 6}" y="${Number(y) + 3}" text-anchor="end" fill="#888" font-size="10">${g}%</text>
      `;
    }).join('');

    const nosSvg = ciclos.map((c, i) => {
      const x = posX(i).toFixed(1);
      const yFis = posY(c.acuraciaFisica).toFixed(1);
      const yFin = posY(c.acuraciaFinanceira).toFixed(1);
      const rotuloX = formatarData(c.data).slice(0, 5) || `#${i + 1}`;
      return `
        <circle cx="${x}" cy="${yFis}" r="4.5" fill="#22c55e" stroke="#0a0a0a" stroke-width="1.5">
          <title>${esc(c.nome)} (${formatarData(c.data)}) — Física: ${c.acuraciaFisica.toFixed(1).replace('.', ',')}%</title>
        </circle>
        <text x="${x}" y="${Math.max(12, Number(yFis) - 8)}" text-anchor="middle" fill="#4ade80" font-size="10" font-weight="700">${c.acuraciaFisica.toFixed(1).replace('.', ',')}%</text>

        <circle cx="${x}" cy="${yFin}" r="4" fill="#38bdf8" stroke="#0a0a0a" stroke-width="1.5">
          <title>${esc(c.nome)} (${formatarData(c.data)}) — Financeira: ${c.acuraciaFinanceira.toFixed(1).replace('.', ',')}%</title>
        </circle>

        <text x="${x}" y="${H - 18}" text-anchor="middle" fill="#cfcfcf" font-size="10" font-weight="700">${esc(rotuloX)}</text>
        <text x="${x}" y="${H - 6}" text-anchor="middle" fill="#777" font-size="9">${esc(c.nome.slice(0, 14))}</text>
      `;
    }).join('');

    el.innerHTML = `
      <div>
        <div style="display:flex; gap:18px; font-size:12px; margin-bottom:8px;">
          <span><span style="display:inline-block;width:10px;height:10px;background:#22c55e;margin-right:6px;"></span>Acuracidade Física (%)</span>
          <span><span style="display:inline-block;width:10px;height:10px;background:#38bdf8;margin-right:6px;"></span>Acuracidade Financeira (%)</span>
        </div>
        <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:205px; display:block;" role="img" aria-label="Evolução da acuracidade">
          ${grades}
          <polyline fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="5 3" points="${ptsFin}"></polyline>
          <polyline fill="none" stroke="#22c55e" stroke-width="2.5" points="${ptsFisica}"></polyline>
          ${nosSvg}
        </svg>
      </div>
    `;
  }

  /* Gráfico SVG 2: Evolução das Divergências Financeiras (Faltas vs Sobras por ciclo) */
  function renderGraficoEvolucaoDivergencias(ciclos) {
    const el = $('#comp-chart-divergencias');
    if (!el) return;

    const W = 520;
    const H = 205;
    const padL = 48;
    const padR = 20;
    const padT = 24;
    const padB = 42;
    const baseY = H - padB;
    const utilW = W - padL - padR;
    const utilH = H - padT - padB;

    const maxVal = Math.max(...ciclos.map(c => Math.max(c.valorFaltasAbs, c.valorSobrasAbs, c.totalDivergenciaAbsVal)), 1);
    const passoW = utilW / ciclos.length;
    const largBarra = Math.min(26, Math.max(10, passoW * 0.28));

    const colunasSvg = ciclos.map((c, i) => {
      const cx = padL + passoW * i + passoW / 2;
      const hFalta = (c.valorFaltasAbs / maxVal) * utilH;
      const hSobra = (c.valorSobrasAbs / maxVal) * utilH;
      const yFalta = baseY - hFalta;
      const ySobra = baseY - hSobra;
      const rotuloX = formatarData(c.data).slice(0, 5) || `#${i + 1}`;

      return `
        <rect x="${(cx - largBarra - 2).toFixed(1)}" y="${yFalta.toFixed(1)}" width="${largBarra.toFixed(1)}" height="${Math.max(c.valorFaltasAbs > 0 ? 3 : 0, hFalta).toFixed(1)}" fill="#ef4444">
          <title>${esc(c.nome)} — Faltas: -${fmtMoeda(c.valorFaltasAbs)} (${fmtNum(c.qtdFaltas)} SKUs)</title>
        </rect>
        <rect x="${(cx + 2).toFixed(1)}" y="${ySobra.toFixed(1)}" width="${largBarra.toFixed(1)}" height="${Math.max(c.valorSobrasAbs > 0 ? 3 : 0, hSobra).toFixed(1)}" fill="#f59e0b">
          <title>${esc(c.nome)} — Sobras: +${fmtMoeda(c.valorSobrasAbs)} (${fmtNum(c.qtdSobras)} SKUs)</title>
        </rect>
        <text x="${cx.toFixed(1)}" y="${Math.max(13, Math.min(yFalta, ySobra) - 6).toFixed(1)}" text-anchor="middle" fill="#e6e6e6" font-size="9.5" font-weight="700">${esc(fmtMoeda(c.totalDivergenciaAbsVal))}</text>
        <text x="${cx.toFixed(1)}" y="${H - 18}" text-anchor="middle" fill="#cfcfcf" font-size="10" font-weight="700">${esc(rotuloX)}</text>
        <text x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="#777" font-size="9">${esc(c.nome.slice(0, 14))}</text>
      `;
    }).join('');

    el.innerHTML = `
      <div>
        <div style="display:flex; gap:18px; font-size:12px; margin-bottom:8px;">
          <span><span style="display:inline-block;width:10px;height:10px;background:#ef4444;margin-right:6px;"></span>Faltas (|R$|)</span>
          <span><span style="display:inline-block;width:10px;height:10px;background:#f59e0b;margin-right:6px;"></span>Sobras (|R$|)</span>
          <span class="muted">Topo: Divergência Absoluta Total</span>
        </div>
        <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:205px; display:block;" role="img" aria-label="Evolução das divergências financeiras">
          <line x1="${padL}" y1="${baseY}" x2="${W - padR}" y2="${baseY}" stroke="#333"></line>
          ${colunasSvg}
        </svg>
      </div>
    `;
  }

  /* Visualização 3: Comparação Visual Lado a Lado / Período a Período */
  function renderComparacaoVisualCiclos(ciclos) {
    const tbody = $('#tbody-comp-ciclos');
    if (!tbody) return;

    tbody.innerHTML = ciclos.map((c, idx) => {
      const badgeDeltaFis = idx === 0
        ? '<span class="muted">Base inicial</span>'
        : `<span style="color:${c.deltaFisicaPp >= 0 ? 'var(--ok)' : 'var(--err)'}; font-weight:700;">${fmtDeltaPp(c.deltaFisicaPp)}</span>`;

      const badgeDeltaDiv = idx === 0
        ? '<span class="muted">—</span>'
        : `<span style="color:${c.deltaDivergenciaAbsVal <= 0 ? 'var(--ok)' : 'var(--err)'}; font-weight:700;">${c.deltaDivergenciaAbsVal > 0 ? '+' : ''}${fmtMoeda(c.deltaDivergenciaAbsVal)}</span>`;

      return `
        <tr>
          <td><strong>${esc(c.nome)}</strong><br><small class="muted">${esc(formatarData(c.data))}</small></td>
          <td style="text-align:right">${fmtNum(c.skusCadastrados)}</td>
          <td style="text-align:right">
            <strong>${c.acuraciaFisica.toFixed(1).replace('.', ',')}%</strong>
            <div style="font-size:11px;">${badgeDeltaFis}</div>
          </td>
          <td style="text-align:right"><strong>${c.acuraciaFinanceira.toFixed(1).replace('.', ',')}%</strong></td>
          <td style="text-align:right; color:var(--err);">${fmtNum(c.qtdFaltas)} SKUs (-${fmtNum(c.unidadesFaltas)} un)</td>
          <td style="text-align:right; color:var(--warn);">${fmtNum(c.qtdSobras)} SKUs (+${fmtNum(c.unidadesSobras)} un)</td>
          <td style="text-align:right">
            <strong>${fmtMoeda(c.totalDivergenciaAbsVal)}</strong>
            <div style="font-size:11px;">${badgeDeltaDiv}</div>
          </td>
        </tr>
      `;
    }).join('');
  }

  /* Visualização 4: Ranking Visual dos Top 10 Produtos Reincidentes */
  function renderGraficoRankingReincidentes(recorrencias) {
    const el = $('#comp-chart-reincidentes');
    if (!el) return;

    if (!recorrencias || recorrencias.length === 0) {
      el.innerHTML = '<div class="dash-chart-empty">Nenhum produto apresentou divergência repetida (2+ ciclos) nos inventários selecionados.</div>';
      return;
    }

    const top10 = recorrencias.slice(0, 10);
    const maxImp = Math.max(...top10.map(r => r.impactoFinanceiroAcumuladoAbs), 1);

    el.innerHTML = `<div class="dash-rank-lista">${top10.map((r, i) => {
      const pct = r.impactoFinanceiroAcumuladoAbs > 0
        ? Math.max(4, (r.impactoFinanceiroAcumuladoAbs / maxImp) * 100)
        : (r.qtdInventariosComDivergencia / r.totalInventariosComparados) * 100;
      const clsBarra = r.saldoFinanceiroAcumulado < 0 ? 'dash-rank-bar-falta' : 'dash-rank-bar-sobra';
      return `
        <div class="dash-rank-item" title="${esc(r.codigo)} (${esc(r.ean)}) — Divergente em ${r.qtdInventariosComDivergencia} de ${r.totalInventariosComparados} inventários">
          <div class="dash-rank-info">
            <span class="dash-rank-cod">${i + 1}.</span>
            <span class="badge-abc A" style="margin-right:6px; font-size:10px; padding:1px 5px;">${r.qtdInventariosComDivergencia}/${r.totalInventariosComparados}x</span>
            <strong>${esc(r.descricao)}</strong>
          </div>
          <div class="dash-rank-track">
            <div class="${clsBarra}" style="width:${pct.toFixed(1)}%"></div>
          </div>
          <div class="dash-rank-val">${fmtMoeda(r.impactoFinanceiroAcumuladoAbs)}</div>
        </div>
      `;
    }).join('')}</div>`;
  }

  function renderTabelaRecorrencias() {
    const tbody = $('#tbody-comp-recorrentes');
    if (!tbody || !ultimoResultadoComparacao) return;

    const termo = String(estado.buscaSku || '').trim().toLowerCase();
    const lista = ultimoResultadoComparacao.recorrencias.filter(r => {
      if (!termo) return true;
      return `${r.codigo} ${r.ean} ${r.descricao} ${r.categoria}`.toLowerCase().includes(termo);
    });

    if (lista.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center;">Nenhum produto com divergência recorrente encontrado para este filtro.</td></tr>';
      return;
    }

    tbody.innerHTML = lista.slice(0, 200).map(r => {
      const ult = r.ultimaOcorrencia;
      const ultTxt = ult
        ? `${formatarData(ult.data)} — ${ult.inventarioNome} (${ult.status})`
        : '-';
      const corSaldo = r.saldoFinanceiroAcumulado < 0 ? 'color:var(--err)' : (r.saldoFinanceiroAcumulado > 0 ? 'color:var(--warn)' : 'color:var(--txt)');
      const sinal = r.saldoFinanceiroAcumulado > 0 ? '+' : '';

      return `
        <tr>
          <td>
            <code>${esc(r.codigo)}</code> <span class="muted">(${esc(r.ean)})</span><br>
            <strong>${esc(r.descricao)}</strong>
          </td>
          <td style="text-align:center">
            <span class="badge-status FALTA">${fmtNum(r.qtdInventariosComDivergencia)} de ${fmtNum(r.totalInventariosComparados)} ciclos</span>
          </td>
          <td style="text-align:right; color:var(--err);">-${fmtNum(r.unidadesFaltaAcumuladas)} un (${fmtNum(r.qtdOcorrenciasFalta)}x)</td>
          <td style="text-align:right; color:var(--warn);">+${fmtNum(r.unidadesSobraAcumuladas)} un (${fmtNum(r.qtdOcorrenciasSobra)}x)</td>
          <td style="text-align:right">
            <strong>${fmtMoeda(r.impactoFinanceiroAcumuladoAbs)}</strong>
            <div style="font-size:11px; ${corSaldo}">Líq.: ${sinal}${fmtMoeda(r.saldoFinanceiroAcumulado)}</div>
          </td>
          <td>${esc(ultTxt)}</td>
        </tr>
      `;
    }).join('') + (lista.length > 200
      ? `<tr><td colspan="6" class="muted" style="text-align:center; font-style:italic;">Mostrando ${fmtNum(200)} de ${fmtNum(lista.length)} registros. Utilize a busca para refinar.</td></tr>`
      : '');
  }

  function renderTabelaEvolucaoSkus() {
    const tbody = $('#tbody-comp-evolucao-skus');
    if (!tbody || !ultimoResultadoComparacao) return;

    const termo = String(estado.buscaSku || '').trim().toLowerCase();
    const filtro = estado.filtroEvolucaoSku;

    const lista = ultimoResultadoComparacao.evolucaoProdutos.filter(item => {
      if (filtro === 'REPETIDAS') {
        if (item.qtdInventariosComDivergencia < 2) return false;
      } else if (filtro !== 'TODOS') {
        if (item.classificacaoEvolucao !== filtro) return false;
      }
      if (termo) {
        if (!`${item.codigo} ${item.ean} ${item.descricao} ${item.categoria}`.toLowerCase().includes(termo)) return false;
      }
      return true;
    });

    if (lista.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center;">Nenhum SKU corresponde ao filtro de evolução selecionado.</td></tr>';
      return;
    }

    const badgesEvo = {
      MELHOROU: '<span class="badge-status OK">Melhorou ↑</span>',
      PIOROU: '<span class="badge-status FALTA">Piorou ↓</span>',
      MANTEVE_DIVERGENCIA: '<span class="badge-status SOBRA">Manteve Divergência</span>',
      ESTAVEL_OK: '<span class="badge-status NAO_CONTADO">Estável OK</span>',
      NOVO_NO_CATALOGO: '<span class="badge-status NAO_CADASTRADO">Novo SKU</span>',
      REMOVIDO_DO_CATALOGO: '<span class="badge-status NAO_CONTADO">Removido</span>'
    };

    tbody.innerHTML = lista.slice(0, 200).map(item => {
      const iniTxt = item.difQtdInicial === null
        ? '<span class="muted">(Ausente)</span>'
        : `${item.statusInicial} (${item.difQtdInicial > 0 ? '+' : ''}${fmtNum(item.difQtdInicial)} un | ${fmtMoeda(item.difValorInicial)})`;
      const fimTxt = item.difQtdFinal === null
        ? '<span class="muted">(Removido)</span>'
        : `${item.statusFinal} (${item.difQtdFinal > 0 ? '+' : ''}${fmtNum(item.difQtdFinal)} un | ${fmtMoeda(item.difValorFinal)})`;

      return `
        <tr>
          <td>
            <code>${esc(item.codigo)}</code> <span class="muted">(${esc(item.ean)})</span><br>
            <strong>${esc(item.descricao)}</strong>
          </td>
          <td>${esc(item.categoria)}</td>
          <td style="text-align:center">${badgesEvo[item.classificacaoEvolucao] || esc(item.classificacaoEvolucao)}</td>
          <td style="text-align:right">${iniTxt}</td>
          <td style="text-align:right">${fimTxt}</td>
          <td style="text-align:center">${fmtNum(item.qtdInventariosComDivergencia)}x</td>
        </tr>
      `;
    }).join('') + (lista.length > 200
      ? `<tr><td colspan="6" class="muted" style="text-align:center; font-style:italic;">Mostrando ${fmtNum(200)} de ${fmtNum(lista.length)} registros. Utilize a busca ou filtros para refinar.</td></tr>`
      : '');
  }

  function resetarEstadoSelecao() {
    estado.idsSelecionados.clear();
    estado.idsEncerradosConhecidos.clear();
    estado.limpouManualmente = false;
    ultimoResultadoComparacao = null;
  }

  return {
    inicializar,
    aoAbrirTela,
    resetarEstadoSelecao,
    filtrarInventariosPorPeriodo,
    prepararSnapshotInventario,
    ordenarSnapshotsCronologicamente,
    avaliarCompatibilidadeBases,
    compararInventariosFinalizados
  };
})();

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    Comparativo.inicializar();
    UI.aoMudarTela((tela) => {
      if (tela === 'comparativo') {
        Comparativo.aoAbrirTela();
      }
    });
  });
}

if (typeof module !== 'undefined') {
  module.exports = Comparativo;
}
