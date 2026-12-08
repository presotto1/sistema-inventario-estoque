/* Módulo de Relatórios Executivos e Gerenciais (PDF A4 + Excel Multi-Abas). Expõe o objeto global Relatorios. */
const Relatorios = (() => {
  const _UI = typeof UI !== 'undefined' ? UI : require('./ui.js');
  const _Analise = () => (typeof Analise !== 'undefined' ? Analise : require('./analise.js'));
  const _Comparativo = () => (typeof Comparativo !== 'undefined' ? Comparativo : require('./comparativo.js'));
  const _Enderecos = () => (typeof Enderecos !== 'undefined' ? Enderecos : require('./enderecos.js'));
  const _DB = (dbRef) => dbRef || (typeof DB !== 'undefined' ? DB : null);

  const { $, $$, esc, toast, fmtNum, fmtMoeda, formatarData, sanitizarCelulaExcel, arredondarCentavos } = _UI;

  const SECOES_PADRAO = {
    executivo: true,
    gerencial: true,
    graficos: true,
    rankings: true,
    recorrentes: true,
    semLocalizacao: true,
    enderecos: true,
    tabelaDetalhada: true
  };

  const estado = {
    responsavel: '',
    dataDe: '',
    dataAte: '',
    categoria: 'TODAS',
    status: 'TODOS',
    curvaAbc: 'TODAS',
    secoes: { ...SECOES_PADRAO },
    eventosLigados: false
  };

  let ultimoModeloRelatorio = null;

  /* ------------------------------------------------------------------
     1. Funções Puras de Consolidação e Cálculo (100% Fiel aos Dados Reais)
     ------------------------------------------------------------------ */

  function arred2(n) {
    return arredondarCentavos(n);
  }

  function fmtPct(num) {
    return `${(Number(num) || 0).toFixed(1).replace('.', ',')}%`;
  }

  function filtrarItensRelatorio(itens = [], filtros = {}) {
    const AnaliseMod = _Analise();
    const base = AnaliseMod.filtrarItensDashboard(itens, {
      categoria: filtros.categoria || 'TODAS',
      status: filtros.status || 'TODOS'
    });
    const abc = filtros.curvaAbc || 'TODAS';
    if (!abc || abc === 'TODAS') return base;
    return base.filter(it => it.curvaAbc === abc);
  }

  function extrairOperadoresAtuantes(bipagens = []) {
    const nomes = new Set();
    for (let i = 0; i < bipagens.length; i++) {
      const reg = bipagens[i];
      const op = String(reg.operadorExibicao || reg.operador || reg.operadorNome || '').trim();
      if (op && op !== '-' && op !== 'Padrão' && op !== '(Sem identificação)') {
        nomes.add(op);
      }
    }
    return [...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }

  function descreverFiltrosAtivos(filtros = {}) {
    const partes = [];
    if (filtros.dataDe || filtros.dataAte) {
      partes.push(`Período de leituras: ${filtros.dataDe ? formatarData(filtros.dataDe) : 'Início'} até ${filtros.dataAte ? formatarData(filtros.dataAte) : 'Hoje'}`);
    }
    if (filtros.categoria && filtros.categoria !== 'TODAS') {
      partes.push(`Categoria: ${filtros.categoria}`);
    }
    if (filtros.status && filtros.status !== 'TODOS') {
      partes.push(`Status: ${filtros.status}`);
    }
    if (filtros.curvaAbc && filtros.curvaAbc !== 'TODAS') {
      partes.push(`Curva ABC: Classe ${filtros.curvaAbc}`);
    }
    return partes.length > 0 ? partes.join(' | ') : 'Sem filtros restritivos (visão integral do inventário)';
  }

  /* Monta estrutura analítica completa do relatório a partir de dados reais (nunca altera registros originais) */
  function montarDadosRelatorioGerencial({
    inventario,
    produtos = [],
    bipagens = [],
    ajustes = [],
    filtros = {},
    responsavel = '',
    secoes = SECOES_PADRAO,
    snapshotsHistoricoFinalizados = [],
    enderecos = [],
    vinculosEndereco = [],
    escopoEnderecos = []
  } = {}) {
    if (!inventario) {
      throw new Error('Inventário não informado para geração do relatório.');
    }

    const AnaliseMod = _Analise();
    const ComparativoMod = _Comparativo();
    const EnderecosMod = _Enderecos();

    const filtrosNorm = {
      dataDe: filtros.dataDe || '',
      dataAte: filtros.dataAte || '',
      categoria: filtros.categoria || 'TODAS',
      status: filtros.status || 'TODOS',
      curvaAbc: filtros.curvaAbc || 'TODAS'
    };

    const secoesNorm = { ...SECOES_PADRAO, ...(secoes || {}) };

    // 1. Filtra bipagens e ajustes por período (quando aplicado, com fallback para a data do inventário em leituras legadas) e cruza dados com a fórmula oficial
    const bipagensFiltradas = AnaliseMod.filtrarBipagensPorPeriodo(bipagens, filtrosNorm.dataDe, filtrosNorm.dataAte, inventario.data);
    const ajustesFiltrados = AnaliseMod.filtrarBipagensPorPeriodo(ajustes, filtrosNorm.dataDe, filtrosNorm.dataAte, inventario.data);
    const itensCompletos = AnaliseMod.cruzarDados(produtos, bipagensFiltradas, ajustesFiltrados);
    const itensFiltrados = filtrarItensRelatorio(itensCompletos, filtrosNorm);
    const resumo = AnaliseMod.calcularResumo(itensFiltrados);
    const agregacoes = AnaliseMod.calcularAgregacoesDashboard(itensFiltrados);

    // 2. Percentuais objetivos de faltas e sobras (sobre SKUs cadastrados e sobre patrimônio)
    const pctFaltasSkus = resumo.totalCadastrados > 0
      ? arred2((resumo.qtdFaltasTotal / resumo.totalCadastrados) * 100)
      : 0;
    const pctSobrasSkus = resumo.totalCadastrados > 0
      ? arred2((resumo.qtdSobraCadastro / resumo.totalCadastrados) * 100)
      : 0;
    const pctFaltasValor = resumo.valorTotalEstoque > 0
      ? arred2((Math.abs(resumo.totalFaltaVal) / resumo.valorTotalEstoque) * 100)
      : 0;
    const pctSobrasValor = resumo.valorTotalEstoque > 0
      ? arred2((Math.abs(resumo.totalSobraVal) / resumo.valorTotalEstoque) * 100)
      : 0;

    // 3. Responsável (informado pelo usuário ou derivado dos operadores reais das bipagens e ajustes/estornos)
    const operadoresAtuantes = extrairOperadoresAtuantes([...bipagensFiltradas, ...ajustesFiltrados]);
    const responsavelFinal = String(responsavel || '').trim() ||
      (operadoresAtuantes.length > 0 ? operadoresAtuantes.slice(0, 4).join(', ') + (operadoresAtuantes.length > 4 ? ` (+${operadoresAtuantes.length - 4})` : '') : 'Não informado');

    // 4. Rankings de Divergências (somente itens reais presentes no escopo filtrado)
    const divergentes = itensFiltrados.filter(it => it.status !== 'OK');

    const rankingMaiorImpacto = [...divergentes]
      .filter(it => Math.abs(it.difValor) > 0)
      .sort((a, b) => Math.abs(b.difValor) - Math.abs(a.difValor) || Math.abs(b.difQtd) - Math.abs(a.difQtd))
      .slice(0, 20);

    const rankingFaltas = divergentes
      .filter(it => it.status === 'FALTA' || it.status === 'NAO_CONTADO')
      .sort((a, b) => Math.abs(b.difValor) - Math.abs(a.difValor) || Math.abs(b.difQtd) - Math.abs(a.difQtd))
      .slice(0, 20);

    const rankingSobras = divergentes
      .filter(it => it.status === 'SOBRA' || it.status === 'NAO_CADASTRADO')
      .sort((a, b) => Math.abs(b.difValor) - Math.abs(a.difValor) || Math.abs(b.difQtd) - Math.abs(a.difQtd))
      .slice(0, 20);

    // 5. Curva ABC estruturada com percentuais reais
    const totalDivComValor = resumo.qtdA + resumo.qtdB + resumo.qtdC;
    const totalImpactoAbc = arred2(resumo.valA + resumo.valB + resumo.valC);
    const curvaAbcDetalhada = [
      {
        classe: 'A',
        faixa: 'Até 80% do impacto',
        qtdItens: resumo.qtdA,
        pctItens: totalDivComValor > 0 ? arred2((resumo.qtdA / totalDivComValor) * 100) : 0,
        impactoVal: resumo.valA,
        pctImpacto: totalImpactoAbc > 0 ? arred2((resumo.valA / totalImpactoAbc) * 100) : 0
      },
      {
        classe: 'B',
        faixa: 'De 80% a 95% do impacto',
        qtdItens: resumo.qtdB,
        pctItens: totalDivComValor > 0 ? arred2((resumo.qtdB / totalDivComValor) * 100) : 0,
        impactoVal: resumo.valB,
        pctImpacto: totalImpactoAbc > 0 ? arred2((resumo.valB / totalImpactoAbc) * 100) : 0
      },
      {
        classe: 'C',
        faixa: 'Acima de 95% do impacto',
        qtdItens: resumo.qtdC,
        pctItens: totalDivComValor > 0 ? arred2((resumo.qtdC / totalDivComValor) * 100) : 0,
        impactoVal: resumo.valC,
        pctImpacto: totalImpactoAbc > 0 ? arred2((resumo.valC / totalImpactoAbc) * 100) : 0
      }
    ];

    // 6. Análise por Categoria / Setor (baseada nos itens filtrados reais)
    const mapaCategorias = new Map();
    for (let i = 0; i < itensFiltrados.length; i++) {
      const it = itensFiltrados[i];
      const cat = String(it.categoria || 'Geral').trim() || 'Geral';
      if (!mapaCategorias.has(cat)) {
        mapaCategorias.set(cat, {
          categoria: cat,
          totalSkus: 0,
          divergentes: 0,
          faltas: 0,
          sobras: 0,
          impactoAbsVal: 0,
          saldoVal: 0
        });
      }
      const grp = mapaCategorias.get(cat);
      if (it.status !== 'NAO_CADASTRADO') grp.totalSkus++;
      if (it.status !== 'OK') {
        grp.divergentes++;
        if (it.status === 'FALTA' || it.status === 'NAO_CONTADO') grp.faltas++;
        if (it.status === 'SOBRA' || it.status === 'NAO_CADASTRADO') grp.sobras++;
        grp.impactoAbsVal = arred2(grp.impactoAbsVal + Math.abs(it.difValor));
        grp.saldoVal = arred2(grp.saldoVal + it.difValor);
      }
    }
    const setoresDivergencias = [...mapaCategorias.values()]
      .map(g => ({
        ...g,
        indiceDivergenciaPct: g.totalSkus > 0 ? arred2((g.divergentes / g.totalSkus) * 100) : (g.divergentes > 0 ? 100 : 0)
      }))
      .filter(g => g.divergentes > 0)
      .sort((a, b) => (b.impactoAbsVal - a.impactoAbsVal) || (b.indiceDivergenciaPct - a.indiceDivergenciaPct));

    // 7. Histórico Comparativo e Recorrências (somente se houver inventários finalizados reais)
    const eansEscopoSet = new Set(itensFiltrados.map(it => it.ean));
    let comparacaoAnterior = null;
    let produtosRecorrentes = [];

    const snapsEncerrados = (snapshotsHistoricoFinalizados || []).filter(s => s && s.inventario && s.inventario.status === 'encerrado');
    if (snapsEncerrados.length > 0 && ComparativoMod) {
      const ordenados = ComparativoMod.ordenarSnapshotsCronologicamente(snapsEncerrados);

      // Encontra o inventário finalizado imediatamente anterior ao inventário atual
      const anteriores = ordenados.filter(s =>
        s.inventario.id !== inventario.id &&
        (String(s.inventario.data || '') <= String(inventario.data || '') || !inventario.data)
      );
      const anterior = anteriores.length > 0 ? anteriores[anteriores.length - 1] : null;
      if (anterior) {
        const fisAtual = Number(resumo.acuraciaPct) || 0;
        const finAtual = Number(resumo.acuracidadeFinanceiraPct) || 0;
        const fisAnt = Number(anterior.resumo.acuraciaPct) || 0;
        const finAnt = Number(anterior.resumo.acuracidadeFinanceiraPct) || 0;
        comparacaoAnterior = {
          inventarioAnteriorId: anterior.inventario.id,
          inventarioAnteriorNome: anterior.inventario.nome,
          inventarioAnteriorData: anterior.inventario.data,
          acuraciaFisicaAnterior: fisAnt,
          acuraciaFinanceiraAnterior: finAnt,
          divergenciaAbsAnterior: anterior.resumo.totalDivergenciaAbsVal,
          deltaFisicaPp: arred2(fisAtual - fisAnt),
          deltaFinanceiraPp: arred2(finAtual - finAnt),
          deltaDivergenciaAbsVal: arred2(resumo.totalDivergenciaAbsVal - anterior.resumo.totalDivergenciaAbsVal)
        };
      }

      // Se houver 2+ inventários finalizados, obtém recorrências reais via módulo Comparativo
      if (ordenados.length >= 2) {
        const resComp = ComparativoMod.compararInventariosFinalizados(ordenados);
        if (resComp && resComp.possuiDadosSuficientes) {
          produtosRecorrentes = resComp.recorrencias
            .filter(r => eansEscopoSet.has(r.ean))
            .slice(0, 20);
        }
      }
    }

    // 8. Endereçamento Físico e Produtos sem Identificação / Localização
    const possuiEnderecamento = Array.isArray(enderecos) && enderecos.length > 0 &&
      ((vinculosEndereco && vinculosEndereco.length > 0) || (escopoEnderecos && escopoEnderecos.length > 0));

    let analiseEnderecos = null;
    if (possuiEnderecamento && EnderecosMod) {
      const prodsEscopo = produtos.filter(p => eansEscopoSet.has(String(p.ean ?? '')));
      const bipsEscopo = bipagensFiltradas.filter(b => eansEscopoSet.has(String(b.ean ?? '')));
      const ajustesEscopo = ajustesFiltrados.filter(a => eansEscopoSet.has(String(a.ean ?? '')));
      analiseEnderecos = EnderecosMod.analisarInventarioPorEndereco({
        produtos: prodsEscopo,
        bipagens: bipsEscopo,
        ajustes: ajustesEscopo,
        enderecos,
        vinculos: vinculosEndereco.filter(v => eansEscopoSet.has(String(v.ean ?? ''))),
        escopoRegistros: escopoEnderecos
      });
    }

    const produtosSemIdentificacao = itensFiltrados.filter(it => it.status === 'NAO_CADASTRADO');
    const produtosSemLocalizacao = analiseEnderecos
      ? analiseEnderecos.produtosSemLocalizacao
      : itensFiltrados.filter(it =>
        it.status !== 'NAO_CADASTRADO' &&
        (!it.localizacao || String(it.localizacao).trim() === '' || String(it.localizacao).trim() === '-')
      );

    const dadosBase = {
      emitidoEm: new Date().toISOString(),
      filtros: filtrosNorm,
      descricaoFiltros: descreverFiltrosAtivos(filtrosNorm),
      secoes: secoesNorm,
      identificacao: {
        id: inventario.id,
        nome: inventario.nome,
        data: inventario.data,
        dataFormatada: formatarData(inventario.data),
        responsavel: responsavelFinal,
        operadoresAtuantes,
        situacao: inventario.status === 'encerrado' ? 'Finalizado (Encerrado)' : 'Em andamento (Aberto)',
        statusRaw: inventario.status,
        escopo: inventario.escopoEndereco
          ? (inventario.escopoEndereco.modo === 'parcial' ? 'Parcial por Endereço' : 'Completo por Endereço')
          : 'Geral'
      },
      executivo: {
        qtdSkus: resumo.totalCadastrados,
        skusInventariados: resumo.skusInventariados,
        skusCorretos: resumo.corretos,
        progressoPct: Number(resumo.progressoPct) || 0,
        acuracidadeFisicaPct: Number(resumo.acuraciaPct) || 0,
        acuracidadeFinanceiraPct: Number(resumo.acuracidadeFinanceiraPct) || 0,
        valorTotalInventariado: resumo.valorTotalEstoque,
        valorTotalContado: resumo.valorTotalContado,
        totalUnidadesContadas: resumo.totalUnidadesContadas,
        totalUnidadesBipadasBrutas: resumo.totalUnidadesBipadasBrutas,
        totalProdutosAjustados: resumo.totalProdutosAjustados,
        valorTotalDivergenciasAbs: resumo.totalDivergenciaAbsVal,
        saldoLiquidoVal: resumo.saldoVal,
        saldoLiquidoUn: resumo.saldoUn,
        totalDivergentes: resumo.totalDivergentes,
        qtdFaltasTotal: resumo.qtdFaltasTotal,
        qtdFaltaParcial: resumo.qtdFaltaParcial,
        qtdNaoContado: resumo.qtdNaoContado,
        totalFaltaUn: resumo.totalFaltaUn,
        totalFaltaVal: resumo.totalFaltaVal,
        pctFaltasSkus,
        pctFaltasValor,
        qtdSobrasTotal: resumo.qtdSobrasTotal,
        qtdSobraCadastro: resumo.qtdSobraCadastro,
        qtdNaoCadastrado: resumo.qtdNaoCadastrado,
        totalSobraUn: resumo.totalSobraUn,
        totalSobraVal: resumo.totalSobraVal,
        pctSobrasSkus,
        pctSobrasValor
      },
      resumo,
      agregacoes,
      rankings: {
        maiorImpacto: rankingMaiorImpacto,
        faltas: rankingFaltas,
        sobras: rankingSobras,
        curvaAbc: curvaAbcDetalhada
      },
      setoresDivergencias,
      comparacaoAnterior,
      produtosRecorrentes,
      produtosSemIdentificacao,
      produtosSemLocalizacao,
      analiseEnderecos,
      itensFiltrados
    };

    dadosBase.analiseGerencial = gerarInterpretacaoGerencial(dadosBase);
    return dadosBase;
  }

  /* ------------------------------------------------------------------
     2. Motor de Interpretação Gerencial (Somente Regras Objetivas e Dados Reais)
     ------------------------------------------------------------------ */

  function gerarInterpretacaoGerencial(modelo) {
    const insights = [];
    const ex = modelo.executivo;
    const rankImp = modelo.rankings.maiorImpacto || [];
    const curvaA = (modelo.rankings.curvaAbc || []).find(c => c.classe === 'A');

    // Regra 1: Quadro Geral e Concentração de Perdas/Divergências (Pareto Real)
    if (ex.qtdSkus === 0 && ex.qtdNaoCadastrado === 0) {
      insights.push({
        tema: 'Base Avaliada',
        severidade: 'info',
        titulo: 'Sem itens no recorte selecionado',
        texto: 'Os filtros aplicados não retornaram produtos cadastrados nem leituras para análise.'
      });
      return insights;
    }

    if (ex.totalDivergentes === 0) {
      insights.push({
        tema: 'Acuracidade Plena',
        severidade: 'ok',
        titulo: 'Nenhuma divergência detectada no escopo analisado',
        texto: `Todos os ${fmtNum(ex.qtdSkus)} SKUs cadastrados conferiram exatamente com o estoque físico (Acuracidade Física: ${fmtPct(ex.acuracidadeFisicaPct)} | Acuracidade Financeira: ${fmtPct(ex.acuracidadeFinanceiraPct)}).`
      });
    } else if (ex.valorTotalDivergenciasAbs > 0) {
      const top5 = rankImp.slice(0, 5);
      const valTop5 = arred2(top5.reduce((acc, it) => acc + Math.abs(it.difValor), 0));
      const pctTop5 = arred2((valTop5 / ex.valorTotalDivergenciasAbs) * 100);

      const severidadeConc = pctTop5 >= 50 ? 'critico' : 'alerta';
      let textoConc = `Os ${fmtNum(top5.length)} produto(s) de maior impacto financeiro concentram ${fmtPct(pctTop5)} (${fmtMoeda(valTop5)}) de todo o impacto absoluto das divergências (${fmtMoeda(ex.valorTotalDivergenciasAbs)}).`;
      if (curvaA && curvaA.qtdItens > 0) {
        textoConc += ` Na Curva ABC, a Classe A reúne ${fmtNum(curvaA.qtdItens)} SKU(s) (${fmtPct(curvaA.pctItens)} dos itens com impacto) respondendo por ${fmtPct(curvaA.pctImpacto)} (${fmtMoeda(curvaA.impactoVal)}) do desvio financeiro.`;
      }
      insights.push({
        tema: 'Concentração de Perdas',
        severidade: severidadeConc,
        titulo: pctTop5 >= 50 ? 'Alta concentração financeira em poucos SKUs' : 'Distribuição do impacto financeiro por SKU',
        texto: textoConc
      });

      // Perfil Faltas vs. Sobras
      const faltasAbs = Math.abs(ex.totalFaltaVal);
      const sobrasAbs = Math.abs(ex.totalSobraVal);
      const predominio = faltasAbs > sobrasAbs
        ? `Predomínio financeiro de faltas (${fmtMoeda(ex.totalFaltaVal)}, equivalente a ${fmtPct(ex.pctFaltasValor)} do patrimônio) sobre sobras (+${fmtMoeda(ex.totalSobraVal)}).`
        : (sobrasAbs > faltasAbs
          ? `Predomínio financeiro de sobras (+${fmtMoeda(ex.totalSobraVal)}, equivalente a ${fmtPct(ex.pctSobrasValor)} do patrimônio) sobre faltas (${fmtMoeda(ex.totalFaltaVal)}).`
          : `Equilíbrio financeiro entre faltas (${fmtMoeda(ex.totalFaltaVal)}) e sobras (+${fmtMoeda(ex.totalSobraVal)}).`);

      insights.push({
        tema: 'Balanço Faltas × Sobras',
        severidade: ex.saldoLiquidoVal < 0 ? 'critico' : (ex.saldoLiquidoVal > 0 ? 'alerta' : 'ok'),
        titulo: `Saldo líquido de ${fmtMoeda(ex.saldoLiquidoVal)} (${ex.saldoLiquidoUn > 0 ? '+' : ''}${fmtNum(ex.saldoLiquidoUn)} un)`,
        texto: `${predominio} Em quantidade de SKUs, ${fmtPct(ex.pctFaltasSkus)} apresentaram falta (${fmtNum(ex.qtdFaltasTotal)} itens, sendo ${fmtNum(ex.qtdNaoContado)} não contados) e ${fmtPct(ex.pctSobrasSkus)} apresentaram sobra cadastrada (${fmtNum(ex.qtdSobraCadastro)} itens).`
      });
    }

    // Regra 2: Setores / Categorias com maior índice de divergências
    if (modelo.setoresDivergencias && modelo.setoresDivergencias.length > 0) {
      const topSetorImpacto = modelo.setoresDivergencias[0];
      const topSetorIndice = [...modelo.setoresDivergencias].sort((a, b) => b.indiceDivergenciaPct - a.indiceDivergenciaPct)[0];
      const pctDoTotal = ex.valorTotalDivergenciasAbs > 0
        ? arred2((topSetorImpacto.impactoAbsVal / ex.valorTotalDivergenciasAbs) * 100)
        : 0;

      let txtSetor = `A categoria "${topSetorImpacto.categoria}" registrou o maior impacto financeiro absoluto: ${fmtMoeda(topSetorImpacto.impactoAbsVal)} (${fmtPct(pctDoTotal)} do total), com ${fmtNum(topSetorImpacto.divergentes)} de ${fmtNum(topSetorImpacto.totalSkus)} SKUs divergentes (${fmtPct(topSetorImpacto.indiceDivergenciaPct)}).`;
      if (topSetorIndice && topSetorIndice.categoria !== topSetorImpacto.categoria) {
        txtSetor += ` Em taxa percentual de divergência, o maior índice ocorreu em "${topSetorIndice.categoria}" (${fmtPct(topSetorIndice.indiceDivergenciaPct)} dos SKUs).`;
      }
      insights.push({
        tema: 'Setores / Categorias Críticas',
        severidade: topSetorImpacto.indiceDivergenciaPct >= 20 ? 'critico' : 'alerta',
        titulo: `Maior exposição concentrada em "${topSetorImpacto.categoria}"`,
        texto: txtSetor
      });
    }

    // Regra 3: Endereços Físicos com Divergências / Movimentações (somente quando há endereçamento real)
    if (modelo.analiseEnderecos) {
      const ind = modelo.analiseEnderecos.indicadores;
      const topEnd = modelo.analiseEnderecos.rankingEnderecosImpacto[0] || null;
      const partesEnd = [
        `Cobertura de endereços inventariados: ${fmtPct(ind.percentualEnderecosInventariados)} (${fmtNum(ind.enderecosInventariados)} de ${fmtNum(ind.totalEnderecosEscopo)}).`
      ];
      if (ind.qtdEnderecosComDivergencia > 0 && topEnd) {
        partesEnd.push(`${fmtNum(ind.qtdEnderecosComDivergencia)} endereço(s) apresentaram divergência; o endereço mais crítico foi "${topEnd.codigo}" com impacto de ${fmtMoeda(topEnd.impactoFinanceiroAbs)} (${fmtNum(topEnd.qtdDivergencias)} ocorrência(s)).`);
      }
      if (ind.qtdProdutosEnderecoIncorreto > 0 || ind.qtdMovimentacoesEntrePosicoes > 0) {
        partesEnd.push(`Foram identificados ${fmtNum(ind.qtdProdutosEnderecoIncorreto)} SKU(s) em endereços incorretos e ${fmtNum(ind.qtdMovimentacoesEntrePosicoes)} movimentação(ões) entre posições.`);
      }
      if (ind.qtdProdutosSemLocalizacao > 0) {
        partesEnd.push(`${fmtNum(ind.qtdProdutosSemLocalizacao)} SKU(s) permanecem sem endereço físico vinculado.`);
      }
      insights.push({
        tema: 'Auditoria de Endereçamento',
        severidade: ind.qtdEnderecosComDivergencia > 0 || ind.qtdProdutosEnderecoIncorreto > 0 ? 'alerta' : 'ok',
        titulo: ind.qtdEnderecosComDivergencia > 0 ? `${fmtNum(ind.qtdEnderecosComDivergencia)} endereço(s) com desvios posicionais ou de saldo` : 'Endereçamento físico sem divergências',
        texto: partesEnd.join(' ')
      });
    }

    // Regra 4: Variação de Acuracidade em Relação ao Inventário Anterior (somente se existir ciclo finalizado anterior)
    if (modelo.comparacaoAnterior) {
      const c = modelo.comparacaoAnterior;
      const sinalF = c.deltaFisicaPp > 0 ? '+' : '';
      const sinalFin = c.deltaFinanceiraPp > 0 ? '+' : '';
      const sinalVal = c.deltaDivergenciaAbsVal > 0 ? '+' : '';
      const tendencia = c.deltaFisicaPp > 0 && c.deltaFinanceiraPp >= 0
        ? 'Evolução positiva de acuracidade em relação ao inventário anterior'
        : (c.deltaFisicaPp < 0 || c.deltaFinanceiraPp < 0
          ? 'Queda de acuracidade em relação ao inventário anterior'
          : 'Estabilidade de acuracidade frente ao ciclo anterior');
      const sev = c.deltaFisicaPp < 0 || c.deltaFinanceiraPp < 0 ? 'critico' : (c.deltaFisicaPp > 0 ? 'ok' : 'info');

      insights.push({
        tema: 'Evolução Histórica',
        severidade: sev,
        titulo: tendencia,
        texto: `Comparado ao inventário finalizado "${c.inventarioAnteriorNome}" (${formatarData(c.inventarioAnteriorData)}), a acuracidade física variou ${sinalF}${c.deltaFisicaPp.toFixed(1).replace('.', ',')} p.p. (de ${fmtPct(c.acuraciaFisicaAnterior)} para ${fmtPct(ex.acuracidadeFisicaPct)}), a financeira variou ${sinalFin}${c.deltaFinanceiraPp.toFixed(1).replace('.', ',')} p.p. (de ${fmtPct(c.acuraciaFinanceiraAnterior)} para ${fmtPct(ex.acuracidadeFinanceiraPct)}) e o impacto absoluto das divergências variou ${sinalVal}${fmtMoeda(c.deltaDivergenciaAbsVal)}.`
      });
    }

    // Regra 5: Recorrência Histórica de Produtos (somente quando há recorrências reais)
    if (modelo.produtosRecorrentes && modelo.produtosRecorrentes.length > 0) {
      const topRec = modelo.produtosRecorrentes[0];
      insights.push({
        tema: 'Reincidência de SKUs',
        severidade: 'critico',
        titulo: `${fmtNum(modelo.produtosRecorrentes.length)} produto(s) com divergência recorrente no histórico`,
        texto: `O item mais reincidente no histórico finalizado é "${topRec.codigo} — ${topRec.descricao}", com divergência em ${fmtNum(topRec.qtdInventariosComDivergencia)} de ${fmtNum(topRec.totalInventariosComparados)} ciclos e impacto financeiro acumulado de ${fmtMoeda(topRec.impactoFinanceiroAcumuladoAbs)}.`
      });
    }

    return insights;
  }

  /* ------------------------------------------------------------------
     3. Gerador de Gráficos SVG Vetoriais para Impressão A4 (Nítidos em PDF)
     ------------------------------------------------------------------ */

  function gerarGraficosSvgImpressao(modelo) {
    const ex = modelo.executivo;
    const totalBase = Math.max(1, ex.skusCorretos + ex.qtdFaltasTotal + ex.qtdSobrasTotal);
    const pctOk = (ex.skusCorretos / totalBase) * 100;
    const pctFalta = (ex.qtdFaltasTotal / totalBase) * 100;
    const pctSobra = (ex.qtdSobrasTotal / totalBase) * 100;

    // SVG 1: Barra empilhada de Distribuição de SKUs
    const w1 = 320;
    const wOk = (pctOk / 100) * w1;
    const wF = (pctFalta / 100) * w1;
    const wS = (pctSobra / 100) * w1;
    const svgDist = `
      <svg viewBox="0 0 ${w1} 64" width="100%" height="64" role="img" aria-label="Distribuição de SKUs">
        <rect x="0" y="6" width="${w1}" height="22" rx="3" fill="#e2e8f0"></rect>
        <rect x="0" y="6" width="${wOk.toFixed(1)}" height="22" fill="#047857"></rect>
        <rect x="${wOk.toFixed(1)}" y="6" width="${wF.toFixed(1)}" height="22" fill="#b91c1c"></rect>
        <rect x="${(wOk + wF).toFixed(1)}" y="6" width="${wS.toFixed(1)}" height="22" fill="#d97706"></rect>
        <text x="0" y="46" font-size="10" fill="#047857" font-weight="700">■ OK: ${fmtNum(ex.skusCorretos)} (${fmtPct(pctOk)})</text>
        <text x="115" y="46" font-size="10" fill="#b91c1c" font-weight="700">■ Faltas: ${fmtNum(ex.qtdFaltasTotal)} (${fmtPct(pctFalta)})</text>
        <text x="230" y="46" font-size="10" fill="#b45309" font-weight="700">■ Sobras: ${fmtNum(ex.qtdSobrasTotal)} (${fmtPct(pctSobra)})</text>
      </svg>
    `;

    // SVG 2: Faltas vs. Sobras em R$
    const fAbs = Math.abs(ex.totalFaltaVal);
    const sAbs = Math.abs(ex.totalSobraVal);
    const maxFS = Math.max(fAbs, sAbs, 1);
    const maxBarW = 190;
    const barF = fAbs > 0 ? Math.max(4, (fAbs / maxFS) * maxBarW) : 0;
    const barS = sAbs > 0 ? Math.max(4, (sAbs / maxFS) * maxBarW) : 0;
    const svgFS = `
      <svg viewBox="0 0 320 64" width="100%" height="64" role="img" aria-label="Faltas versus Sobras em Reais">
        <text x="0" y="18" font-size="10.5" fill="#334155" font-weight="700">Faltas</text>
        <rect x="46" y="7" width="${barF.toFixed(1)}" height="16" rx="2" fill="#b91c1c"></rect>
        <text x="${(52 + barF).toFixed(1)}" y="19" font-size="10" fill="#b91c1c" font-weight="700">${esc(fmtMoeda(ex.totalFaltaVal))}</text>

        <text x="0" y="46" font-size="10.5" fill="#334155" font-weight="700">Sobras</text>
        <rect x="46" y="35" width="${barS.toFixed(1)}" height="16" rx="2" fill="#d97706"></rect>
        <text x="${(52 + barS).toFixed(1)}" y="47" font-size="10" fill="#b45309" font-weight="700">+${esc(fmtMoeda(ex.totalSobraVal))}</text>
      </svg>
    `;

    // SVG 3: Curva ABC (Classes A, B, C)
    const abc = modelo.rankings.curvaAbc || [];
    const coresAbc = { A: '#b91c1c', B: '#d97706', C: '#475569' };
    const svgAbcLinhas = abc.map((c, idx) => {
      const y = 8 + idx * 20;
      const bw = c.pctImpacto > 0 ? Math.max(4, (c.pctImpacto / 100) * 165) : 0;
      return `
        <text x="0" y="${y + 11}" font-size="10" fill="#0f172a" font-weight="700">Classe ${c.classe}</text>
        <rect x="52" y="${y + 1}" width="165" height="12" rx="2" fill="#f1f5f9"></rect>
        <rect x="52" y="${y + 1}" width="${bw.toFixed(1)}" height="12" rx="2" fill="${coresAbc[c.classe]}"></rect>
        <text x="223" y="${y + 11}" font-size="9.5" fill="#334155" font-weight="700">${fmtPct(c.pctImpacto)} (${fmtNum(c.qtdItens)} SKUs)</text>
      `;
    }).join('');
    const svgAbc = `<svg viewBox="0 0 320 68" width="100%" height="68" role="img" aria-label="Curva ABC das divergências">${svgAbcLinhas}</svg>`;

    return { svgDist, svgFS, svgAbc };
  }

  /* ------------------------------------------------------------------
     4. Geração de HTML Profissional A4 (Versão Resumida ou Analítica Completa)
     ------------------------------------------------------------------ */

  function gerarHtmlRelatorioImpressao(modelo, modo = 'resumido') {
    const ehAnalitico = modo === 'analitico';
    const tituloDoc = ehAnalitico
      ? 'Relatório Analítico Completo de Inventário'
      : 'Relatório Executivo de Apresentação Gerencial';
    const id = modelo.identificacao;
    const ex = modelo.executivo;
    const sec = modelo.secoes;
    const limiteRank = ehAnalitico ? 20 : 10;
    const svgs = gerarGraficosSvgImpressao(modelo);

    const clsFisica = ex.acuracidadeFisicaPct >= 95 ? 'kpi-ok' : (ex.acuracidadeFisicaPct >= 85 ? 'kpi-warn' : 'kpi-crit');
    const clsFinanc = ex.acuracidadeFinanceiraPct >= 98 ? 'kpi-ok' : (ex.acuracidadeFinanceiraPct >= 92 ? 'kpi-warn' : 'kpi-crit');
    const clsSaldo = ex.saldoLiquidoVal < 0 ? 'kpi-crit' : (ex.saldoLiquidoVal > 0 ? 'kpi-warn' : 'kpi-ok');

    const partesHtml = [];

    // 1. Seção Executiva (Identificação + KPIs Gerenciais)
    if (sec.executivo) {
      partesHtml.push(`
        <section class="sec-bloco">
          <div class="meta-grid">
            <div><span class="meta-lbl">Inventário</span><strong>${esc(id.nome)}</strong></div>
            <div><span class="meta-lbl">Data de Realização</span><strong>${esc(id.dataFormatada)}</strong></div>
            <div><span class="meta-lbl">Responsável</span><strong>${esc(id.responsavel)}</strong></div>
            <div><span class="meta-lbl">Situação / Escopo</span><strong>${esc(id.situacao)} · ${esc(id.escopo)}</strong></div>
          </div>
          <div class="meta-filtros"><strong>Filtros aplicados:</strong> ${esc(modelo.descricaoFiltros)}</div>

          <h2 class="sec-titulo">1. Indicadores Executivos</h2>
          <div class="kpi-grid">
            <div class="kpi-box ${clsFisica}">
              <span class="kpi-lbl">Acuracidade Física</span>
              <div class="kpi-val">${fmtPct(ex.acuracidadeFisicaPct)}</div>
              <div class="kpi-sub">${fmtNum(ex.skusCorretos)} de ${fmtNum(ex.qtdSkus)} SKUs exatos</div>
            </div>
            <div class="kpi-box ${clsFinanc}">
              <span class="kpi-lbl">Acuracidade Financeira</span>
              <div class="kpi-val">${fmtPct(ex.acuracidadeFinanceiraPct)}</div>
              <div class="kpi-sub">Aderência sobre patrimônio</div>
            </div>
            <div class="kpi-box">
              <span class="kpi-lbl">Valor Total Inventariado</span>
              <div class="kpi-val kpi-moeda">${esc(fmtMoeda(ex.valorTotalInventariado))}</div>
              <div class="kpi-sub">${fmtNum(ex.qtdSkus)} SKUs (${fmtPct(ex.progressoPct)} contados)</div>
            </div>
            <div class="kpi-box ${ex.valorTotalDivergenciasAbs > 0 ? 'kpi-crit' : 'kpi-ok'}">
              <span class="kpi-lbl">Valor Total Divergências (|R$|)</span>
              <div class="kpi-val kpi-moeda">${esc(fmtMoeda(ex.valorTotalDivergenciasAbs))}</div>
              <div class="kpi-sub">Saldo líquido: ${esc(fmtMoeda(ex.saldoLiquidoVal))}</div>
            </div>
            <div class="kpi-box ${ex.qtdFaltasTotal > 0 ? 'kpi-crit' : 'kpi-ok'}">
              <span class="kpi-lbl">Percentual de Faltas</span>
              <div class="kpi-val">${fmtPct(ex.pctFaltasSkus)}</div>
              <div class="kpi-sub">${fmtNum(ex.qtdFaltasTotal)} SKUs | ${esc(fmtMoeda(ex.totalFaltaVal))} (${fmtPct(ex.pctFaltasValor)} patr.)</div>
            </div>
            <div class="kpi-box ${clsSaldo}">
              <span class="kpi-lbl">Percentual de Sobras</span>
              <div class="kpi-val">${fmtPct(ex.pctSobrasSkus)}</div>
              <div class="kpi-sub">${fmtNum(ex.qtdSobraCadastro)} cad. + ${fmtNum(ex.qtdNaoCadastrado)} avulsos | +${esc(fmtMoeda(ex.totalSobraVal))}</div>
            </div>
            <div class="kpi-box">
              <span class="kpi-lbl">Valor do Estoque Contado</span>
              <div class="kpi-val">${esc(fmtMoeda(ex.valorTotalContado))}</div>
              <div class="kpi-sub">${fmtNum(ex.totalUnidadesContadas)} un. efetivas (${fmtNum(ex.totalUnidadesBipadasBrutas)} bipadas orig.)</div>
            </div>
            <div class="kpi-box">
              <span class="kpi-lbl">Produtos Ajustados / Estornados</span>
              <div class="kpi-val">${fmtNum(ex.totalProdutosAjustados)}</div>
              <div class="kpi-sub">SKUs com ajuste manual ou estorno auditado</div>
            </div>
          </div>
        </section>
      `);
    }

    // 2. Seção Análise Gerencial (Interpretação Objetiva)
    if (sec.gerencial && modelo.analiseGerencial.length > 0) {
      const cardsInsight = modelo.analiseGerencial.map(ins => `
        <div class="insight-item ins-${esc(ins.severidade)}">
          <div class="insight-topo">
            <span class="insight-tema">${esc(ins.tema)}</span>
            <strong>${esc(ins.titulo)}</strong>
          </div>
          <p>${esc(ins.texto)}</p>
        </div>
      `).join('');

      partesHtml.push(`
        <section class="sec-bloco">
          <h2 class="sec-titulo">2. Análise Gerencial e Interpretação dos Resultados</h2>
          <div class="insights-lista">${cardsInsight}</div>
        </section>
      `);
    }

    // 3. Seção Gráficos Executivos Vetoriais
    if (sec.graficos) {
      partesHtml.push(`
        <section class="sec-bloco">
          <h2 class="sec-titulo">3. Visão Gráfica Consolidada</h2>
          <div class="charts-grid">
            <div class="chart-card">
              <div class="chart-titulo">Distribuição de Itens (SKUs)</div>
              ${svgs.svgDist}
            </div>
            <div class="chart-card">
              <div class="chart-titulo">Impacto Financeiro: Faltas × Sobras</div>
              ${svgs.svgFS}
            </div>
            <div class="chart-card chart-wide">
              <div class="chart-titulo">Curva ABC das Divergências (Concentração Financeira)</div>
              ${svgs.svgAbc}
            </div>
          </div>
        </section>
      `);
    }

    // 4. Seção Análise de Divergências (Curva ABC + Rankings de Impacto, Faltas e Sobras)
    if (sec.rankings) {
      const tabelaAbc = modelo.rankings.curvaAbc.map(c => `
        <tr>
          <td style="text-align:center"><span class="pill pill-${c.classe}">Classe ${c.classe}</span></td>
          <td>${esc(c.faixa)}</td>
          <td class="num">${fmtNum(c.qtdItens)}</td>
          <td class="num">${fmtPct(c.pctItens)}</td>
          <td class="num"><strong>${esc(fmtMoeda(c.impactoVal))}</strong></td>
          <td class="num"><strong>${fmtPct(c.pctImpacto)}</strong></td>
        </tr>
      `).join('');

      const renderTabelaRank = (lista, vazioMsg) => {
        if (!lista || lista.length === 0) {
          return `<p class="vazio-msg">${esc(vazioMsg)}</p>`;
        }
        return `
          <table class="tab-exec">
            <thead>
              <tr>
                <th>#</th>
                <th>Código</th>
                <th>EAN</th>
                <th>Descrição</th>
                <th>Categoria</th>
                <th class="num">Est.</th>
                <th class="num">Cont.</th>
                <th class="num">Dif (Un)</th>
                <th class="num">Dif (R$)</th>
                <th style="text-align:center">ABC</th>
              </tr>
            </thead>
            <tbody>
              ${lista.slice(0, limiteRank).map((d, idx) => `
                <tr>
                  <td>${idx + 1}</td>
                  <td class="mono">${esc(d.codigo)}</td>
                  <td class="mono">${esc(d.ean)}</td>
                  <td>${esc(d.descricao)}</td>
                  <td>${esc(d.categoria)}</td>
                  <td class="num">${fmtNum(d.qtdEstoque)}</td>
                  <td class="num">${fmtNum(d.qtdContada)}</td>
                  <td class="num ${d.difQtd < 0 ? 'txt-err' : 'txt-warn'}">${d.difQtd > 0 ? '+' : ''}${fmtNum(d.difQtd)}</td>
                  <td class="num ${d.difValor < 0 ? 'txt-err' : 'txt-warn'}"><strong>${esc(fmtMoeda(d.difValor))}</strong></td>
                  <td style="text-align:center">${esc(d.curvaAbc)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      };

      partesHtml.push(`
        <section class="sec-bloco">
          <h2 class="sec-titulo">4. Análise de Divergências e Rankings</h2>
          <h3 class="sub-titulo">Curva ABC das Divergências</h3>
          <table class="tab-exec" style="margin-bottom:12px;">
            <thead>
              <tr>
                <th style="text-align:center">Classe</th>
                <th>Critério Acumulado</th>
                <th class="num">SKUs</th>
                <th class="num">% SKUs</th>
                <th class="num">Impacto Absoluto (R$)</th>
                <th class="num">% Impacto</th>
              </tr>
            </thead>
            <tbody>${tabelaAbc}</tbody>
          </table>

          <h3 class="sub-titulo">Produtos com Maior Impacto Financeiro (Top ${limiteRank})</h3>
          ${renderTabelaRank(modelo.rankings.maiorImpacto, 'Nenhum produto com impacto financeiro divergente neste recorte.')}

          <h3 class="sub-titulo">Ranking de Faltas e Não Contados (Top ${limiteRank})</h3>
          ${renderTabelaRank(modelo.rankings.faltas, 'Nenhuma falta registrada neste recorte.')}

          <h3 class="sub-titulo">Ranking de Sobras e Itens Excedentes (Top ${limiteRank})</h3>
          ${renderTabelaRank(modelo.rankings.sobras, 'Nenhuma sobra registrada neste recorte.')}
        </section>
      `);
    }

    // 5. Seção Produtos com Divergências Recorrentes (quando houver histórico)
    if (sec.recorrentes) {
      const listaRec = modelo.produtosRecorrentes || [];
      partesHtml.push(`
        <section class="sec-bloco">
          <h2 class="sec-titulo">5. Produtos com Divergências Recorrentes (Histórico)</h2>
          ${listaRec.length === 0
            ? '<p class="vazio-msg">Não foram identificadas divergências recorrentes em inventários finalizados para os produtos deste recorte (são necessários ao menos 2 inventários finalizados com recorrência).</p>'
            : `
              <table class="tab-exec">
                <thead>
                  <tr>
                    <th>SKU / EAN</th>
                    <th>Descrição</th>
                    <th style="text-align:center">Ciclos c/ Div.</th>
                    <th class="num">Faltas Acum.</th>
                    <th class="num">Sobras Acum.</th>
                    <th class="num">Impacto Acum. (|R$|)</th>
                  </tr>
                </thead>
                <tbody>
                  ${listaRec.slice(0, limiteRank).map(r => `
                    <tr>
                      <td class="mono">${esc(r.codigo)}<br><small>${esc(r.ean)}</small></td>
                      <td>${esc(r.descricao)}</td>
                      <td style="text-align:center"><strong>${fmtNum(r.qtdInventariosComDivergencia)} / ${fmtNum(r.totalInventariosComparados)}</strong></td>
                      <td class="num txt-err">-${fmtNum(r.unidadesFaltaAcumuladas)} un</td>
                      <td class="num txt-warn">+${fmtNum(r.unidadesSobraAcumuladas)} un</td>
                      <td class="num"><strong>${esc(fmtMoeda(r.impactoFinanceiroAcumuladoAbs))}</strong></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            `}
        </section>
      `);
    }

    // 6. Seção Produtos sem Identificação ou Localização
    if (sec.semLocalizacao) {
      const semId = modelo.produtosSemIdentificacao || [];
      const semLoc = modelo.produtosSemLocalizacao || [];
      partesHtml.push(`
        <section class="sec-bloco">
          <h2 class="sec-titulo">6. Produtos sem Identificação ou Localização</h2>
          <p class="meta-inline">
            <strong>Sem identificação cadastral (avulsos):</strong> ${fmtNum(semId.length)} item(ns) ·
            <strong>Sem localização cadastrada:</strong> ${fmtNum(semLoc.length)} SKU(s)
          </p>
          ${semId.length > 0 ? `
            <h3 class="sub-titulo">Itens Encontrados sem Cadastro Prévio (Avulsos)</h3>
            <table class="tab-exec" style="margin-bottom:10px;">
              <thead><tr><th>EAN</th><th>Descrição</th><th>Local Lido</th><th class="num">Qtd Contada</th></tr></thead>
              <tbody>
                ${semId.slice(0, limiteRank).map(it => `
                  <tr><td class="mono">${esc(it.ean)}</td><td>${esc(it.descricao)}</td><td>${esc(it.localizacao)}</td><td class="num">${fmtNum(it.qtdContada)}</td></tr>
                `).join('')}
              </tbody>
            </table>
          ` : ''}
          ${semLoc.length > 0 ? `
            <h3 class="sub-titulo">Produtos Cadastrados sem Localização Definida (Top ${limiteRank})</h3>
            <table class="tab-exec">
              <thead><tr><th>Código</th><th>EAN</th><th>Descrição</th><th>Categoria</th><th class="num">Estoque</th></tr></thead>
              <tbody>
                ${semLoc.slice(0, limiteRank).map(p => `
                  <tr><td class="mono">${esc(p.codigo)}</td><td class="mono">${esc(p.ean)}</td><td>${esc(p.descricao)}</td><td>${esc(p.categoria || '-')}</td><td class="num">${fmtNum(p.qtdEstoque)}</td></tr>
                `).join('')}
              </tbody>
            </table>
          ` : (semId.length === 0 ? '<p class="vazio-msg">Todos os produtos do recorte possuem identificação cadastral e localização definida.</p>' : '')}
        </section>
      `);
    }

    // 7. Seção Auditoria de Endereçamento Físico (quando aplicável)
    if (sec.enderecos && modelo.analiseEnderecos) {
      const ae = modelo.analiseEnderecos;
      const ind = ae.indicadores;
      partesHtml.push(`
        <section class="sec-bloco">
          <h2 class="sec-titulo">7. Auditoria por Endereçamento Físico</h2>
          <p class="meta-inline">
            <strong>Endereços inventariados:</strong> ${fmtPct(ind.percentualEnderecosInventariados)} (${fmtNum(ind.enderecosInventariados)}/${fmtNum(ind.totalEnderecosEscopo)}) ·
            <strong>Com divergência:</strong> ${fmtNum(ind.qtdEnderecosComDivergencia)} ·
            <strong>Em endereço incorreto:</strong> ${fmtNum(ind.qtdProdutosEnderecoIncorreto)} SKU(s) ·
            <strong>Movimentações entre posições:</strong> ${fmtNum(ind.qtdMovimentacoesEntrePosicoes)}
          </p>
          ${ae.rankingEnderecosImpacto.length > 0 ? `
            <table class="tab-exec">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Endereço</th>
                  <th>Hierarquia</th>
                  <th style="text-align:center">Situação</th>
                  <th class="num">Divergências</th>
                  <th class="num">Não Previstos</th>
                  <th class="num">Impacto |R$|</th>
                </tr>
              </thead>
              <tbody>
                ${ae.rankingEnderecosImpacto.slice(0, 10).map((e, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td class="mono"><strong>${esc(e.codigo)}</strong></td>
                    <td>${esc(e.resumoNiveis)}</td>
                    <td style="text-align:center">${e.concluido ? 'Concluído' : (e.inventariado ? 'Em contagem' : 'Pendente')}</td>
                    <td class="num">${fmtNum(e.qtdDivergencias)}</td>
                    <td class="num">${fmtNum(e.skusNaoPrevistos)}</td>
                    <td class="num"><strong>${esc(fmtMoeda(e.impactoFinanceiroAbs))}</strong></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : '<p class="vazio-msg">Nenhuma divergência financeira registrada por endereço físico.</p>'}
        </section>
      `);
    }

    // 8. Tabela Analítica Completa (apenas na versão Analítica Completa)
    if (ehAnalitico && sec.tabelaDetalhada) {
      const limiteLinhasPrint = 1500;
      const itensExibir = modelo.itensFiltrados.slice(0, limiteLinhasPrint);
      partesHtml.push(`
        <section class="sec-bloco quebra-antes">
          <h2 class="sec-titulo">Anexo Analítico — Base Detalhada de Itens (${fmtNum(modelo.itensFiltrados.length)} registros)</h2>
          <table class="tab-exec tab-compacta">
            <thead>
              <tr>
                <th>Código</th>
                <th>EAN</th>
                <th>Descrição</th>
                <th>Categoria</th>
                <th>Local</th>
                <th class="num">Est.</th>
                <th class="num">Cont.</th>
                <th class="num">Dif Un</th>
                <th class="num">Dif R$</th>
                <th style="text-align:center">Status</th>
                <th style="text-align:center">ABC</th>
              </tr>
            </thead>
            <tbody>
              ${itensExibir.map(d => `
                <tr>
                  <td class="mono">${esc(d.codigo)}</td>
                  <td class="mono">${esc(d.ean)}</td>
                  <td>${esc(d.descricao)}</td>
                  <td>${esc(d.categoria)}</td>
                  <td>${esc(d.localizacao)}</td>
                  <td class="num">${fmtNum(d.qtdEstoque)}</td>
                  <td class="num">${fmtNum(d.qtdContada)}</td>
                  <td class="num">${d.difQtd > 0 ? '+' : ''}${fmtNum(d.difQtd)}</td>
                  <td class="num">${esc(fmtMoeda(d.difValor))}</td>
                  <td style="text-align:center">${esc(d.status)}</td>
                  <td style="text-align:center">${esc(d.curvaAbc)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          ${modelo.itensFiltrados.length > limiteLinhasPrint ? `<p class="vazio-msg">Exibindo os primeiros ${fmtNum(limiteLinhasPrint)} de ${fmtNum(modelo.itensFiltrados.length)} registros para preservar a performance de impressão A4. Utilize a exportação Excel Analítico (.xlsx) para a base integral.</p>` : ''}
        </section>
      `);
    }

    const dataEmissaoFmt = new Date(modelo.emitidoEm).toLocaleString('pt-BR');

    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>${esc(tituloDoc)} — ${esc(id.nome)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 16mm 14mm 18mm 14mm;
      @top-left {
        content: "${esc(tituloDoc)}";
        font-family: system-ui, -apple-system, Segoe UI, sans-serif;
        font-size: 8.5pt;
        color: #64748b;
      }
      @top-right {
        content: "${esc(id.nome)}";
        font-family: system-ui, -apple-system, Segoe UI, sans-serif;
        font-size: 8.5pt;
        color: #64748b;
      }
      @bottom-left {
        content: "Emitido em ${esc(dataEmissaoFmt)} · Sistema de Inventário de Estoque";
        font-family: system-ui, -apple-system, Segoe UI, sans-serif;
        font-size: 8pt;
        color: #64748b;
      }
      @bottom-right {
        content: "Página " counter(page) " de " counter(pages);
        font-family: system-ui, -apple-system, Segoe UI, sans-serif;
        font-size: 8.5pt;
        font-weight: 700;
        color: #334155;
      }
    }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body {
      margin: 0;
      padding: 0;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: 10.5pt;
      line-height: 1.4;
      color: #0f172a;
      background: #f1f5f9;
    }
    .toolbar-preview {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 10px 20px;
      background: #0f172a;
      color: #f8fafc;
      font-size: 13px;
    }
    .toolbar-preview button {
      padding: 8px 16px;
      border: 1px solid #475569;
      background: #ffffff;
      color: #0f172a;
      font-weight: 700;
      cursor: pointer;
      margin-left: 8px;
    }
    .toolbar-preview button.btn-sec {
      background: transparent;
      color: #e2e8f0;
    }
    .folha-a4 {
      max-width: 210mm;
      margin: 16px auto 32px;
      padding: 14mm;
      background: #ffffff;
      box-shadow: 0 4px 20px rgba(15, 23, 42, 0.12);
    }
    table.layout-pagina { width: 100%; border-collapse: collapse; }
    .doc-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 2.5px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }
    .doc-marca { font-size: 9pt; text-transform: uppercase; letter-spacing: 1.5px; color: #475569; font-weight: 700; }
    .doc-titulo { margin: 2px 0 0; font-size: 16pt; color: #0f172a; letter-spacing: -0.3px; }
    .doc-badge {
      padding: 4px 10px;
      font-size: 8.5pt;
      font-weight: 700;
      text-transform: uppercase;
      background: #0f172a;
      color: #ffffff;
      letter-spacing: 0.8px;
    }
    .doc-footer-fixo {
      display: flex;
      justify-content: space-between;
      font-size: 8pt;
      color: #64748b;
      border-top: 1px solid #cbd5e1;
      padding-top: 6px;
      margin-top: 14px;
    }
    .sec-bloco { margin-bottom: 16px; }
    .quebra-antes { page-break-before: always; break-before: page; }
    .sec-titulo {
      margin: 0 0 8px;
      padding: 5px 10px;
      font-size: 11pt;
      text-transform: uppercase;
      letter-spacing: 0.6px;
      background: #f8fafc;
      border-left: 4px solid #0f172a;
      color: #0f172a;
      break-after: avoid;
    }
    .sub-titulo {
      margin: 12px 0 6px;
      font-size: 9.8pt;
      color: #334155;
      break-after: avoid;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      padding: 10px 12px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      margin-bottom: 6px;
    }
    .meta-lbl { display: block; font-size: 7.5pt; text-transform: uppercase; color: #64748b; letter-spacing: 0.5px; }
    .meta-filtros { font-size: 8.5pt; color: #475569; margin-bottom: 12px; }
    .meta-inline { font-size: 9pt; color: #334155; margin: 0 0 8px; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
    }
    .kpi-box {
      padding: 10px 12px;
      border: 1px solid #cbd5e1;
      border-top: 3.5px solid #334155;
      background: #ffffff;
      break-inside: avoid;
    }
    .kpi-box.kpi-ok { border-top-color: #047857; }
    .kpi-box.kpi-warn { border-top-color: #d97706; }
    .kpi-box.kpi-crit { border-top-color: #b91c1c; background: #fef2f2; }
    .kpi-lbl { font-size: 7.8pt; text-transform: uppercase; letter-spacing: 0.5px; color: #475569; font-weight: 700; }
    .kpi-val { font-size: 16pt; font-weight: 800; color: #0f172a; margin: 3px 0; }
    .kpi-val.kpi-moeda { font-size: 13.5pt; }
    .kpi-sub { font-size: 8pt; color: #475569; }
    .insights-lista { display: flex; flex-direction: column; gap: 8px; }
    .insight-item {
      padding: 9px 12px;
      border: 1px solid #cbd5e1;
      border-left: 4px solid #334155;
      background: #ffffff;
      break-inside: avoid;
    }
    .insight-item.ins-critico { border-left-color: #b91c1c; background: #fef2f2; }
    .insight-item.ins-alerta { border-left-color: #d97706; background: #fffbeb; }
    .insight-item.ins-ok { border-left-color: #047857; background: #ecfdf5; }
    .insight-topo { display: flex; align-items: center; gap: 8px; margin-bottom: 3px; font-size: 9.5pt; }
    .insight-tema {
      font-size: 7.5pt;
      font-weight: 700;
      text-transform: uppercase;
      padding: 2px 6px;
      background: #0f172a;
      color: #ffffff;
    }
    .insight-item p { margin: 0; font-size: 9pt; color: #1e293b; }
    .charts-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .chart-card { padding: 10px; border: 1px solid #cbd5e1; background: #ffffff; break-inside: avoid; }
    .chart-card.chart-wide { grid-column: span 2; }
    .chart-titulo { font-size: 8.8pt; font-weight: 700; color: #334155; margin-bottom: 6px; text-transform: uppercase; }
    table.tab-exec { width: 100%; border-collapse: collapse; font-size: 8.5pt; margin-bottom: 8px; }
    table.tab-exec thead { display: table-header-group; }
    table.tab-exec tr { break-inside: avoid; }
    table.tab-exec th {
      background: #0f172a;
      color: #ffffff;
      padding: 5px 6px;
      text-align: left;
      font-weight: 700;
      font-size: 8pt;
      border: 1px solid #0f172a;
    }
    table.tab-exec td { padding: 4.5px 6px; border: 1px solid #cbd5e1; color: #0f172a; vertical-align: top; }
    table.tab-exec tbody tr:nth-child(even) { background: #f8fafc; }
    table.tab-compacta { font-size: 7.6pt; }
    table.tab-compacta td, table.tab-compacta th { padding: 3px 4px; }
    .num { text-align: right; white-space: nowrap; }
    .mono { font-family: ui-monospace, Consolas, monospace; }
    .txt-err { color: #b91c1c; }
    .txt-warn { color: #b45309; }
    .pill { display: inline-block; padding: 1px 7px; font-weight: 700; font-size: 7.8pt; color: #fff; border-radius: 2px; }
    .pill-A { background: #b91c1c; }
    .pill-B { background: #d97706; }
    .pill-C { background: #475569; }
    .vazio-msg { font-size: 8.8pt; color: #64748b; font-style: italic; margin: 4px 0 8px; }
    @media print {
      body { background: #ffffff; }
      .no-print { display: none !important; }
      .folha-a4 { max-width: none; margin: 0; padding: 0; box-shadow: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar-preview no-print">
    <div><strong>Prévia A4 Pronta para Impressão / PDF</strong> — ${esc(tituloDoc)}</div>
    <div>
      <button type="button" onclick="window.print()">🖨️ Imprimir / Salvar como PDF</button>
      <button type="button" class="btn-sec" onclick="window.close()">✕ Fechar</button>
    </div>
  </div>
  <div class="folha-a4">
    <table class="layout-pagina">
      <thead>
        <tr><td>
          <div class="doc-header">
            <div>
              <div class="doc-marca">Sistema de Inventário de Estoque · Apresentação Gerencial</div>
              <h1 class="doc-titulo">${esc(tituloDoc)}</h1>
            </div>
            <div class="doc-badge">${ehAnalitico ? 'Analítico Completo' : 'Executivo Resumido'}</div>
          </div>
        </td></tr>
      </thead>
      <tbody>
        <tr><td>
          ${partesHtml.join('')}
        </td></tr>
      </tbody>
      <tfoot>
        <tr><td>
          <div class="doc-footer-fixo">
            <span>Inventário: ${esc(id.nome)} (${esc(id.dataFormatada)}) · Responsável: ${esc(id.responsavel)}</span>
            <span>Emitido em ${esc(dataEmissaoFmt)}</span>
          </div>
        </td></tr>
      </tfoot>
    </table>
  </div>
</body>
</html>`;
  }

  /* ------------------------------------------------------------------
     5. Geração de Workbook Excel Gerencial / Analítico (.xlsx)
     ------------------------------------------------------------------ */

  function formatarColunasTextoSheet(ws, indicesColTexto = [], xlsxLib = null) {
    const X = xlsxLib || (typeof XLSX !== 'undefined' ? XLSX : null);
    if (!X || !ws || !ws['!ref']) return;
    const range = X.utils.decode_range(ws['!ref']);
    for (let R = 1; R <= range.e.r; R++) {
      for (let i = 0; i < indicesColTexto.length; i++) {
        const C = indicesColTexto[i];
        const cel = ws[X.utils.encode_cell({ r: R, c: C })];
        if (cel) {
          cel.t = 's';
          cel.z = '@';
        }
      }
    }
  }

  function construirWorkbookGerencial(modelo, modo = 'analitico', xlsxLib = null) {
    const X = xlsxLib || (typeof XLSX !== 'undefined' ? XLSX : null);
    if (!X) throw new Error('Biblioteca SheetJS (XLSX) não carregada.');

    const wb = X.utils.book_new();
    const id = modelo.identificacao;
    const ex = modelo.executivo;
    const sec = modelo.secoes;
    const ehAnalitico = modo === 'analitico';

    // Aba 1: Resumo Executivo (sempre incluída se marcada ou como fallback se todas desmarcadas)
    if (sec.executivo || Object.values(sec).every(v => !v)) {
      const linhasExec = [
        ['RELATÓRIO EXECUTIVO DE INVENTÁRIO'],
        ['Identificação do Inventário', sanitizarCelulaExcel(id.nome)],
        ['Data de Realização', id.dataFormatada],
        ['Responsável', sanitizarCelulaExcel(id.responsavel)],
        ['Situação', id.situacao],
        ['Escopo', id.escopo],
        ['Filtros Aplicados', sanitizarCelulaExcel(modelo.descricaoFiltros)],
        [],
        ['INDICADOR EXECUTIVO', 'VALOR', 'DETALHAMENTO'],
        ['Quantidade de SKUs Cadastrados', ex.qtdSkus, `${fmtNum(ex.skusCorretos)} corretos (${fmtNum(ex.skusInventariados)} com contagem)`],
        ['Progresso da Contagem (%)', Number(ex.progressoPct.toFixed(1)), '% de SKUs cadastrados com leitura'],
        ['Acuracidade Física (%)', Number(ex.acuracidadeFisicaPct.toFixed(1)), `${fmtNum(ex.skusCorretos)} / ${fmtNum(ex.qtdSkus)} SKUs`],
        ['Acuracidade Financeira (%)', Number(ex.acuracidadeFinanceiraPct.toFixed(1)), 'Aderência sobre o valor total inventariado'],
        ['Valor Total Inventariado (R$)', ex.valorTotalInventariado, 'Patrimônio cadastrado no escopo'],
        ['Valor do Estoque Contado (R$)', ex.valorTotalContado, `${fmtNum(ex.totalUnidadesContadas)} un. efetivas (${fmtNum(ex.totalUnidadesBipadasBrutas)} bipadas originais)`],
        ['Produtos Ajustados / Estornados', ex.totalProdutosAjustados, 'SKUs com ajuste manual ou estorno registrado'],
        ['Valor Total das Divergências — Absoluto (R$)', ex.valorTotalDivergenciasAbs, 'Soma absoluta |Dif R$| dos cadastrados'],
        ['Saldo Líquido das Divergências (R$)', ex.saldoLiquidoVal, `${ex.saldoLiquidoUn > 0 ? '+' : ''}${fmtNum(ex.saldoLiquidoUn)} unidades`],
        ['Percentual de Faltas — SKUs (%)', ex.pctFaltasSkus, `${fmtNum(ex.qtdFaltasTotal)} itens (${fmtNum(ex.qtdFaltaParcial)} parcial + ${fmtNum(ex.qtdNaoContado)} não contados)`],
        ['Total Faltas (R$)', ex.totalFaltaVal, `${fmtPct(ex.pctFaltasValor)} sobre o patrimônio`],
        ['Percentual de Sobras — SKUs Cadastrados (%)', ex.pctSobrasSkus, `${fmtNum(ex.qtdSobraCadastro)} cadastrados + ${fmtNum(ex.qtdNaoCadastrado)} avulsos`],
        ['Total Sobras (R$)', ex.totalSobraVal, `${fmtPct(ex.pctSobrasValor)} sobre o patrimônio`]
      ];
      const wsExec = X.utils.aoa_to_sheet(linhasExec);
      ['B2', 'B4', 'B7'].forEach(ref => {
        if (wsExec[ref]) { wsExec[ref].t = 's'; wsExec[ref].z = '@'; }
      });
      wsExec['!cols'] = [{ wch: 42 }, { wch: 24 }, { wch: 48 }];
      X.utils.book_append_sheet(wb, wsExec, 'Resumo_Executivo');
    }

    // Aba 2: Análise Gerencial e Categorias
    if (sec.gerencial) {
      const linhasGer = [
        ['ANÁLISE GERENCIAL E INTERPRETAÇÃO OBJETIVA'],
        ['Tema', 'Severidade', 'Conclusão', 'Evidência Baseada nos Dados Reais'],
        ...modelo.analiseGerencial.map(ins => [
          sanitizarCelulaExcel(ins.tema),
          ins.severidade.toUpperCase(),
          sanitizarCelulaExcel(ins.titulo),
          sanitizarCelulaExcel(ins.texto)
        ]),
        [],
        ['DESEMPENHO POR CATEGORIA / SETOR'],
        ['Categoria', 'Total SKUs', 'SKUs Divergentes', 'Índice Divergência (%)', 'Faltas (SKUs)', 'Sobras (SKUs)', 'Impacto Absoluto (R$)', 'Saldo Líquido (R$)'],
        ...modelo.setoresDivergencias.map(s => [
          sanitizarCelulaExcel(s.categoria),
          s.totalSkus,
          s.divergentes,
          s.indiceDivergenciaPct,
          s.faltas,
          s.sobras,
          s.impactoAbsVal,
          s.saldoVal
        ])
      ];
      const wsGer = X.utils.aoa_to_sheet(linhasGer);
      wsGer['!cols'] = [{ wch: 26 }, { wch: 14 }, { wch: 40 }, { wch: 76 }, { wch: 14 }, { wch: 14 }, { wch: 20 }, { wch: 18 }];
      X.utils.book_append_sheet(wb, wsGer, 'Analise_Gerencial');
    }

    // Aba 3: Rankings e Curva ABC
    if (sec.rankings) {
      const cabRank = ['Tipo Ranking', '#', 'Código Interno', 'EAN', 'Descrição', 'Categoria', 'Localização', 'Estoque', 'Contado', 'Dif (Un)', 'Dif (R$)', 'Status', 'Curva ABC'];
      const linhasRank = [
        ['CURVA ABC DAS DIVERGÊNCIAS'],
        ['Classe', 'Critério', 'Qtd SKUs', '% SKUs', 'Impacto Absoluto (R$)', '% Impacto'],
        ...modelo.rankings.curvaAbc.map(c => [c.classe, c.faixa, c.qtdItens, c.pctItens, c.impactoVal, c.pctImpacto]),
        [],
        cabRank
      ];
      const empilhar = (rotulo, lista) => {
        lista.slice(0, ehAnalitico ? 20 : 10).forEach((d, idx) => {
          linhasRank.push([
            rotulo, idx + 1, sanitizarCelulaExcel(d.codigo), sanitizarCelulaExcel(d.ean),
            sanitizarCelulaExcel(d.descricao), sanitizarCelulaExcel(d.categoria), sanitizarCelulaExcel(d.localizacao),
            d.qtdEstoque, d.qtdContada, d.difQtd, d.difValor, d.status, d.curvaAbc
          ]);
        });
      };
      empilhar('MAIOR_IMPACTO', modelo.rankings.maiorImpacto);
      empilhar('RANKING_FALTAS', modelo.rankings.faltas);
      empilhar('RANKING_SOBRAS', modelo.rankings.sobras);

      const wsRank = X.utils.aoa_to_sheet(linhasRank);
      formatarColunasTextoSheet(wsRank, [2, 3, 4, 5, 6, 11, 12], X);
      wsRank['!cols'] = [{ wch: 18 }, { wch: 6 }, { wch: 16 }, { wch: 18 }, { wch: 40 }, { wch: 18 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 14 }, { wch: 15 }, { wch: 10 }];
      X.utils.book_append_sheet(wb, wsRank, 'Rankings_CurvaABC');
    }

    // Aba 4: Recorrências Históricas (se marcada e houver dados)
    if (sec.recorrentes && modelo.produtosRecorrentes.length > 0) {
      const linhasRec = [
        ['Código', 'EAN', 'Descrição', 'Inventários c/ Divergência', 'Total Ciclos', 'Faltas Acum. (Un)', 'Sobras Acum. (Un)', 'Impacto Acum. |R$|', 'Saldo Líquido Acum. (R$)'],
        ...modelo.produtosRecorrentes.map(r => [
          sanitizarCelulaExcel(r.codigo), sanitizarCelulaExcel(r.ean), sanitizarCelulaExcel(r.descricao),
          r.qtdInventariosComDivergencia, r.totalInventariosComparados,
          r.unidadesFaltaAcumuladas, r.unidadesSobraAcumuladas,
          r.impactoFinanceiroAcumuladoAbs, r.saldoFinanceiroAcumulado
        ])
      ];
      const wsRec = X.utils.aoa_to_sheet(linhasRec);
      formatarColunasTextoSheet(wsRec, [0, 1, 2], X);
      wsRec['!cols'] = [{ wch: 16 }, { wch: 18 }, { wch: 40 }, { wch: 22 }, { wch: 14 }, { wch: 18 }, { wch: 18 }, { wch: 20 }, { wch: 22 }];
      X.utils.book_append_sheet(wb, wsRec, 'Recorrencias');
    }

    // Aba 5: Sem Identificação ou Localização
    if (sec.semLocalizacao && (modelo.produtosSemIdentificacao.length > 0 || modelo.produtosSemLocalizacao.length > 0)) {
      const linhasSem = [
        ['Tipo', 'Código', 'EAN', 'Descrição', 'Categoria', 'Localização', 'Estoque', 'Contado'],
        ...modelo.produtosSemIdentificacao.map(p => [
          'SEM_IDENTIFICACAO_CADASTRAL', sanitizarCelulaExcel(p.codigo), sanitizarCelulaExcel(p.ean),
          sanitizarCelulaExcel(p.descricao), sanitizarCelulaExcel(p.categoria), sanitizarCelulaExcel(p.localizacao),
          p.qtdEstoque, p.qtdContada
        ]),
        ...modelo.produtosSemLocalizacao.map(p => [
          'SEM_LOCALIZACAO', sanitizarCelulaExcel(p.codigo), sanitizarCelulaExcel(p.ean),
          sanitizarCelulaExcel(p.descricao), sanitizarCelulaExcel(p.categoria || '-'), sanitizarCelulaExcel(p.localizacao || '-'),
          Number(p.qtdEstoque) || 0, Number(p.qtdContada) || 0
        ])
      ];
      const wsSem = X.utils.aoa_to_sheet(linhasSem);
      formatarColunasTextoSheet(wsSem, [0, 1, 2, 3, 4, 5], X);
      wsSem['!cols'] = [{ wch: 28 }, { wch: 16 }, { wch: 18 }, { wch: 42 }, { wch: 18 }, { wch: 16 }, { wch: 12 }, { wch: 12 }];
      X.utils.book_append_sheet(wb, wsSem, 'Sem_Ident_Local');
    }

    // Aba 6: Auditoria por Endereços Físicos (se aplicável)
    if (sec.enderecos && modelo.analiseEnderecos) {
      const linhasEnd = [
        ['Endereço', 'Hierarquia', 'Situação', 'SKUs Esperados', 'SKUs Conferidos', 'Não Previstos', 'Divergências', 'Impacto Absoluto (R$)', 'Saldo Líquido (R$)'],
        ...modelo.analiseEnderecos.analiseEnderecos.map(e => [
          sanitizarCelulaExcel(e.codigo), sanitizarCelulaExcel(e.resumoNiveis),
          e.concluido ? 'Concluído' : (e.inventariado ? 'Em contagem' : 'Pendente'),
          e.skusEsperados, e.skusEsperadosConferidos, e.skusNaoPrevistos,
          e.qtdDivergencias, e.impactoFinanceiroAbs, e.saldoFinanceiroLiquido
        ])
      ];
      const wsEnd = X.utils.aoa_to_sheet(linhasEnd);
      formatarColunasTextoSheet(wsEnd, [0, 1, 2], X);
      wsEnd['!cols'] = [{ wch: 22 }, { wch: 36 }, { wch: 15 }, { wch: 15 }, { wch: 16 }, { wch: 15 }, { wch: 14 }, { wch: 20 }, { wch: 18 }];
      X.utils.book_append_sheet(wb, wsEnd, 'Auditoria_Enderecos');
    }

    // Aba 7: Base Analítica Completa (modo analítico + seção habilitada)
    if (ehAnalitico && sec.tabelaDetalhada) {
      const linhasDet = [
        ['Código Interno', 'EAN', 'Descrição', 'Categoria', 'Localização', 'Qtd Estoque', 'Qtd Contada', 'Dif (Un)', 'Custo Unitário (R$)', 'Dif (R$)', 'Dif (%)', 'Status', 'Curva ABC'],
        ...modelo.itensFiltrados.map(d => [
          sanitizarCelulaExcel(d.codigo), sanitizarCelulaExcel(d.ean), sanitizarCelulaExcel(d.descricao),
          sanitizarCelulaExcel(d.categoria), sanitizarCelulaExcel(d.localizacao),
          d.qtdEstoque, d.qtdContada, d.difQtd, d.custoUnitario, d.difValor,
          Number(d.difPct.toFixed(2)), d.status, d.curvaAbc
        ])
      ];
      const wsDet = X.utils.aoa_to_sheet(linhasDet);
      formatarColunasTextoSheet(wsDet, [0, 1, 2, 3, 4, 11, 12], X);
      wsDet['!cols'] = [
        { wch: 16 }, { wch: 18 }, { wch: 44 }, { wch: 18 }, { wch: 14 },
        { wch: 12 }, { wch: 12 }, { wch: 11 }, { wch: 16 }, { wch: 15 }, { wch: 10 }, { wch: 16 }, { wch: 10 }
      ];
      X.utils.book_append_sheet(wb, wsDet, 'Base_Analitica');
    }

    return wb;
  }

  /* ------------------------------------------------------------------
     6. Carregamento de Dados Reais do Banco e Controlador da Interface
     ------------------------------------------------------------------ */

  async function carregarModeloDoInventarioAtivo(dbRef) {
    const db = _DB(dbRef);
    const ativo = typeof App !== 'undefined' ? await App.obterAtivo() : null;
    if (!ativo) return null;

    const [produtos, bipagens, ajustes, todosInventarios, enderecos, vinculosEndereco, escopoEnderecos] = await Promise.all([
      db.getAll('produtos', 'inventarioId', ativo.id),
      db.getAll('bipagens', 'inventarioId', ativo.id),
      db.getAll('ajustesContagem', 'inventarioId', ativo.id),
      db.getAll('inventarios'),
      db.getAll('enderecos'),
      db.getAll('vinculosEndereco', 'inventarioId', ativo.id),
      db.getAll('enderecosInventario', 'inventarioId', ativo.id)
    ]);

    // Prepara snapshots apenas dos inventários finalizados para comparativo e recorrência reais
    const ComparativoMod = _Comparativo();
    const finalizados = todosInventarios.filter(i => i.status === 'encerrado');
    const snapshotsHistoricoFinalizados = [];
    if (ComparativoMod && finalizados.length > 0) {
      for (let i = 0; i < finalizados.length; i++) {
        const invF = finalizados[i];
        const [pF, bF, aF] = invF.id === ativo.id
          ? [produtos, bipagens, ajustes]
          : await Promise.all([
              db.getAll('produtos', 'inventarioId', invF.id),
              db.getAll('bipagens', 'inventarioId', invF.id),
              db.getAll('ajustesContagem', 'inventarioId', invF.id)
            ]);
        snapshotsHistoricoFinalizados.push(
          ComparativoMod.prepararSnapshotInventario(invF, pF, bF, { categoria: estado.categoria, ajustes: aF })
        );
      }
    }

    return {
      produtosOriginais: produtos,
      modelo: montarDadosRelatorioGerencial({
        inventario: ativo,
        produtos,
        bipagens,
        ajustes,
        filtros: {
          dataDe: estado.dataDe,
          dataAte: estado.dataAte,
          categoria: estado.categoria,
          status: estado.status,
          curvaAbc: estado.curvaAbc
        },
        responsavel: estado.responsavel,
        secoes: estado.secoes,
        snapshotsHistoricoFinalizados,
        enderecos,
        vinculosEndereco,
        escopoEnderecos
      })
    };
  }

  function inicializar() {
    if (estado.eventosLigados || typeof document === 'undefined') return;
    ligarEventosUI();
    estado.eventosLigados = true;
  }

  function ligarEventosUI() {
    const secRel = $('#tela-relatorios');
    if (!secRel) return;

    const inpResp = $('#rel-ger-responsavel');
    if (inpResp) {
      inpResp.addEventListener('input', () => {
        estado.responsavel = inpResp.value || '';
        atualizarPreviaGerencialUI();
      });
    }

    ['#rel-ger-de', '#rel-ger-ate', '#rel-ger-categoria', '#rel-ger-status', '#rel-ger-abc'].forEach(selId => {
      const el = $(selId);
      if (el) {
        el.addEventListener('change', () => {
          estado.dataDe = ($('#rel-ger-de') || {}).value || '';
          estado.dataAte = ($('#rel-ger-ate') || {}).value || '';
          estado.categoria = ($('#rel-ger-categoria') || {}).value || 'TODAS';
          estado.status = ($('#rel-ger-status') || {}).value || 'TODOS';
          estado.curvaAbc = ($('#rel-ger-abc') || {}).value || 'TODAS';
          atualizarPreviaGerencialUI();
        });
      }
    });

    const btnLimpar = $('#btn-rel-ger-limpar');
    if (btnLimpar) {
      btnLimpar.addEventListener('click', () => {
        estado.dataDe = '';
        estado.dataAte = '';
        estado.categoria = 'TODAS';
        estado.status = 'TODOS';
        estado.curvaAbc = 'TODAS';
        if ($('#rel-ger-de')) $('#rel-ger-de').value = '';
        if ($('#rel-ger-ate')) $('#rel-ger-ate').value = '';
        if ($('#rel-ger-categoria')) $('#rel-ger-categoria').value = 'TODAS';
        if ($('#rel-ger-status')) $('#rel-ger-status').value = 'TODOS';
        if ($('#rel-ger-abc')) $('#rel-ger-abc').value = 'TODAS';
        atualizarPreviaGerencialUI();
      });
    }

    $$('input[data-rel-secao]').forEach(chk => {
      chk.addEventListener('change', () => {
        estado.secoes[chk.dataset.relSecao] = chk.checked;
      });
    });

    const btnPdfRes = $('#btn-rel-pdf-resumido');
    const btnPdfAna = $('#btn-rel-pdf-analitico');
    const btnXlsRes = $('#btn-rel-xlsx-resumido');
    const btnXlsAna = $('#btn-rel-xlsx-analitico');

    if (btnPdfRes) btnPdfRes.addEventListener('click', () => exportarGerencial('resumido', 'pdf'));
    if (btnPdfAna) btnPdfAna.addEventListener('click', () => exportarGerencial('analitico', 'pdf'));
    if (btnXlsRes) btnXlsRes.addEventListener('click', () => exportarGerencial('resumido', 'xlsx'));
    if (btnXlsAna) btnXlsAna.addEventListener('click', () => exportarGerencial('analitico', 'xlsx'));
  }

  async function aoAbrirTela() {
    await atualizarPreviaGerencialUI();
  }

  async function atualizarPreviaGerencialUI() {
    const carga = await carregarModeloDoInventarioAtivo();
    const boxPrevia = $('#rel-ger-previa-box');
    if (!carga || !carga.modelo) {
      ultimoModeloRelatorio = null;
      if (boxPrevia) boxPrevia.style.display = 'none';
      return;
    }

    // Popula select de categorias com base nos produtos reais do inventário
    const selCat = $('#rel-ger-categoria');
    if (selCat) {
      const cats = [...new Set(carga.produtosOriginais.map(p => String(p.categoria || 'Geral').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
      if (estado.categoria !== 'TODAS' && !cats.includes(estado.categoria)) {
        estado.categoria = 'TODAS';
      }
      selCat.innerHTML = '<option value="TODAS">Todas as categorias</option>' +
        cats.map(c => `<option value="${esc(c)}" ${estado.categoria === c ? 'selected' : ''}>${esc(c)}</option>`).join('');
    }

    const modelo = carga.modelo;
    ultimoModeloRelatorio = modelo;
    if (!boxPrevia) return;
    boxPrevia.style.display = 'block';

    const ex = modelo.executivo;
    const setTxt = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };

    setTxt('#rel-prev-skus', fmtNum(ex.qtdSkus));
    setTxt('#rel-prev-fisica', fmtPct(ex.acuracidadeFisicaPct));
    setTxt('#rel-prev-financeira', fmtPct(ex.acuracidadeFinanceiraPct));
    setTxt('#rel-prev-patrimonio', fmtMoeda(ex.valorTotalInventariado));
    setTxt('#rel-prev-divergencia', fmtMoeda(ex.valorTotalDivergenciasAbs));
    setTxt('#rel-prev-faltas-sobras', `Faltas: ${fmtPct(ex.pctFaltasSkus)} · Sobras: ${fmtPct(ex.pctSobrasSkus)}`);

    const elInsights = $('#rel-prev-insights');
    if (elInsights) {
      elInsights.innerHTML = modelo.analiseGerencial.map(ins => `
        <div class="rel-prev-insight rel-sev-${esc(ins.severidade)}">
          <strong>[${esc(ins.tema)}] ${esc(ins.titulo)}:</strong> ${esc(ins.texto)}
        </div>
      `).join('');
    }
  }

  async function exportarGerencial(modo = 'resumido', formato = 'pdf') {
    const algumaSecaoMarcada = Object.values(estado.secoes).some(Boolean);
    if (!algumaSecaoMarcada) {
      toast('Selecione ao menos uma seção para gerar o relatório.', true);
      return;
    }

    const carga = await carregarModeloDoInventarioAtivo();
    if (!carga || !carga.modelo) {
      toast('Selecione um inventário ativo primeiro.', true);
      return;
    }
    const modelo = carga.modelo;

    if (formato === 'pdf') {
      const html = gerarHtmlRelatorioImpressao(modelo, modo);
      const win = window.open('', '_blank');
      if (!win) {
        toast('Permita pop-ups no navegador para abrir o relatório pronto para impressão/PDF.', true);
        return;
      }
      win.document.open();
      win.document.write(html);
      win.document.close();
      toast(`Relatório ${modo === 'analitico' ? 'Analítico Completo' : 'Executivo Resumido'} pronto para impressão/PDF.`);
      return;
    }

    try {
      const wb = construirWorkbookGerencial(modelo, modo);
      const nomeLimpo = String(modelo.identificacao.nome || 'inventario').replace(/[^a-zA-Z0-9_-]/g, '_');
      const sufixo = modo === 'analitico' ? 'analitico_completo' : 'executivo_resumido';
      XLSX.writeFile(wb, `relatorio_${sufixo}_${nomeLimpo}.xlsx`);
      toast(`Excel ${modo === 'analitico' ? 'Analítico Completo' : 'Executivo Resumido'} exportado com sucesso!`);
    } catch (err) {
      toast('Erro ao exportar Excel gerencial: ' + err.message, true);
    }
  }

  return {
    SECOES_PADRAO,
    inicializar,
    aoAbrirTela,
    filtrarItensRelatorio,
    montarDadosRelatorioGerencial,
    gerarInterpretacaoGerencial,
    gerarGraficosSvgImpressao,
    gerarHtmlRelatorioImpressao,
    construirWorkbookGerencial,
    exportarGerencial
  };
})();

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    Relatorios.inicializar();
    UI.aoMudarTela((tela) => {
      if (tela === 'relatorios') {
        Relatorios.aoAbrirTela();
      }
    });
  });
}

if (typeof module !== 'undefined') {
  module.exports = Relatorios;
}
