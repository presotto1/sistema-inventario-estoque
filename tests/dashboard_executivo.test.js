const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const XLSX = require('../lib/xlsx.full.min.js');
const { normalizarEan, normalizarCodigo } = require('../js/ui.js');
const { parseQuantidade, parseCusto } = require('../js/importar.js');
const {
  cruzarProdutosContagens,
  cruzarDados,
  calcularResumo,
  filtrarBipagensPorPeriodo,
  filtrarItensDashboard,
  calcularAgregacoesDashboard
} = require('../js/analise.js');

const DIR_DADOS = path.join(__dirname, '..', 'dados_teste');

function carregarDataset500() {
  const buf = fs.readFileSync(path.join(DIR_DADOS, 'estoque_teste_500.xlsx'));
  const wb = XLSX.read(buf, { type: 'buffer', raw: false, cellText: true, codepage: 65001 });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const matriz = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });

  const produtos = [];
  for (let i = 1; i < matriz.length; i++) {
    const l = matriz[i];
    if (l.every(c => String(c ?? '').trim() === '')) continue;
    produtos.push({
      id: i,
      inventarioId: 1,
      codigo: normalizarCodigo(l[0]),
      ean: normalizarEan(l[1]),
      descricao: String(l[2] ?? '').trim(),
      categoria: String(l[3] ?? '').trim(),
      localizacao: String(l[4] ?? '').trim().toUpperCase(),
      qtdEstoque: parseQuantidade(l[5]).valor,
      custoUnitario: parseCusto(l[6]).valor
    });
  }

  const bipagens = fs.readFileSync(path.join(DIR_DADOS, 'bipagens_teste.txt'), 'utf8')
    .split(/\r?\n/)
    .map(l => normalizarEan(l))
    .filter(Boolean)
    .map((ean, idx) => ({
      id: idx + 1,
      inventarioId: 1,
      ean,
      quantidade: 1,
      dataHora: idx < 7000 ? '2026-12-01T10:00:00.000Z' : '2026-12-02T15:00:00.000Z'
    }));

  return { produtos, bipagens };
}

describe('Dashboard Executivo — Consistência com Relatórios e Cenário Oficial 500 SKUs', () => {
  const { produtos, bipagens } = carregarDataset500();

  it('garante consistência 100% exata entre os 7 KPIs do Dashboard e calcularResumo dos Relatórios', async () => {
    const cruzados = await cruzarProdutosContagens(produtos, bipagens);
    const resumoRelatorio = calcularResumo(cruzados);
    const dash = calcularAgregacoesDashboard(cruzados);

    // Mesmos indicadores exatos entre Dashboard e Relatórios
    assert.deepEqual(dash.resumo, resumoRelatorio);

    // 7 KPIs principais validados contra os números reais do dataset de 500 SKUs
    assert.equal(dash.resumo.acuraciaPct, '75.0'); // 375 OK de 500
    assert.equal(dash.resumo.totalCadastrados, 500);
    assert.equal(dash.resumo.skusInventariados, 475); // 500 - 25 nunca bipados
    assert.equal(dash.resumo.progressoPct, '95.0'); // 475 / 500
    assert.equal(dash.resumo.totalDivergentes, 150); // 50 faltas + 25 zero + 50 sobras + 25 avulsos
    assert.ok(dash.resumo.valorTotalEstoque > 0);
    assert.ok(dash.resumo.totalDivergenciaAbsVal > 0);
    assert.ok(Number(dash.resumo.acuracidadeFinanceiraPct) > 0 && Number(dash.resumo.acuracidadeFinanceiraPct) < 100);
  });

  it('gera os 5 gráficos exclusivamente com dados reais coerentes com os totais', async () => {
    const cruzados = await cruzarProdutosContagens(produtos, bipagens);
    const dash = calcularAgregacoesDashboard(cruzados);

    // 1. Distribuição de itens
    assert.equal(dash.distribuicaoItens.total, 525);
    assert.equal(dash.distribuicaoItens.corretos, 375);
    assert.equal(dash.distribuicaoItens.faltantes, 75);
    assert.equal(dash.distribuicaoItens.excedentes, 75);

    // 2. Impacto financeiro faltas vs sobras
    assert.equal(dash.impactoFinanceiro.faltaVal, dash.resumo.totalFaltaVal);
    assert.equal(dash.impactoFinanceiro.sobraVal, dash.resumo.totalSobraVal);
    assert.equal(dash.impactoFinanceiro.saldoVal, dash.resumo.saldoVal);

    // 3. Top 10 produtos com maior impacto financeiro
    assert.equal(dash.topImpacto.length, 10);
    for (let i = 1; i < dash.topImpacto.length; i++) {
      assert.ok(
        dash.topImpacto[i - 1].impactoAbs >= dash.topImpacto[i].impactoAbs,
        'Top 10 deve estar em ordem decrescente estrita de |difValor|'
      );
    }

    // 4. Curva ABC das divergências
    const somaSkusAbc = dash.curvaAbc.classes.reduce((acc, c) => acc + c.qtd, 0);
    assert.equal(somaSkusAbc, 125); // 125 cadastrados divergentes com custo > 0
    assert.equal(dash.curvaAbc.semImpactoQtd, 25); // 25 avulsos com custo 0
    assert.equal(dash.curvaAbc.totalImpacto, dash.resumo.totalDivergenciaAbsVal);
    assert.equal(Math.round(dash.curvaAbc.classes[2].pctAcumulado), 100);

    // 5. Divergências por categoria
    assert.ok(dash.porCategoria.length > 0);
    const somaDivCategorias = dash.porCategoria.reduce((acc, c) => acc + c.qtdDivergentes, 0);
    assert.equal(somaDivCategorias, 150);
    const somaImpactoCat = Math.round(dash.porCategoria.reduce((acc, c) => acc + c.impactoAbs, 0) * 100) / 100;
    assert.equal(somaImpactoCat, dash.resumo.totalDivergenciaAbsVal);
  });
});

