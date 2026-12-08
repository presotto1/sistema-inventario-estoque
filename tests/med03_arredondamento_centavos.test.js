const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const UI = require('../js/ui.js');
const Analise = require('../js/analise.js');
const Comparativo = require('../js/comparativo.js');
const Operadores = require('../js/operadores.js');
const Relatorios = require('../js/relatorios.js');

describe('MED-03 — Helper único de arredondamento em centavos sem erro IEEE-754', () => {
  it('UI.arredondarCentavos corrige casos críticos de ponto flutuante (1.005, -1.005, 35.855, 1.255, 0.1+0.2, -0)', () => {
    assert.equal(typeof UI.arredondarCentavos, 'function', 'UI.arredondarCentavos deve existir como helper único');
    assert.equal(UI.arredondarCentavos(1.005), 1.01);
    assert.equal(UI.arredondarCentavos(-1.005), -1.01);
    assert.equal(UI.arredondarCentavos(35.855), 35.86);
    assert.equal(UI.arredondarCentavos(1.255), 1.26);
    assert.equal(UI.arredondarCentavos(3 * 1.005), 3.02);
    assert.equal(UI.arredondarCentavos(0.1 + 0.2), 0.3);
    assert.equal(UI.arredondarCentavos(1.0049), 1);
    assert.equal(Object.is(UI.arredondarCentavos(-0), 0), true);
    assert.equal(Object.is(UI.arredondarCentavos(-0.0001), 0), true);
    assert.equal(UI.arredondarCentavos(NaN), 0);
  });

  it('Analise: difValor e totais de calcularResumo não sofrem erro de centavo em 1.005 nem divergem entre si', () => {
    // 10 produtos com custo 1,005 e falta de 1 unidade (estoque 1, contado 0)
    // + 1 produto com sobra de 1 unidade a 1,005
    const produtos = [];
    const bipagens = [];
    for (let i = 1; i <= 10; i++) {
      produtos.push({
        id: i,
        inventarioId: 1,
        codigo: `P${i}`,
        ean: `0789000000${String(i).padStart(3, '0')}`,
        descricao: `Item Falta ${i}`,
        categoria: 'Mercearia',
        qtdEstoque: 1,
        custoUnitario: 1.005
      });
    }
    produtos.push({
      id: 11,
      inventarioId: 1,
      codigo: 'P11',
      ean: '0789000000011',
      descricao: 'Item Sobra',
      categoria: 'Mercearia',
      qtdEstoque: 0,
      custoUnitario: 1.005
    });
    bipagens.push({ id: 1, inventarioId: 1, ean: '0789000000011', quantidade: 1 });

    const cruzados = Analise.cruzarDados(produtos, bipagens, []);
    const falta1 = cruzados.find(x => x.codigo === 'P1');
    const sobra1 = cruzados.find(x => x.codigo === 'P11');

    assert.equal(falta1.difValor, -1.01, 'difValor de -1 * 1.005 deve ser -1.01 (e não -1.00)');
    assert.equal(sobra1.difValor, 1.01, 'difValor de +1 * 1.005 deve ser 1.01 (e não 1.00)');

    const resumo = Analise.calcularResumo(cruzados);
    // 10 faltas * 1.01 = 10.10; 1 sobra * 1.01 = 1.01; estoque total = 10 * 1.01 = 10.10; contado = 1.01
    assert.equal(resumo.valorTotalEstoque, 10.1, 'valorTotalEstoque deve bater exatamente em centavos com os itens');
    assert.equal(resumo.valorTotalContado, 1.01);
    assert.equal(resumo.totalFaltaVal, -10.1);
    assert.equal(resumo.totalSobraVal, 1.01);
    assert.equal(resumo.totalDivergenciaAbsVal, 11.11);
    assert.equal(resumo.saldoVal, -9.09);
    assert.equal(resumo.valA + resumo.valB + resumo.valC, 11.11);
  });

  it('Comparativo, Operadores e Relatorios mantêm precisão exata de centavos com o helper único', () => {
    const inv1 = { id: 1, nome: 'Ciclo 1', data: '2026-01-10', status: 'encerrado', encerradoEm: '2026-01-10T18:00:00Z' };
    const inv2 = { id: 2, nome: 'Ciclo 2', data: '2026-02-10', status: 'encerrado', encerradoEm: '2026-02-10T18:00:00Z' };

    const prods1 = [
      { id: 1, inventarioId: 1, codigo: 'A1', ean: '0789111111111', descricao: 'Prod A', categoria: 'Cat', qtdEstoque: 1, custoUnitario: 1.005 }
    ];
    const prods2 = [
      { id: 2, inventarioId: 2, codigo: 'A1', ean: '0789111111111', descricao: 'Prod A', categoria: 'Cat', qtdEstoque: 2, custoUnitario: 1.005 }
    ];
    const bips1 = []; // dif = -1 -> -1.01
    const bips2 = [
      { id: 10, inventarioId: 2, ean: '0789111111111', quantidade: 1, operadorCodigo: 'OP1', operadorNome: 'Ana', dataHora: '2026-02-10T10:00:00Z' }
    ]; // dif = -1 -> -1.01

    const snap1 = Comparativo.prepararSnapshotInventario(inv1, prods1, bips1);
    const snap2 = Comparativo.prepararSnapshotInventario(inv2, prods2, bips2);
    const comp = Comparativo.compararInventariosFinalizados([snap1, snap2]);

    assert.equal(comp.recorrencias.length, 1);
    assert.equal(comp.recorrencias[0].impactoFinanceiroAcumuladoAbs, 2.02);
    assert.equal(comp.recorrencias[0].saldoFinanceiroAcumulado, -2.02);
    assert.equal(comp.evolucaoProdutos[0].impactoFinanceiroAcumuladoAbs, 2.02);

    // Operadores
    const ops = Operadores.calcularAnaliseGerencialOperadores({
      produtos: prods2,
      bipagens: bips2,
      operadores: [{ id: 1, codigo: 'OP1', nome: 'Ana', ativo: true }]
    });
    assert.equal(ops[0].valorDivergenciasAbs, 1.01);
    assert.equal(ops[0].saldoDivergenciasVal, -1.01);

    // Relatorios (incluindo verificação direta de 1.005% -> 1.01% em taxaFaltaValorPct via arred2)
    // 1 item faltando R$ 1,005 em um estoque total de R$ 100,00 -> (1.01 / 100)*100 = 1.01;
    // e para testar exatamente o caso 1.005 dentro de arred2: estoque 20000, falta 201 -> (201/20000)*100 = 1.005% -> 1.01%
    const rel = Relatorios.montarDadosRelatorioGerencial({
      inventario: inv2,
      produtos: prods2,
      bipagens: bips2,
      ajustes: []
    });
    assert.equal(rel.executivo.valorTotalDivergenciasAbs, 1.01);
    assert.equal(rel.executivo.valorTotalInventariado, 2.01);
    assert.equal(rel.executivo.valorTotalContado, 1.01);

    const relPct = Relatorios.montarDadosRelatorioGerencial({
      inventario: inv2,
      produtos: [
        { id: 1, inventarioId: 2, codigo: 'F1', ean: '0789222222221', descricao: 'Falta', categoria: 'Cat', qtdEstoque: 201, custoUnitario: 1 },
        { id: 2, inventarioId: 2, codigo: 'OK1', ean: '0789222222222', descricao: 'OK', categoria: 'Cat', qtdEstoque: 19799, custoUnitario: 1 }
      ],
      bipagens: [{ id: 1, inventarioId: 2, ean: '0789222222222', quantidade: 19799 }],
      ajustes: []
    });
    assert.equal(relPct.executivo.pctFaltasValor, 1.01, 'Relatorios arred2(1.005) deve resultar em 1.01 e não 1.00');
  });
});
