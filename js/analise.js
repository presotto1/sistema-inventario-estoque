/* Módulo de Análise, Divergências e Exportação de Relatórios. Expõe o objeto global Analise. */
const Analise = (() => {
  const { $, $$, toast, esc, fmtNum, fmtMoeda, debounce, sanitizarCelulaExcel, arredondarCentavos } =
    typeof UI !== 'undefined' ? UI : require('./ui.js');

  let inventarioAtivo = null;
  let dadosCompletos = [];
  let dadosFiltrados = [];
  let paginaAtual = 1;
  const ITENS_POR_PAGINA = 100;

  let colunaOrdenacao = 'difValor';
  let direcaoOrdenacao = 'asc'; // os mais negativos aparecem primeiro por padrão

  function inicializar() {
    ligarEventos();
  }

  function ligarEventos() {
    $('#btn-recalcular-analise').addEventListener('click', () => carregarAnalise(true));

    // Debounce para não travar ao digitar com 50.000 produtos carregados
    const aplicarFiltrosDebounced = debounce(aplicarFiltros, 160);
    const renderizarTabelaDebounced = debounce(renderizarTabela, 160);

    $('#filtro-busca').addEventListener('input', aplicarFiltrosDebounced);
    $('#filtro-status').addEventListener('change', aplicarFiltros);
    $('#filtro-abc').addEventListener('change', aplicarFiltros);
    $('#limite-destaque-val').addEventListener('input', renderizarTabelaDebounced);
    $('#limite-destaque-qtd').addEventListener('input', renderizarTabelaDebounced);

    const btnIrInicio = $('#btn-ir-inicio-analise');
    if (btnIrInicio) {
      btnIrInicio.addEventListener('click', () => UI.mostrar('inicio'));
    }

    $('#btn-pag-ant').addEventListener('click', () => {
      if (paginaAtual > 1) {
        paginaAtual--;
        renderizarTabela();
      }
    });

    $('#btn-pag-prox').addEventListener('click', () => {
      const totalPaginas = Math.ceil(dadosFiltrados.length / ITENS_POR_PAGINA) || 1;
      if (paginaAtual < totalPaginas) {
        paginaAtual++;
        renderizarTabela();
      }
    });

    // Ordenação clicando nas colunas
    $$('#tabela-divergencias th.th-ordenavel').forEach(th => {
      th.addEventListener('click', () => {
        const campo = th.dataset.ordem;
        if (colunaOrdenacao === campo) {
          direcaoOrdenacao = direcaoOrdenacao === 'asc' ? 'desc' : 'asc';
        } else {
          colunaOrdenacao = campo;
          direcaoOrdenacao = 'asc';
        }
        ordenarDados();
        renderizarTabela();
      });
    });

    // Consulta rápida de quem contou determinado produto na tabela de Divergências
    const tbodyDiv = $('#tbody-divergencias');
    if (tbodyDiv) {
      tbodyDiv.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-acao="ver-historico"]');
        if (!btn || !inventarioAtivo || typeof Operadores === 'undefined') return;
        Operadores.abrirModalHistoricoProduto(
          inventarioAtivo.id,
          btn.dataset.ean,
          btn.dataset.desc,
          btn.dataset.codigo
        );
      });
    }

    // Eventos da tela de Relatórios
    const btnIrInicioRel = $('#btn-ir-inicio-relatorios');
    if (btnIrInicioRel) {
      btnIrInicioRel.addEventListener('click', () => UI.mostrar('inicio'));
    }

    const containerRel = $('#tela-relatorios');
    if (containerRel) {
      containerRel.addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-relatorio]');
        if (!btn) return;
        const tipo = btn.dataset.relatorio;
        const formato = btn.dataset.formato || 'xlsx';
        await exportarRelatorio(tipo, formato);
      });
    }
  }

  /* Exibe a tela de Divergências e executa o cruzamento */
  async function aoAbrirTela() {
    inventarioAtivo = await App.obterAtivo();
    const alerta = $('#alerta-sem-inv-analise');
    const corpo = $('#corpo-analise');

    if (!inventarioAtivo) {
      alerta.style.display = 'block';
      corpo.style.opacity = '0.3';
      corpo.style.pointerEvents = 'none';
      return;
    }

    alerta.style.display = 'none';
    corpo.style.opacity = '1';
    corpo.style.pointerEvents = 'auto';

    await carregarAnalise();
  }

  /* Exibe a tela de Relatórios sincronizada com os mesmos dados da Análise */
  async function aoAbrirTelaRelatorios() {
    inventarioAtivo = await App.obterAtivo();
    const alerta = $('#alerta-sem-inv-relatorios');
    const corpo = $('#corpo-relatorios');

    if (!inventarioAtivo) {
      if (alerta) alerta.style.display = 'block';
      if (corpo) {
        corpo.style.opacity = '0.3';
        corpo.style.pointerEvents = 'none';
      }
      return;
    }

    if (alerta) alerta.style.display = 'none';
    if (corpo) {
      corpo.style.opacity = '1';
      corpo.style.pointerEvents = 'auto';
    }

    dadosCompletos = await cruzarProdutosContagens(inventarioAtivo.id);
    const r = calcularResumo(dadosCompletos);

    const elResumo = $('#relatorios-resumo-inv');
    if (elResumo) {
      elResumo.innerHTML = `
        <strong>${esc(inventarioAtivo.nome)}</strong> (${UI.formatarData(inventarioAtivo.data)}) —
        Acuracidade SKU: <strong>${r.acuraciaPct.replace('.', ',')}%</strong> |
        Financeira: <strong>${r.acuracidadeFinanceiraPct.replace('.', ',')}%</strong> |
        Divergências: <strong>${fmtNum(r.totalDivergentes)}</strong> itens |
        Saldo Líquido: <strong>${fmtMoeda(r.saldoVal)}</strong>
      `;
    }
  }

  /* Classificação pura de status mantendo a ordem exata de precedência */
  function classificarStatus(p, contado, estoque, difQtd) {
    if (p && p.cadastradoNaContagem) {
      // Produto registrado manualmente durante a contagem
      return 'NAO_CADASTRADO';
    }
    if (contado === 0 && estoque > 0) {
      return 'NAO_CONTADO';
    }
    if (difQtd < 0) {
      return 'FALTA';
    }
    if (difQtd > 0) {
      return 'SOBRA';
    }
    return 'OK';
  }

  /* Cálculo puro da Curva ABC sobre a lista de itens analisados */
  function aplicarCurvaAbc(resultado) {
    // Regra: ordenando por |difValor| decrescente com percentual acumulado ANTES de somar o item atual:
    // - A: item cujo acumulado anterior < 80%
    // - B: acumulado anterior >= 80% e < 95%
    // - C: demais
    // O item que cruza o limite fica na classe superior. Se totalImpacto for 0, todos os itens ficam com curvaAbc '-'.
    resultado.forEach(r => { r.curvaAbc = '-'; });

    const divergentes = resultado.filter(r => r.status !== 'OK' && Math.abs(r.difValor) > 0);
    divergentes.sort((a, b) => Math.abs(b.difValor) - Math.abs(a.difValor));

    const totalImpacto = divergentes.reduce((acc, r) => acc + Math.abs(r.difValor), 0);

    if (totalImpacto > 0) {
      let acumuladoAnterior = 0;
      for (let idx = 0; idx < divergentes.length; idx++) {
        const r = divergentes[idx];
        const pctAnterior = (acumuladoAnterior / totalImpacto) * 100;
        if (pctAnterior < 80) {
          r.curvaAbc = 'A';
        } else if (pctAnterior < 95) {
          r.curvaAbc = 'B';
        } else {
          r.curvaAbc = 'C';
        }
        acumuladoAnterior += Math.abs(r.difValor);
      }
    }

    return resultado;
  }

  /* Cálculo centralizado da quantidade efetiva por EAN (única fonte de verdade: bipagens originais + ajustes + estornos) */
  function calcularQuantidadesEfetivas(bipagens = [], ajustes = []) {
    const brutoPorEan = new Map();
    const estornosPorEan = new Map();
    const ajustesManuaisPorEan = new Map();
    const idsBipagensEstornadas = new Set();
    const eansComAjusteManual = new Set();
    const eansComEstorno = new Set();
    const eansEnvolvidos = new Set();

    let totalBipagensValidas = 0;
    let bipagensInvalidasIgnoradas = 0;
    let ajustesInvalidosIgnorados = 0;

    for (let i = 0; i < bipagens.length; i++) {
      const b = bipagens[i];
      const ean = String(b.ean ?? '');
      const qtd = Number(b.quantidade);
      if (!Number.isFinite(qtd) || !Number.isInteger(qtd) || qtd <= 0) {
        bipagensInvalidasIgnoradas++;
        console.warn(`[Analise] Bipagem ignorada por quantidade inválida (id=${b.id}, ean="${ean}", quantidade=${JSON.stringify(b.quantidade)}).`);
        continue;
      }
      totalBipagensValidas++;
      eansEnvolvidos.add(ean);
      brutoPorEan.set(ean, (brutoPorEan.get(ean) || 0) + qtd);
    }

    const listaAjustes = Array.isArray(ajustes) ? ajustes : [];
    for (let i = 0; i < listaAjustes.length; i++) {
      const aj = listaAjustes[i];
      if (!aj) continue;
      const ean = String(aj.ean ?? '');
      const dif = Number(aj.diferenca);
      if (!ean || !Number.isFinite(dif) || !Number.isInteger(dif) || dif === 0) {
        ajustesInvalidosIgnorados++;
        continue;
      }

      if (aj.tipoEvento === 'ESTORNO_BIPAGEM') {
        const bipId = aj.bipagemOriginalId;
        if (bipId !== null && bipId !== undefined) {
          if (idsBipagensEstornadas.has(Number(bipId))) {
            // Proteção defensiva contra eventual estorno duplicado em dados externos
            ajustesInvalidosIgnorados++;
            continue;
          }
          idsBipagensEstornadas.add(Number(bipId));
        }
        eansEnvolvidos.add(ean);
        eansComEstorno.add(ean);
        estornosPorEan.set(ean, (estornosPorEan.get(ean) || 0) + dif);
      } else if (aj.tipoEvento === 'AJUSTE_MANUAL') {
        eansEnvolvidos.add(ean);
        eansComAjusteManual.add(ean);
        ajustesManuaisPorEan.set(ean, (ajustesManuaisPorEan.get(ean) || 0) + dif);
      } else {
        ajustesInvalidosIgnorados++;
      }
    }

    const efetivoPorEan = new Map();
    let totalUnidadesBrutas = 0;
    let totalUnidadesEfetivas = 0;

    for (const ean of eansEnvolvidos) {
      const bruto = brutoPorEan.get(ean) || 0;
      const estornos = estornosPorEan.get(ean) || 0;
      const manuais = ajustesManuaisPorEan.get(ean) || 0;
      const efetivo = Math.max(0, bruto + estornos + manuais);
      totalUnidadesBrutas += bruto;
      totalUnidadesEfetivas += efetivo;
      efetivoPorEan.set(ean, efetivo);
    }

    return {
      brutoPorEan,
      estornosPorEan,
      ajustesManuaisPorEan,
      efetivoPorEan,
      idsBipagensEstornadas,
      eansComAjusteManual,
      eansComEstorno,
      totalBipagensValidas,
      totalUnidadesBrutas,
      totalUnidadesEfetivas,
      bipagensInvalidasIgnoradas,
      ajustesInvalidosIgnorados
    };
  }

  /* Cruzamento puro em memória (produtos x bipagens x ajustes/estornos) */
  function cruzarDados(produtos, bipagens, ajustes = []) {
    const calc = calcularQuantidadesEfetivas(bipagens, ajustes);
    const contagensPorEan = calc.efetivoPorEan;

    if (calc.bipagensInvalidasIgnoradas > 0 && typeof document !== 'undefined') {
      toast(`Aviso: ${fmtNum(calc.bipagensInvalidasIgnoradas)} bipagem(ns) com quantidade inválida foram ignoradas na análise.`, true);
    }

    const resultado = [];
    const eansProcessados = new Set();

    for (let i = 0; i < produtos.length; i++) {
      const p = produtos[i];
      const ean = String(p.ean ?? '');
      eansProcessados.add(ean);

      const contado = contagensPorEan.get(ean) || 0;
      const estoque = Number(p.qtdEstoque) || 0;
      const difQtd = contado - estoque;
      const custo = Number(p.custoUnitario) || 0;
      const difValor = arredondarCentavos(difQtd * custo);
      const difPct = estoque > 0 ? (difQtd / estoque) * 100 : (contado > 0 ? 100 : 0);
      const status = classificarStatus(p, contado, estoque, difQtd);

      resultado.push({
        id: p.id,
        codigo: String(p.codigo || '-'),
        ean,
        descricao: p.descricao || 'Sem descrição',
        categoria: p.categoria || 'Geral',
        localizacao: p.localizacao || '-',
        qtdEstoque: estoque,
        qtdContada: contado,
        qtdBipadaBruta: calc.brutoPorEan.get(ean) || 0,
        deltaAjustes: (calc.estornosPorEan.get(ean) || 0) + (calc.ajustesManuaisPorEan.get(ean) || 0),
        possuiAjusteManual: calc.eansComAjusteManual.has(ean),
        possuiEstorno: calc.eansComEstorno.has(ean),
        difQtd,
        difValor,
        difPct,
        custoUnitario: custo,
        status,
        curvaAbc: '-'
      });
    }

    // Itens bipados que não estavam no cadastro (NÃO CADASTRADO) com saldo efetivo > 0
    for (const [ean, contado] of contagensPorEan.entries()) {
      if (!eansProcessados.has(ean) && contado > 0) {
        resultado.push({
          id: 'nc_' + ean,
          codigo: 'INEXISTENTE',
          ean: String(ean),
          descricao: '(Item não cadastrado)',
          categoria: 'Não Cadastrado',
          localizacao: '-',
          qtdEstoque: 0,
          qtdContada: contado,
          qtdBipadaBruta: calc.brutoPorEan.get(ean) || 0,
          deltaAjustes: (calc.estornosPorEan.get(ean) || 0) + (calc.ajustesManuaisPorEan.get(ean) || 0),
          difQtd: contado,
          difValor: 0,
          difPct: 100,
          custoUnitario: 0,
          status: 'NAO_CADASTRADO',
          curvaAbc: '-'
        });
      }
    }

    return aplicarCurvaAbc(resultado);
  }

  /* 4a. Função que cruza produtos x contagens (por inventarioId no browser ou arrays diretos em testes) */
  async function cruzarProdutosContagens(inventarioIdOuProdutos, bipagensDiretas, ajustesDiretos) {
    if (Array.isArray(inventarioIdOuProdutos)) {
      return cruzarDados(
        inventarioIdOuProdutos,
        Array.isArray(bipagensDiretas) ? bipagensDiretas : [],
        Array.isArray(ajustesDiretos) ? ajustesDiretos : []
      );
    }
    const [produtos, bipagens, ajustes] = await Promise.all([
      DB.getAll('produtos', 'inventarioId', inventarioIdOuProdutos),
      DB.getAll('bipagens', 'inventarioId', inventarioIdOuProdutos),
      Promise.resolve().then(() => DB.getAll('ajustesContagem', 'inventarioId', inventarioIdOuProdutos)).catch(() => [])
    ]);
    return cruzarDados(produtos, bipagens, ajustes);
  }

  /* Função centralizada de cálculo de resumo (usada na tela de Divergências e nos Relatórios) */
  function calcularResumo(dados) {
    let totalCadastrados = 0;
    let corretos = 0;
    let skusInventariados = 0;
    let qtdFaltaParcial = 0;
    let qtdNaoContado = 0;
    let qtdSobraCadastro = 0;
    let qtdNaoCadastrado = 0;

    const paraCentavos = (v) => Math.round(arredondarCentavos(v) * 100);
    let totalFaltaUn = 0;
    let totalFaltaCentavos = 0;
    let totalSobraUn = 0;
    let totalSobraCentavos = 0;
    let valorTotalEstoqueCentavos = 0;
    let valorTotalContadoCentavos = 0;
    let totalDivergenciaAbsCentavos = 0;
    let totalUnidadesEstoque = 0;
    let totalUnidadesContadas = 0;
    let totalUnidadesBipadasBrutas = 0;
    let totalProdutosAjustados = 0;

    let qtdA = 0, valACentavos = 0;
    let qtdB = 0, valBCentavos = 0;
    let qtdC = 0, valCCentavos = 0;

    for (let i = 0; i < dados.length; i++) {
      const d = dados[i];
      totalUnidadesContadas += Number(d.qtdContada) || 0;
      totalUnidadesBipadasBrutas += Number(d.qtdBipadaBruta !== undefined ? d.qtdBipadaBruta : d.qtdContada) || 0;
      if (d.possuiAjusteManual || d.possuiEstorno || (Number(d.deltaAjustes) || 0) !== 0) {
        totalProdutosAjustados++;
      }

      const difValCentavos = paraCentavos(d.difValor);
      const difAbsCentavos = Math.abs(difValCentavos);

      if (d.status !== 'NAO_CADASTRADO') {
        totalCadastrados++;
        if (d.status === 'OK') corretos++;
        if ((Number(d.qtdContada) || 0) > 0) skusInventariados++;
        totalUnidadesEstoque += Number(d.qtdEstoque) || 0;
        valorTotalEstoqueCentavos += paraCentavos((Number(d.qtdEstoque) || 0) * (Number(d.custoUnitario) || 0));
        valorTotalContadoCentavos += paraCentavos((Number(d.qtdContada) || 0) * (Number(d.custoUnitario) || 0));
        totalDivergenciaAbsCentavos += difAbsCentavos;
      }

      if (d.status === 'FALTA' || d.status === 'NAO_CONTADO') {
        if (d.status === 'FALTA') qtdFaltaParcial++;
        else qtdNaoContado++;
        totalFaltaUn += d.difQtd;
        totalFaltaCentavos += difValCentavos;
      } else if (d.status === 'SOBRA' || d.status === 'NAO_CADASTRADO') {
        if (d.status === 'SOBRA') qtdSobraCadastro++;
        else qtdNaoCadastrado++;
        totalSobraUn += d.difQtd;
        totalSobraCentavos += difValCentavos;
      }

      if (d.curvaAbc === 'A') {
        qtdA++;
        valACentavos += difAbsCentavos;
      } else if (d.curvaAbc === 'B') {
        qtdB++;
        valBCentavos += difAbsCentavos;
      } else if (d.curvaAbc === 'C') {
        qtdC++;
        valCCentavos += difAbsCentavos;
      }
    }

    const totalFaltaVal = arredondarCentavos(totalFaltaCentavos / 100);
    const totalSobraVal = arredondarCentavos(totalSobraCentavos / 100);
    const valorTotalEstoque = arredondarCentavos(valorTotalEstoqueCentavos / 100);
    const valorTotalContado = arredondarCentavos(valorTotalContadoCentavos / 100);
    const totalDivergenciaAbsVal = arredondarCentavos(totalDivergenciaAbsCentavos / 100);
    const saldoUn = totalFaltaUn + totalSobraUn;
    const saldoVal = arredondarCentavos((totalFaltaCentavos + totalSobraCentavos) / 100);
    const acuraciaPct = totalCadastrados > 0 ? ((corretos / totalCadastrados) * 100).toFixed(1) : '0.0';
    const progressoPct = totalCadastrados > 0
      ? Math.min(100, (skusInventariados / totalCadastrados) * 100).toFixed(1)
      : '0.0';
    const qtdFaltasTotal = qtdFaltaParcial + qtdNaoContado;
    const qtdSobrasTotal = qtdSobraCadastro + qtdNaoCadastrado;
    const totalDivergentesCadastrados = qtdFaltasTotal + qtdSobraCadastro;

    let acuracidadeFinanceiraNum = 0;
    if (valorTotalEstoque > 0) {
      acuracidadeFinanceiraNum = Math.max(0, (1 - (totalDivergenciaAbsVal / valorTotalEstoque)) * 100);
    } else if (totalCadastrados > 0 && totalDivergenciaAbsVal === 0 && totalDivergentesCadastrados === 0) {
      acuracidadeFinanceiraNum = 100;
    }
    const acuracidadeFinanceiraPct = acuracidadeFinanceiraNum.toFixed(1);

    return {
      totalCadastrados,
      corretos,
      skusInventariados,
      progressoPct,
      totalUnidadesEstoque,
      totalUnidadesContadas,
      totalUnidadesBipadasBrutas,
      totalProdutosAjustados,
      acuraciaPct,
      valorTotalEstoque,
      valorTotalContado,
      totalDivergenciaAbsVal,
      acuracidadeFinanceiraPct,
      qtdFaltaParcial,
      qtdNaoContado,
      qtdFaltasTotal,
      totalFaltaUn,
      totalFaltaVal,
      qtdSobraCadastro,
      qtdNaoCadastrado,
      qtdSobrasTotal,
      totalSobraUn,
      totalSobraVal,
      saldoUn,
      saldoVal,
      totalDivergentes: qtdFaltasTotal + qtdSobrasTotal,
      qtdA, valA: arredondarCentavos(valACentavos / 100),
      qtdB, valB: arredondarCentavos(valBCentavos / 100),
      qtdC, valC: arredondarCentavos(valCCentavos / 100)
    };
  }

  /* Extrai data YYYY-MM-DD de um timestamp ISO ou string YYYY-MM-DD */
  function extrairDataIso(valor) {
    if (!valor) return '';
    const str = String(valor).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    const dt = new Date(str);
    if (Number.isNaN(dt.getTime())) {
      const m = str.match(/^(\d{4}-\d{2}-\d{2})/);
      return m ? m[1] : '';
    }
    return dt.toLocaleDateString('sv-SE');
  }

  /* Filtra bipagens por intervalo de datas [dataInicio, dataFim] (formato YYYY-MM-DD) */
  function filtrarBipagensPorPeriodo(bipagens, dataInicio, dataFim, dataFallbackInv = '') {
    if (!dataInicio && !dataFim) return bipagens;
    return bipagens.filter(b => {
      const dataRef = extrairDataIso(b.dataHora) || extrairDataIso(dataFallbackInv);
      if (!dataRef) return false;
      if (dataInicio && dataRef < dataInicio) return false;
      if (dataFim && dataRef > dataFim) return false;
      return true;
    });
  }

  /* Filtra itens já cruzados por categoria e status (recalculando Curva ABC apenas se houver recorte) */
  function filtrarItensDashboard(dados, { categoria = 'TODAS', status = 'TODOS' } = {}) {
    const temFiltroCategoria = Boolean(categoria && categoria !== 'TODAS');
    const temFiltroStatus = Boolean(status && status !== 'TODOS');

    if (!temFiltroCategoria && !temFiltroStatus) {
      return dados;
    }

    const filtrados = [];
    for (let i = 0; i < dados.length; i++) {
      const item = dados[i];
      if (temFiltroCategoria && item.categoria !== categoria) continue;
      if (temFiltroStatus) {
        if (status === 'DIVERGENTES') {
          if (item.status === 'OK') continue;
        } else if (item.status !== status) {
          continue;
        }
      }
      filtrados.push({ ...item });
    }

    return aplicarCurvaAbc(filtrados);
  }

  /* Gera todas as agregações do Dashboard Executivo reutilizando calcularResumo(dados) */
  function calcularAgregacoesDashboard(dados) {
    const resumo = calcularResumo(dados);
    const totalItensEscopo = dados.length;

    // 1. Distribuição de itens (Corretos, Faltantes e Excedentes)
    const distribuicaoItens = {
      total: totalItensEscopo,
      corretos: resumo.corretos,
      faltantes: resumo.qtdFaltasTotal,
      faltasParciais: resumo.qtdFaltaParcial,
      naoContados: resumo.qtdNaoContado,
      excedentes: resumo.qtdSobrasTotal,
      sobrasCadastradas: resumo.qtdSobraCadastro,
      avulsos: resumo.qtdNaoCadastrado
    };

    // 2. Impacto financeiro de faltas vs sobras
    const impactoFinanceiro = {
      faltaAbsVal: Math.abs(resumo.totalFaltaVal),
      faltaVal: resumo.totalFaltaVal,
      faltaUn: resumo.totalFaltaUn,
      faltaItens: resumo.qtdFaltasTotal,
      sobraAbsVal: Math.abs(resumo.totalSobraVal),
      sobraVal: resumo.totalSobraVal,
      sobraUn: resumo.totalSobraUn,
      sobraItens: resumo.qtdSobrasTotal,
      saldoVal: resumo.saldoVal,
      saldoUn: resumo.saldoUn
    };

    // 3. Top 10 produtos com maior impacto financeiro absoluto
    const topImpacto = dados
      .filter(d => d.status !== 'OK' && Math.abs(d.difValor) > 0)
      .sort((a, b) => {
        const diff = Math.abs(b.difValor) - Math.abs(a.difValor);
        if (diff !== 0) return diff;
        const diffQtd = Math.abs(b.difQtd) - Math.abs(a.difQtd);
        if (diffQtd !== 0) return diffQtd;
        return String(a.codigo).localeCompare(String(b.codigo));
      })
      .slice(0, 10)
      .map(d => ({
        codigo: d.codigo,
        ean: d.ean,
        descricao: d.descricao,
        categoria: d.categoria,
        status: d.status,
        curvaAbc: d.curvaAbc,
        difQtd: d.difQtd,
        difValor: d.difValor,
        impactoAbs: Math.abs(d.difValor)
      }));

    // 4. Curva ABC das divergências
    const totalImpactoAbc = arredondarCentavos(resumo.valA + resumo.valB + resumo.valC);
    const pctA = totalImpactoAbc > 0 ? (resumo.valA / totalImpactoAbc) * 100 : 0;
    const pctB = totalImpactoAbc > 0 ? (resumo.valB / totalImpactoAbc) * 100 : 0;
    const pctC = totalImpactoAbc > 0 ? (resumo.valC / totalImpactoAbc) * 100 : 0;
    const semImpactoQtd = dados.filter(d => d.status !== 'OK' && d.curvaAbc === '-').length;

    const curvaAbc = {
      totalImpacto: totalImpactoAbc,
      semImpactoQtd,
      classes: [
        { classe: 'A', qtd: resumo.qtdA, valor: resumo.valA, pct: pctA, pctAcumulado: pctA },
        { classe: 'B', qtd: resumo.qtdB, valor: resumo.valB, pct: pctB, pctAcumulado: Math.min(100, pctA + pctB) },
        { classe: 'C', qtd: resumo.qtdC, valor: resumo.valC, pct: pctC, pctAcumulado: totalImpactoAbc > 0 ? 100 : 0 }
      ]
    };

    // 5. Distribuição de divergências por categoria (quando houver dados disponíveis)
    const mapaCategorias = new Map();
    for (let i = 0; i < dados.length; i++) {
      const d = dados[i];
      if (d.status === 'OK') continue;
      const catBruta = String(d.categoria ?? '').trim();
      if (!catBruta || catBruta === '-') continue;

      let reg = mapaCategorias.get(catBruta);
      if (!reg) {
        reg = {
          categoria: catBruta,
          qtdDivergentes: 0,
          qtdFaltas: 0,
          qtdSobras: 0,
          impactoAbs: 0,
          faltaAbsVal: 0,
          sobraAbsVal: 0,
          saldoVal: 0
        };
        mapaCategorias.set(catBruta, reg);
      }

      reg.qtdDivergentes++;
      if (d.status === 'FALTA' || d.status === 'NAO_CONTADO') {
        reg.qtdFaltas++;
        reg.faltaAbsVal += Math.abs(d.difValor);
      } else {
        reg.qtdSobras++;
        reg.sobraAbsVal += Math.abs(d.difValor);
      }
      reg.impactoAbs += Math.abs(d.difValor);
      reg.saldoVal += d.difValor;
    }

    const porCategoria = [...mapaCategorias.values()]
      .map(c => ({
        ...c,
        impactoAbs: arredondarCentavos(c.impactoAbs),
        faltaAbsVal: arredondarCentavos(c.faltaAbsVal),
        sobraAbsVal: arredondarCentavos(c.sobraAbsVal),
        saldoVal: arredondarCentavos(c.saldoVal)
      }))
      .sort((a, b) => (b.impactoAbs - a.impactoAbs) || (b.qtdDivergentes - a.qtdDivergentes) || a.categoria.localeCompare(b.categoria));

    return {
      resumo,
      distribuicaoItens,
      impactoFinanceiro,
      topImpacto,
      curvaAbc,
      porCategoria
    };
  }

  /* Carrega a análise e atualiza métricas e interface */
  async function carregarAnalise(manual = false) {
    if (!inventarioAtivo) return;

    $('#info-registros-analise').textContent = 'Processando cruzamento de dados...';
    await new Promise(r => setTimeout(r, 10));

    dadosCompletos = await cruzarProdutosContagens(inventarioAtivo.id);

    atualizarCardsResumo();
    aplicarFiltros();

    if (manual) toast('Análise recalculada com sucesso.');
  }

  /* 4b. Atualiza os cards de resumo e Curva ABC */
  function atualizarCardsResumo() {
    const r = calcularResumo(dadosCompletos);

    $('#card-acuracia').textContent = `SKU: ${r.acuraciaPct.replace('.', ',')}% | Financeira: ${r.acuracidadeFinanceiraPct.replace('.', ',')}%`;
    $('#card-acuracia-detalhe').textContent = `${fmtNum(r.corretos)} de ${fmtNum(r.totalCadastrados)} itens corretos`;

    $('#card-faltas-qtd').textContent = `${fmtNum(r.qtdFaltasTotal)} itens (${fmtNum(r.qtdFaltaParcial)} parcial + ${fmtNum(r.qtdNaoContado)} zero)`;
    $('#card-faltas-val').textContent = `${fmtNum(r.totalFaltaUn)} un | ${fmtMoeda(r.totalFaltaVal)}`;

    $('#card-sobras-qtd').textContent = `${fmtNum(r.qtdSobrasTotal)} itens (${fmtNum(r.qtdSobraCadastro)} cad. + ${fmtNum(r.qtdNaoCadastrado)} avulso)`;
    $('#card-sobras-val').textContent = `+${fmtNum(r.totalSobraUn)} un | +${fmtMoeda(r.totalSobraVal)}`;

    const sinalUn = r.saldoUn > 0 ? '+' : '';
    $('#card-saldo-un').textContent = `${sinalUn}${fmtNum(r.saldoUn)} un`;
    $('#card-saldo-val').textContent = fmtMoeda(r.saldoVal);

    $('#abc-qtd-a').textContent = fmtNum(r.qtdA);
    $('#abc-val-a').textContent = fmtMoeda(r.valA);
    $('#abc-qtd-b').textContent = fmtNum(r.qtdB);
    $('#abc-val-b').textContent = fmtMoeda(r.valB);
    $('#abc-qtd-c').textContent = fmtNum(r.qtdC);
    $('#abc-val-c').textContent = fmtMoeda(r.valC);
  }

  /* Aplica os filtros e busca sobre os dados */
  function aplicarFiltros() {
    const termo = $('#filtro-busca').value.toLowerCase().trim();
    const statusFiltro = $('#filtro-status').value;
    const abcFiltro = $('#filtro-abc').value;

    dadosFiltrados = dadosCompletos.filter(item => {
      if (statusFiltro === 'DIVERGENTES') {
        if (item.status === 'OK') return false;
      } else if (statusFiltro !== 'TODOS') {
        if (item.status !== statusFiltro) return false;
      }

      if (abcFiltro !== 'TODAS') {
        if (item.curvaAbc !== abcFiltro) return false;
      }

      if (termo) {
        const textoLinha = `${item.codigo} ${item.ean} ${item.descricao} ${item.categoria} ${item.localizacao}`.toLowerCase();
        if (!textoLinha.includes(termo)) return false;
      }

      return true;
    });

    ordenarDados();
    paginaAtual = 1;
    renderizarTabela();
  }

  /* Ordenação dinâmica */
  function ordenarDados() {
    dadosFiltrados.sort((a, b) => {
      const valA = a[colunaOrdenacao];
      const valB = b[colunaOrdenacao];

      if (typeof valA === 'string') {
        return direcaoOrdenacao === 'asc'
          ? valA.localeCompare(String(valB))
          : String(valB).localeCompare(valA);
      }
      return direcaoOrdenacao === 'asc' ? (valA - valB) : (valB - valA);
    });

    $$('#tabela-divergencias th.th-ordenavel').forEach(th => {
      const campo = th.dataset.ordem;
      const textoBase = th.textContent.replace(/[▲▼]/g, '').trim();
      if (campo === colunaOrdenacao) {
        th.textContent = `${textoBase} ${direcaoOrdenacao === 'asc' ? '▲' : '▼'}`;
      } else {
        th.textContent = textoBase;
      }
    });
  }

  /* Renderiza a tabela paginada com destaque de limites configuráveis */
  function renderizarTabela() {
    const tbody = $('#tbody-divergencias');
    const totalItens = dadosFiltrados.length;
    const totalPaginas = Math.ceil(totalItens / ITENS_POR_PAGINA) || 1;

    paginaAtual = Math.min(Math.max(1, paginaAtual), totalPaginas);

    const inicio = (paginaAtual - 1) * ITENS_POR_PAGINA;
    const fim = Math.min(inicio + ITENS_POR_PAGINA, totalItens);
    const itensPagina = dadosFiltrados.slice(inicio, fim);

    $('#info-registros-analise').textContent = `Mostrando ${fmtNum(itensPagina.length)} de ${fmtNum(totalItens)} registros`;
    $('#paginacao-info').textContent = `Página ${paginaAtual} de ${totalPaginas}`;
    $('#btn-pag-ant').disabled = paginaAtual <= 1;
    $('#btn-pag-prox').disabled = paginaAtual >= totalPaginas;

    if (itensPagina.length === 0) {
      tbody.innerHTML = '<tr><td colspan="13" style="text-align:center" class="muted">Nenhum item encontrado com os filtros selecionados.</td></tr>';
      return;
    }

    const rawLimVal = ($('#limite-destaque-val').value ?? '').trim();
    const rawLimQtd = ($('#limite-destaque-qtd').value ?? '').trim();
    const limVal = rawLimVal !== '' ? parseFloat(rawLimVal) : 0;
    const limQtd = rawLimQtd !== '' ? parseInt(rawLimQtd, 10) : 0;
    const usaLimVal = Number.isFinite(limVal) && limVal > 0;
    const usaLimQtd = Number.isFinite(limQtd) && limQtd > 0;

    const labelStatus = {
      OK: 'OK',
      FALTA: 'Falta',
      SOBRA: 'Sobra',
      NAO_CONTADO: 'Não Contado',
      NAO_CADASTRADO: 'Não Cadastrado'
    };

    tbody.innerHTML = itensPagina.map(item => {
      const destacaPorVal = usaLimVal && Math.abs(item.difValor) > limVal;
      const destacaPorQtd = usaLimQtd && Math.abs(item.difQtd) > limQtd;
      const temDestaque = item.status !== 'OK' && (destacaPorVal || destacaPorQtd);
      const classeDestaque = temDestaque ? 'class="linha-destaque"' : '';

      const corQtd = item.difQtd < 0 ? 'color:var(--err)' : (item.difQtd > 0 ? 'color:var(--pri)' : 'color:var(--ok)');
      const corVal = item.difValor < 0 ? 'color:var(--err)' : (item.difValor > 0 ? 'color:var(--pri)' : 'color:var(--ok)');
      const sinalQtd = item.difQtd > 0 ? '+' : '';
      const sinalPct = item.difPct > 0 ? '+' : '';

      const badgeAbc = item.curvaAbc !== '-'
        ? `<span class="badge-abc ${esc(item.curvaAbc)}">${esc(item.curvaAbc)}</span>`
        : '<span class="muted">-</span>';

      return `
        <tr ${classeDestaque}>
          <td><code>${esc(item.codigo)}</code></td>
          <td><code>${esc(item.ean)}</code></td>
          <td><strong>${esc(item.descricao)}</strong></td>
          <td>${esc(item.categoria)}</td>
          <td>${esc(item.localizacao)}</td>
          <td style="text-align:right">${fmtNum(item.qtdEstoque)}</td>
          <td style="text-align:right"><strong>${fmtNum(item.qtdContada)}</strong></td>
          <td style="text-align:right; font-weight:700; ${corQtd}">${sinalQtd}${fmtNum(item.difQtd)}</td>
          <td style="text-align:right; font-weight:700; ${corVal}">${fmtMoeda(item.difValor)}</td>
          <td style="text-align:right; ${corQtd}">${sinalPct}${item.difPct.toFixed(1)}%</td>
          <td style="text-align:center"><span class="badge-status ${esc(item.status)}">${esc(labelStatus[item.status] || item.status)}</span></td>
          <td style="text-align:center">${badgeAbc}</td>
          <td style="text-align:center">
            <button type="button" class="btn btn-sm" data-acao="ver-historico"
              data-ean="${esc(item.ean)}" data-codigo="${esc(item.codigo)}" data-desc="${esc(item.descricao)}"
              title="Consultar quem contou e histórico deste produto" style="padding:3px 8px; font-size:12px;">🕵️</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  /* 6. Exportação de Relatórios (Excel e Impressão/PDF) batendo 100% com a tela de Divergências */
  async function exportarRelatorio(tipo, formato = 'xlsx') {
    const ativo = await App.obterAtivo();
    if (!ativo) {
      toast('Selecione um inventário ativo primeiro.', true);
      return;
    }

    const todos = await cruzarProdutosContagens(ativo.id);
    const resumo = calcularResumo(todos);

    let filtrados = [];
    let tituloRelatorio = '';
    let sufixoArquivo = '';

    switch (tipo) {
      case 'divergencias':
        filtrados = todos.filter(d => d.status !== 'OK');
        tituloRelatorio = 'Relatório Geral de Divergências';
        sufixoArquivo = 'divergencias';
        break;
      case 'faltas':
        filtrados = todos.filter(d => d.status === 'FALTA' || d.status === 'NAO_CONTADO');
        tituloRelatorio = 'Relatório de Faltas e Não Contados';
        sufixoArquivo = 'faltas';
        break;
      case 'sobras':
        filtrados = todos.filter(d => d.status === 'SOBRA' || d.status === 'NAO_CADASTRADO');
        tituloRelatorio = 'Relatório de Sobras e Não Cadastrados';
        sufixoArquivo = 'sobras';
        break;
      case 'abc':
        filtrados = todos.filter(d => d.status !== 'OK').sort((a, b) => Math.abs(b.difValor) - Math.abs(a.difValor));
        tituloRelatorio = 'Relatório Curva ABC de Impacto Financeiro';
        sufixoArquivo = 'curva_abc';
        break;
      case 'completo':
      default:
        filtrados = todos;
        tituloRelatorio = 'Espelho Completo do Inventário';
        sufixoArquivo = 'espelho_completo';
        break;
    }

    if (formato === 'print') {
      imprimirRelatorio(ativo, tituloRelatorio, resumo, filtrados);
      return;
    }

    // Exportação Excel (.xlsx) preservando EAN e Código como TEXTO ('s' / '@')
    const cabecalhos = [
      'Código Interno', 'EAN', 'Descrição', 'Categoria', 'Localização',
      'Qtd Estoque', 'Qtd Contada', 'Dif (Un)', 'Custo Unitário (R$)', 'Dif (R$)', 'Dif (%)', 'Status', 'Curva ABC'
    ];

    const linhas = [cabecalhos];
    for (let i = 0; i < filtrados.length; i++) {
      const d = filtrados[i];
      linhas.push([
        sanitizarCelulaExcel(d.codigo),
        sanitizarCelulaExcel(d.ean),
        sanitizarCelulaExcel(d.descricao),
        sanitizarCelulaExcel(d.categoria),
        sanitizarCelulaExcel(d.localizacao),
        d.qtdEstoque,
        d.qtdContada,
        d.difQtd,
        d.custoUnitario,
        d.difValor,
        Number(d.difPct.toFixed(2)),
        String(d.status ?? ''),
        String(d.curvaAbc ?? '')
      ]);
    }

    const wsDados = XLSX.utils.aoa_to_sheet(linhas);

    // Garante formatação TEXTO ('s' / '@') para as colunas de texto (impedindo avaliação de fórmula sem apóstrofe literal)
    const colunasTexto = [0, 1, 2, 3, 4, 11, 12];
    const range = XLSX.utils.decode_range(wsDados['!ref']);
    for (let R = 1; R <= range.e.r; ++R) {
      for (let c = 0; c < colunasTexto.length; c++) {
        const C = colunasTexto[c];
        const cel = wsDados[XLSX.utils.encode_cell({ r: R, c: C })];
        if (cel) {
          cel.t = 's';
          cel.z = '@';
        }
      }
    }

    wsDados['!cols'] = [
      { wch: 16 }, { wch: 18 }, { wch: 44 }, { wch: 18 }, { wch: 14 },
      { wch: 13 }, { wch: 13 }, { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 11 }, { wch: 16 }, { wch: 10 }
    ];

    // Aba de Resumo Executivo que bate exatamente com os cards da tela de Divergências
    const linhasResumo = [
      ['RESUMO EXECUTIVO DO INVENTÁRIO'],
      ['Inventário', sanitizarCelulaExcel(ativo.nome)],
      ['Data', UI.formatarData(ativo.data)],
      ['Status', ativo.status === 'aberto' ? 'Aberto' : 'Encerrado'],
      [],
      ['INDICADOR', 'QUANTIDADE / VALOR'],
      ['Total de Produtos Cadastrados', resumo.totalCadastrados],
      ['Itens Corretos (OK)', resumo.corretos],
      ['Acuracidade do Estoque — SKU (%)', `${resumo.acuraciaPct}%`],
      ['Valor Total do Estoque (R$)', resumo.valorTotalEstoque],
      ['Valor Total Contado (R$)', resumo.valorTotalContado],
      ['Unidades Bipadas Originais', resumo.totalUnidadesBipadasBrutas],
      ['Unidades Efetivas Contadas', resumo.totalUnidadesContadas],
      ['Produtos Ajustados / Estornados', resumo.totalProdutosAjustados],
      ['Divergência Absoluta Cadastrados (R$)', resumo.totalDivergenciaAbsVal],
      ['Acuracidade Financeira (%)', `${resumo.acuracidadeFinanceiraPct}%`],
      ['Total de Divergências (Itens)', resumo.totalDivergentes],
      ['Itens com Falta Parcial', resumo.qtdFaltaParcial],
      ['Itens Não Contados (Zero)', resumo.qtdNaoContado],
      ['Total Faltas (Itens)', resumo.qtdFaltasTotal],
      ['Total Faltas (Unidades)', resumo.totalFaltaUn],
      ['Total Faltas (R$)', resumo.totalFaltaVal],
      ['Itens com Sobra Cadastrada', resumo.qtdSobraCadastro],
      ['Itens Não Cadastrados (Avulsos)', resumo.qtdNaoCadastrado],
      ['Total Sobras (Itens)', resumo.qtdSobrasTotal],
      ['Total Sobras (Unidades)', resumo.totalSobraUn],
      ['Total Sobras (R$)', resumo.totalSobraVal],
      ['Saldo Líquido (Unidades)', resumo.saldoUn],
      ['Saldo Líquido (R$)', resumo.saldoVal],
      [],
      ['CURVA ABC (IMPACTO FINANCEIRO)', 'ITENS', 'IMPACTO ABSOLUTO (R$)'],
      ['Classe A (80%)', resumo.qtdA, resumo.valA],
      ['Classe B (15%)', resumo.qtdB, resumo.valB],
      ['Classe C (5%)', resumo.qtdC, resumo.valC]
    ];
    const wsResumo = XLSX.utils.aoa_to_sheet(linhasResumo);
    const celNomeInv = wsResumo['B2'];
    if (celNomeInv) {
      celNomeInv.t = 's';
      celNomeInv.z = '@';
    }
    wsResumo['!cols'] = [{ wch: 34 }, { wch: 22 }, { wch: 24 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsDados, 'Itens');
    XLSX.utils.book_append_sheet(wb, wsResumo, 'Resumo');

    const nomeLimpo = ativo.nome.replace(/[^a-zA-Z0-9_-]/g, '_');
    XLSX.writeFile(wb, `relatorio_${sufixoArquivo}_${nomeLimpo}.xlsx`);
    toast(`${tituloRelatorio} exportado (${fmtNum(filtrados.length)} itens).`);
  }

  /* Impressão / PDF limpo */
  function imprimirRelatorio(ativo, titulo, resumo, itens) {
    const limitePrint = itens.slice(0, 1000);
    const win = window.open('', '_blank');
    if (!win) {
      toast('Permita pop-ups no navegador para gerar a visualização de impressão/PDF.', true);
      return;
    }

    const linhasHtml = limitePrint.map(d => `
      <tr>
        <td>${esc(d.codigo)}</td>
        <td>${esc(d.ean)}</td>
        <td>${esc(d.descricao)}</td>
        <td>${esc(d.localizacao)}</td>
        <td style="text-align:right">${fmtNum(d.qtdEstoque)}</td>
        <td style="text-align:right">${fmtNum(d.qtdContada)}</td>
        <td style="text-align:right">${d.difQtd > 0 ? '+' : ''}${fmtNum(d.difQtd)}</td>
        <td style="text-align:right">${fmtMoeda(d.difValor)}</td>
        <td>${esc(d.status)}</td>
        <td style="text-align:center">${esc(d.curvaAbc)}</td>
      </tr>
    `).join('');

    win.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
      <title>${esc(titulo)} - ${esc(ativo.nome)}</title>
      <style>
        body { font-family: system-ui, sans-serif; font-size: 12px; color: #111; margin: 20px; }
        h1 { margin: 0 0 4px; font-size: 18px; }
        .resumo { display: flex; gap: 16px; margin: 12px 0; padding: 10px; background: #f3f5f9; border: 1px solid #ccc; }
        table { width: 100%; border-collapse: collapse; margin-top: 10px; }
        th, td { border: 1px solid #ccc; padding: 5px 8px; text-align: left; }
        th { background: #eee; }
      </style></head><body>
      <h1>${esc(titulo)}</h1>
      <div>Inventário: <strong>${esc(ativo.nome)}</strong> | Data: ${UI.formatarData(ativo.data)} | Status: ${esc(ativo.status.toUpperCase())}</div>
      <div class="resumo">
        <div><strong>Acuracidade SKU:</strong> ${resumo.acuraciaPct.replace('.', ',')}% (${fmtNum(resumo.corretos)}/${fmtNum(resumo.totalCadastrados)})</div>
        <div><strong>Acuracidade Financeira:</strong> ${resumo.acuracidadeFinanceiraPct.replace('.', ',')}%</div>
        <div><strong>Faltas:</strong> ${fmtNum(resumo.qtdFaltasTotal)} itens (${fmtMoeda(resumo.totalFaltaVal)})</div>
        <div><strong>Sobras:</strong> ${fmtNum(resumo.qtdSobrasTotal)} itens (+${fmtMoeda(resumo.totalSobraVal)})</div>
        <div><strong>Saldo:</strong> ${fmtMoeda(resumo.saldoVal)}</div>
      </div>
      <table>
        <thead><tr><th>Código</th><th>EAN</th><th>Descrição</th><th>Local</th><th>Estoque</th><th>Contado</th><th>Dif Un</th><th>Dif R$</th><th>Status</th><th>ABC</th></tr></thead>
        <tbody>${linhasHtml}</tbody>
      </table>
      ${itens.length > 1000 ? `<p><em>Exibindo os primeiros 1.000 de ${fmtNum(itens.length)} itens. Use a exportação Excel (.xlsx) para a lista integral.</em></p>` : ''}
      <script>window.onload = () => window.print();<\/script>
      </body></html>`);
    win.document.close();
  }

  return {
    inicializar,
    aoAbrirTela,
    aoAbrirTelaRelatorios,
    calcularQuantidadesEfetivas,
    cruzarProdutosContagens,
    cruzarDados,
    classificarStatus,
    aplicarCurvaAbc,
    calcularResumo,
    extrairDataIso,
    filtrarBipagensPorPeriodo,
    filtrarItensDashboard,
    calcularAgregacoesDashboard,
    carregarAnalise,
    exportarRelatorio
  };
})();

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    Analise.inicializar();
    UI.aoMudarTela((tela) => {
      if (tela === 'divergencias') {
        Analise.aoAbrirTela();
      } else if (tela === 'relatorios') {
        Analise.aoAbrirTelaRelatorios();
      }
    });
  });
}

if (typeof module !== 'undefined') {
  module.exports = {
    ...Analise,
    calcularQuantidadesEfetivas: Analise.calcularQuantidadesEfetivas,
    cruzarProdutosContagens: Analise.cruzarProdutosContagens,
    cruzarDados: Analise.cruzarDados,
    classificarStatus: Analise.classificarStatus,
    aplicarCurvaAbc: Analise.aplicarCurvaAbc,
    calcularResumo: Analise.calcularResumo,
    extrairDataIso: Analise.extrairDataIso,
    filtrarBipagensPorPeriodo: Analise.filtrarBipagensPorPeriodo,
    filtrarItensDashboard: Analise.filtrarItensDashboard,
    calcularAgregacoesDashboard: Analise.calcularAgregacoesDashboard
  };
}
