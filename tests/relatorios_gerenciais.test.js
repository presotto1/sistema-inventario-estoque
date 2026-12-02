const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('../lib/xlsx.full.min.js');
const Analise = require('../js/analise.js');
const Comparativo = require('../js/comparativo.js');
const Relatorios = require('../js/relatorios.js');

describe('Relatórios Gerenciais — Conferência Exata de Cálculos, Filtros e Imutabilidade', () => {
  it('bate 100% com Analise.calcularResumo, respeita filtros e não altera registros originais', () => {
    const inventario = { id: 10, nome: 'Inventário Q2 2026', data: '2026-06-15', status: 'encerrado' };
    const produtos = [
      { id: 1, inventarioId: 10, codigo: '00001', ean: '0789000000018', descricao: 'Café Especial 1kg', categoria: 'Mercearia', localizacao: 'A-01-1', qtdEstoque: 20, custoUnitario: 50 },
      { id: 2, inventarioId: 10, codigo: '00002', ean: '0789000000025', descricao: 'Azeite Extra Virgem', categoria: 'Mercearia', localizacao: '-', qtdEstoque: 10, custoUnitario: 40 },
      { id: 3, inventarioId: 10, codigo: '00003', ean: '0789000000032', descricao: 'Água Mineral 500ml', categoria: 'Bebidas', localizacao: 'B-01-1', qtdEstoque: 100, custoUnitario: 2 },
      { id: 4, inventarioId: 10, codigo: '00004', ean: '0789000000049', descricao: 'Vinho Tinto', categoria: 'Bebidas', localizacao: 'B-02-1', qtdEstoque: 5, custoUnitario: 60 }
    ];
    const bipagens = [
      { id: 1, inventarioId: 10, ean: '0789000000018', quantidade: 14, operador: 'OP01 — Ana', dataHora: '2026-06-15T09:00:00.000Z' }, // falta -6 * 50 = -300
      { id: 2, inventarioId: 10, ean: '0789000000025', quantidade: 10, operador: 'OP01 — Ana', dataHora: '2026-06-15T09:10:00.000Z' }, // OK
      { id: 3, inventarioId: 10, ean: '0789000000032', quantidade: 110, operador: 'OP02 — Carlos', dataHora: '2026-06-15T10:00:00.000Z' }, // sobra +10 * 2 = +20
      // 00004 não contado: -5 * 60 = -300
      { id: 4, inventarioId: 10, ean: '0789999999999', quantidade: 2, operador: 'OP02 — Carlos', dataHora: '2026-06-15T11:00:00.000Z' } // avulso
    ];

    const snapProds = JSON.parse(JSON.stringify(produtos));
    const snapBips = JSON.parse(JSON.stringify(bipagens));

    const modelo = Relatorios.montarDadosRelatorioGerencial({
      inventario,
      produtos,
      bipagens,
      responsavel: 'Coordenação Logística'
    });

    // Imutabilidade rigorosa
    assert.deepEqual(produtos, snapProds);
    assert.deepEqual(bipagens, snapBips);

    // Conferência exata contra o motor oficial Analise
    const cruzadosOficial = Analise.cruzarDados(produtos, bipagens);
    const resumoOficial = Analise.calcularResumo(cruzadosOficial);

    assert.equal(modelo.executivo.qtdSkus, resumoOficial.totalCadastrados);
    assert.equal(modelo.executivo.acuracidadeFisicaPct, Number(resumoOficial.acuraciaPct));
    assert.equal(modelo.executivo.acuracidadeFinanceiraPct, Number(resumoOficial.acuracidadeFinanceiraPct));
    assert.equal(modelo.executivo.valorTotalInventariado, resumoOficial.valorTotalEstoque);
    assert.equal(modelo.executivo.valorTotalDivergenciasAbs, resumoOficial.totalDivergenciaAbsVal);
    assert.equal(modelo.executivo.saldoLiquidoVal, resumoOficial.saldoVal);
    assert.equal(modelo.identificacao.responsavel, 'Coordenação Logística');

    // Percentuais de faltas e sobras: 2 faltas em 4 SKUs = 50%, 1 sobra cadastrada em 4 SKUs = 25%
    assert.equal(modelo.executivo.pctFaltasSkus, 50);
    assert.equal(modelo.executivo.pctSobrasSkus, 25);

    // Produtos sem identificação (1 avulso) e sem localização cadastrada (00002 com '-')
    assert.equal(modelo.produtosSemIdentificacao.length, 1);
    assert.equal(modelo.produtosSemLocalizacao.length, 1);
    assert.equal(modelo.produtosSemLocalizacao[0].codigo, '00002');

    // Respeito aos filtros aplicados (categoria = 'Mercearia')
    const modeloMerc = Relatorios.montarDadosRelatorioGerencial({
      inventario,
      produtos,
      bipagens,
      filtros: { categoria: 'Mercearia' }
    });
    assert.equal(modeloMerc.executivo.qtdSkus, 2);
    assert.equal(modeloMerc.executivo.acuracidadeFisicaPct, 50);
    assert.equal(modeloMerc.executivo.valorTotalDivergenciasAbs, 300);
  });
});