describe('Dashboard Executivo — Cenários Operacionais Distintos e Filtros', () => {
  it('cenário sem bipagens (0% progresso): calcula estoque real e 100% não contados sem NaN', () => {
    const produtos = [
      { id: 1, codigo: 'P1', ean: '78901', descricao: 'Item 1', categoria: 'Mercearia', qtdEstoque: 10, custoUnitario: 15 },
      { id: 2, codigo: 'P2', ean: '78902', descricao: 'Item 2', categoria: 'Bebidas', qtdEstoque: 20, custoUnitario: 5 }
    ];
    const cruzados = cruzarDados(produtos, []);
    const dash = calcularAgregacoesDashboard(cruzados);

    assert.equal(dash.resumo.totalCadastrados, 2);
    assert.equal(dash.resumo.skusInventariados, 0);
    assert.equal(dash.resumo.progressoPct, '0.0');
    assert.equal(dash.resumo.acuraciaPct, '0.0');
    assert.equal(dash.resumo.acuracidadeFinanceiraPct, '0.0');
    assert.equal(dash.resumo.valorTotalEstoque, 250);
    assert.equal(dash.resumo.totalDivergenciaAbsVal, 250);
    assert.equal(dash.distribuicaoItens.naoContados, 2);
  });

  it('cenário 100% acurado: não cria dados fictícios nos gráficos de divergência', () => {
    const produtos = [
      { id: 1, codigo: 'P1', ean: '78901', descricao: 'Item 1', categoria: 'Mercearia', qtdEstoque: 10, custoUnitario: 15 },
      { id: 2, codigo: 'P2', ean: '78902', descricao: 'Item 2', categoria: 'Bebidas', qtdEstoque: 5, custoUnitario: 20 }
    ];
    const bipagens = [
      { ean: '78901', quantidade: 10 },
      { ean: '78902', quantidade: 5 }
    ];
    const cruzados = cruzarDados(produtos, bipagens);
    const dash = calcularAgregacoesDashboard(cruzados);

    assert.equal(dash.resumo.acuraciaPct, '100.0');
    assert.equal(dash.resumo.acuracidadeFinanceiraPct, '100.0');
    assert.equal(dash.resumo.progressoPct, '100.0');
    assert.equal(dash.resumo.totalDivergentes, 0);
    assert.equal(dash.topImpacto.length, 0);
    assert.equal(dash.curvaAbc.totalImpacto, 0);
    assert.equal(dash.porCategoria.length, 0);
  });

  it('cenário vazio: retorna zeros seguros sem NaN ou exceção', () => {
    const dash = calcularAgregacoesDashboard([]);
    assert.equal(dash.resumo.acuraciaPct, '0.0');
    assert.equal(dash.resumo.acuracidadeFinanceiraPct, '0.0');
    assert.equal(dash.resumo.progressoPct, '0.0');
    assert.equal(dash.distribuicaoItens.total, 0);
    assert.equal(dash.topImpacto.length, 0);
    assert.equal(dash.porCategoria.length, 0);
  });

  it('aplica filtros de Período, Categoria e Status corretamente sobre dados reais', () => {
    const produtos = [
      { id: 1, codigo: 'P1', ean: '78901', descricao: 'Arroz', categoria: 'Mercearia', qtdEstoque: 10, custoUnitario: 20 },
      { id: 2, codigo: 'P2', ean: '78902', descricao: 'Suco', categoria: 'Bebidas', qtdEstoque: 10, custoUnitario: 10 },
      { id: 3, codigo: 'P3', ean: '78903', descricao: 'Café', categoria: 'Mercearia', qtdEstoque: 5, custoUnitario: 30 }
    ];
    const bipagens = [
      { ean: '78901', quantidade: 10, dataHora: '2026-12-01T12:00:00' },
      { ean: '78902', quantidade: 12, dataHora: '2026-12-01T12:30:00' },
      { ean: '78903', quantidade: 3, dataHora: '2026-12-05T12:00:00' }
    ];

    // Filtro de período apenas 2026-12-01 (exclui leitura de P3 em 2026-12-05)
    const bipsDia1 = filtrarBipagensPorPeriodo(bipagens, '2026-12-01', '2026-12-01');
    assert.equal(bipsDia1.length, 2);
    const cruzadosDia1 = cruzarDados(produtos, bipsDia1);
    const resumoDia1 = calcularResumo(cruzadosDia1);
    assert.equal(resumoDia1.skusInventariados, 2); // P1 e P2 lidos; P3 fica NAO_CONTADO

    // Filtro por categoria 'Mercearia'
    const todosCruzados = cruzarDados(produtos, bipagens);
    const soMercearia = filtrarItensDashboard(todosCruzados, { categoria: 'Mercearia', status: 'TODOS' });
    assert.equal(soMercearia.length, 2);
    const dashMercearia = calcularAgregacoesDashboard(soMercearia);
    assert.equal(dashMercearia.resumo.acuraciaPct, '50.0'); // P1 OK, P3 FALTA
    assert.equal(dashMercearia.porCategoria.length, 1);
    assert.equal(dashMercearia.porCategoria[0].categoria, 'Mercearia');

    // Filtro por status 'SOBRA'
    const soSobras = filtrarItensDashboard(todosCruzados, { categoria: 'TODAS', status: 'SOBRA' });
    assert.equal(soSobras.length, 1);
    assert.equal(soSobras[0].codigo, 'P2');
  });
});