describe('Relatórios Gerenciais — Análise Gerencial Objetiva, Histórico e Endereços', () => {
  it('gera interpretação baseada em dados reais (com e sem histórico/endereços) sem fabricar dados', () => {
    const invAnt = { id: 1, nome: 'Inventário Q1', data: '2026-03-15', status: 'encerrado' };
    const invAtual = { id: 2, nome: 'Inventário Q2', data: '2026-06-15', status: 'encerrado' };

    const prodsAnt = [
      { id: 1, inventarioId: 1, codigo: 'P001', ean: '0789111111111', descricao: 'Item Crítico A', categoria: 'Mercearia', localizacao: 'R01', qtdEstoque: 10, custoUnitario: 100 },
      { id: 2, inventarioId: 1, codigo: 'P002', ean: '0789222222222', descricao: 'Item Estável B', categoria: 'Bebidas', localizacao: 'R02', qtdEstoque: 10, custoUnitario: 10 }
    ];
    const bipsAnt = [
      { id: 1, inventarioId: 1, ean: '0789111111111', quantidade: 5, local: 'R01' }, // falta -500
      { id: 2, inventarioId: 1, ean: '0789222222222', quantidade: 10, local: 'R02' } // OK
    ];

    const prodsAtual = [
      { id: 3, inventarioId: 2, codigo: 'P001', ean: '0789111111111', descricao: 'Item Crítico A', categoria: 'Mercearia', localizacao: 'R01', qtdEstoque: 10, custoUnitario: 100 },
      { id: 4, inventarioId: 2, codigo: 'P002', ean: '0789222222222', descricao: 'Item Estável B', categoria: 'Bebidas', localizacao: 'R02', qtdEstoque: 10, custoUnitario: 10 }
    ];
    const bipsAtual = [
      { id: 3, inventarioId: 2, ean: '0789111111111', quantidade: 8, local: 'R01' }, // falta -200 (melhorou mas recorrente!)
      { id: 4, inventarioId: 2, ean: '0789222222222', quantidade: 10, local: 'R02' } // OK
    ];

    // Sem histórico nem endereços -> NÃO fabrica comparação anterior nem auditoria de endereços
    const modeloSemHist = Relatorios.montarDadosRelatorioGerencial({
      inventario: invAtual,
      produtos: prodsAtual,
      bipagens: bipsAtual
    });
    assert.equal(modeloSemHist.comparacaoAnterior, null);
    assert.equal(modeloSemHist.analiseEnderecos, null);
    assert.equal(modeloSemHist.analiseGerencial.some(i => i.tema === 'Evolução Histórica'), false);
    assert.equal(modeloSemHist.analiseGerencial.some(i => i.tema === 'Auditoria de Endereçamento'), false);

    // Com histórico finalizado + endereçamento real -> inclui variação exata e reincidência real
    const snaps = [
      Comparativo.prepararSnapshotInventario(invAnt, prodsAnt, bipsAnt),
      Comparativo.prepararSnapshotInventario(invAtual, prodsAtual, bipsAtual)
    ];
    const modeloCompleto = Relatorios.montarDadosRelatorioGerencial({
      inventario: invAtual,
      produtos: prodsAtual,
      bipagens: bipsAtual,
      snapshotsHistoricoFinalizados: snaps,
      enderecos: [{ id: 1, codigo: 'R01', rua: '01', status: 'ativo' }],
      vinculosEndereco: [{ id: 1, inventarioId: 2, ean: '0789111111111', enderecoId: 1, enderecoCodigo: 'R01', qtdEsperada: 10 }],
      escopoEnderecos: [{ id: 1, inventarioId: 2, enderecoId: 1, enderecoCodigo: 'R01', ordem: 1, statusContagem: 'concluido' }]
    });

    assert.ok(modeloCompleto.comparacaoAnterior);
    assert.equal(modeloCompleto.comparacaoAnterior.deltaDivergenciaAbsVal, -300); // caiu de 500 para 200
    assert.equal(modeloCompleto.produtosRecorrentes.length, 1);
    assert.equal(modeloCompleto.produtosRecorrentes[0].codigo, 'P001');
    assert.equal(modeloCompleto.analiseGerencial.some(i => i.tema === 'Evolução Histórica'), true);
    assert.equal(modeloCompleto.analiseGerencial.some(i => i.tema === 'Reincidência de SKUs'), true);
    assert.equal(modeloCompleto.analiseGerencial.some(i => i.tema === 'Auditoria de Endereçamento'), true);
  });
});

describe('Relatórios Gerenciais — Exportação PDF (HTML A4), Excel (.xlsx) e Seleção de Seções', () => {
  it('gera HTML A4 com cabeçalho, rodapé, numeração de páginas e respeita seções selecionadas', () => {
    const inventario = { id: 5, nome: 'Auditoria CD Sul', data: '2026-07-01', status: 'aberto' };
    const produtos = [
      { id: 1, inventarioId: 5, codigo: '00123', ean: '0789123456789', descricao: 'Produto Alpha', categoria: 'Geral', localizacao: 'A-01', qtdEstoque: 10, custoUnitario: 25 }
    ];
    const bipagens = [
      { id: 1, inventarioId: 5, ean: '0789123456789', quantidade: 7, operador: 'OP01 — Ana' }
    ];

    const modeloRes = Relatorios.montarDadosRelatorioGerencial({
      inventario,
      produtos,
      bipagens,
      secoes: {
        executivo: true,
        gerencial: true,
        graficos: false, // desmarcado propositalmente
        rankings: true,
        recorrentes: false,
        semLocalizacao: false,
        enderecos: false,
        tabelaDetalhada: true
      }
    });

    const htmlResumido = Relatorios.gerarHtmlRelatorioImpressao(modeloRes, 'resumido');
    assert.ok(htmlResumido.includes('@page'));
    assert.ok(htmlResumido.includes('size: A4 portrait'));
    assert.ok(htmlResumido.includes('counter(page)'));
    assert.ok(htmlResumido.includes('counter(pages)'));
    assert.ok(htmlResumido.includes('Indicadores Executivos'));
    assert.ok(!htmlResumido.includes('Visão Gráfica Consolidada'), 'Seção graficos desmarcada não deve aparecer');
    assert.ok(!htmlResumido.includes('Anexo Analítico'), 'Versão resumida não deve incluir anexo analítico completo');

    const htmlAnalitico = Relatorios.gerarHtmlRelatorioImpressao(modeloRes, 'analitico');
    assert.ok(htmlAnalitico.includes('Anexo Analítico'), 'Versão analítica deve incluir tabela detalhada');
    assert.ok(htmlAnalitico.includes('0789123456789'), 'EAN com zero à esquerda preservado no HTML A4');

    // Testa Excel multi-abas com SheetJS real preservando EAN como texto ('s' / '@')
    const wbRes = Relatorios.construirWorkbookGerencial(modeloRes, 'resumido', XLSX);
    assert.ok(wbRes.SheetNames.includes('Resumo_Executivo'));
    assert.ok(wbRes.SheetNames.includes('Analise_Gerencial'));
    assert.ok(wbRes.SheetNames.includes('Rankings_CurvaABC'));
    assert.ok(!wbRes.SheetNames.includes('Base_Analitica'));

    const wbAna = Relatorios.construirWorkbookGerencial(modeloRes, 'analitico', XLSX);
    assert.ok(wbAna.SheetNames.includes('Base_Analitica'));
    const wsBase = wbAna.Sheets['Base_Analitica'];
    assert.equal(wsBase['A2'].v, '00123');
    assert.equal(wsBase['A2'].t, 's');
    assert.equal(wsBase['A2'].z, '@');
    assert.equal(wsBase['B2'].v, '0789123456789');
    assert.equal(wsBase['B2'].t, 's');
    assert.equal(wsBase['B2'].z, '@');
  });
});
