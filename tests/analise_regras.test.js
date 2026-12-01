const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  cruzarProdutosContagens,
  cruzarDados,
  classificarStatus,
  aplicarCurvaAbc,
  calcularResumo
} = require('../js/analise.js');

describe('Precedência de Status e Cálculo de difPct (js/analise.js)', () => {
  it('respeita a precedência exata: cadastradoNaContagem > NAO_CONTADO > FALTA > SOBRA > OK', () => {
    // 1. cadastradoNaContagem tem maior precedência (mesmo com contado=0 e difQtd=0)
    assert.equal(classificarStatus({ cadastradoNaContagem: true }, 0, 0, 0), 'NAO_CADASTRADO');
    assert.equal(classificarStatus({ cadastradoNaContagem: true }, 5, 0, 5), 'NAO_CADASTRADO');

    // 2. contado === 0 && estoque > 0 -> NAO_CONTADO (precede FALTA mesmo tendo difQtd < 0)
    assert.equal(classificarStatus({}, 0, 10, -10), 'NAO_CONTADO');

    // 3. difQtd < 0 com contado > 0 -> FALTA
    assert.equal(classificarStatus({}, 4, 10, -6), 'FALTA');

    // 4. difQtd > 0 -> SOBRA
    assert.equal(classificarStatus({}, 12, 10, 2), 'SOBRA');
    assert.equal(classificarStatus({}, 3, 0, 3), 'SOBRA');

    // 5. difQtd === 0 -> OK (inclusive estoque 0 e contado 0 para item do cadastro original)
    assert.equal(classificarStatus({}, 10, 10, 0), 'OK');
    assert.equal(classificarStatus({}, 0, 0, 0), 'OK');
  });

  it('calcula difPct corretamente incluindo casos com estoque igual a 0', async () => {
    const produtos = [
      { id: 1, codigo: 'P1', ean: '0789000000001', descricao: 'Estoque Zero Com Sobra', qtdEstoque: 0, custoUnitario: 10 },
      { id: 2, codigo: 'P2', ean: '0789000000002', descricao: 'Estoque Zero Sem Contagem', qtdEstoque: 0, custoUnitario: 10 },
      { id: 3, codigo: 'P3', ean: '0789000000003', descricao: 'Falta 25%', qtdEstoque: 20, custoUnitario: 5 },
      { id: 4, codigo: 'P4', ean: '0789000000004', descricao: 'Sobra 50%', qtdEstoque: 10, custoUnitario: 5 },
      { id: 5, codigo: 'P5', ean: '0789000000005', descricao: 'Não Contado -100%', qtdEstoque: 8, custoUnitario: 5 }
    ];
    const bipagens = [
      { ean: '0789000000001', quantidade: 4 },
      { ean: '0789000000003', quantidade: 15 },
      { ean: '0789000000004', quantidade: 15 },
      { ean: '0789999999999', quantidade: 2 } // avulso não cadastrado em produtos
    ];

    const res = await cruzarProdutosContagens(produtos, bipagens);
    const porEan = new Map(res.map(r => [r.ean, r]));

    assert.equal(porEan.get('0789000000001').status, 'SOBRA');
    assert.equal(porEan.get('0789000000001').difPct, 100);

    assert.equal(porEan.get('0789000000002').status, 'OK');
    assert.equal(porEan.get('0789000000002').difPct, 0);

    assert.equal(porEan.get('0789000000003').status, 'FALTA');
    assert.equal(porEan.get('0789000000003').difPct, -25);

    assert.equal(porEan.get('0789000000004').status, 'SOBRA');
    assert.equal(porEan.get('0789000000004').difPct, 50);

    assert.equal(porEan.get('0789000000005').status, 'NAO_CONTADO');
    assert.equal(porEan.get('0789000000005').difPct, -100);

    assert.equal(porEan.get('0789999999999').status, 'NAO_CADASTRADO');
    assert.equal(porEan.get('0789999999999').difPct, 100);
  });

  it('ignora bipagens com quantidade inválida (0, negativa, fracionária ou NaN) sem converter em 1', () => {
    const avisos = [];
    const origWarn = console.warn;
    console.warn = (...args) => avisos.push(args.join(' '));
    try {
      const produtos = [
        { id: 1, codigo: 'P1', ean: '7890000000017', descricao: 'Item Teste', qtdEstoque: 5, custoUnitario: 10 }
      ];
      const bipagens = [
        { id: 1, ean: '7890000000017', quantidade: 2 },
        { id: 2, ean: '7890000000017', quantidade: 0 },
        { id: 3, ean: '7890000000017', quantidade: -3 },
        { id: 4, ean: '7890000000017', quantidade: 1.5 },
        { id: 5, ean: '7890000000017', quantidade: 'invalida' }
      ];

      const res = cruzarDados(produtos, bipagens);
      assert.equal(res[0].qtdContada, 2);
      assert.equal(avisos.length, 4);
    } finally {
      console.warn = origWarn;
    }
  });
});

describe('Curva ABC nos limites 80%/95%, totalImpacto = 0 e Itens Avulsos', () => {
  it('classifica exatamente os limites acumulados anteriores de 80% (A->B) e 95% (B->C)', () => {
    // Total impacto absoluto = 100 (50 + 30 + 15 + 5)
    // Item 1 (50): pctAnterior = 0%   (<80)         -> A (acumula 50%)
    // Item 2 (30): pctAnterior = 50%  (<80)         -> A (acumula 80%)
    // Item 3 (15): pctAnterior = 80%  (>=80 e <95)  -> B (acumula 95%)
    // Item 4 (5):  pctAnterior = 95%  (>=95)        -> C (acumula 100%)
    const itens = [
      { codigo: 'I4', status: 'SOBRA', difValor: 5 },
      { codigo: 'I1', status: 'FALTA', difValor: -50 },
      { codigo: 'I3', status: 'FALTA', difValor: -15 },
      { codigo: 'I2', status: 'SOBRA', difValor: 30 },
      { codigo: 'OK1', status: 'OK', difValor: 0 },
      { codigo: 'AV1', status: 'NAO_CADASTRADO', difValor: 0 }
    ];

    aplicarCurvaAbc(itens);
    const porCod = new Map(itens.map(i => [i.codigo, i.curvaAbc]));

    assert.equal(porCod.get('I1'), 'A');
    assert.equal(porCod.get('I2'), 'A');
    assert.equal(porCod.get('I3'), 'B');
    assert.equal(porCod.get('I4'), 'C');
    assert.equal(porCod.get('OK1'), '-');
    assert.equal(porCod.get('AV1'), '-');
  });

  it('mantém na classe superior o item que cruza a fronteira de 80% ou 95%', () => {
    // Total impacto = 100 (79 + 15 + 4 + 2)
    // I1 (79): pctAnterior = 0%  -> A (acumula 79%)
    // I2 (15): pctAnterior = 79% -> A (cruza 80%, acumula 94%)
    // I3 (4):  pctAnterior = 94% -> B (cruza 95%, acumula 98%)
    // I4 (2):  pctAnterior = 98% -> C
    const itens = [
      { codigo: 'I1', status: 'FALTA', difValor: -79 },
      { codigo: 'I2', status: 'FALTA', difValor: -15 },
      { codigo: 'I3', status: 'SOBRA', difValor: 4 },
      { codigo: 'I4', status: 'SOBRA', difValor: 2 }
    ];

    aplicarCurvaAbc(itens);
    assert.equal(itens[0].curvaAbc, 'A');
    assert.equal(itens[1].curvaAbc, 'A');
    assert.equal(itens[2].curvaAbc, 'B');
    assert.equal(itens[3].curvaAbc, 'C');
  });

  it('atribui "-" a todos os itens quando totalImpacto === 0', () => {
    const itens = [
      { codigo: 'P1', status: 'OK', difQtd: 0, difValor: 0 },
      { codigo: 'P2', status: 'FALTA', difQtd: -3, difValor: 0 }, // produto com custo 0
      { codigo: 'AV', status: 'NAO_CADASTRADO', difQtd: 5, difValor: 0 }
    ];

    aplicarCurvaAbc(itens);
    assert.ok(itens.every(i => i.curvaAbc === '-'));

    const resumo = calcularResumo(itens);
    assert.equal(resumo.qtdA, 0);
    assert.equal(resumo.qtdB, 0);
    assert.equal(resumo.qtdC, 0);
  });

  it('não inclui avulsos (NAO_CADASTRADO) no denominador de acuracidade nem na classe C quando difValor = 0', async () => {
    const produtos = [
      { id: 1, codigo: 'P1', ean: '07891', descricao: 'Prod OK', qtdEstoque: 10, custoUnitario: 20 },
      { id: 2, codigo: 'P2', ean: '07892', descricao: 'Prod Falta', qtdEstoque: 10, custoUnitario: 20 },
      { id: 3, codigo: 'AVULSO', ean: '07893', descricao: 'Manual Avulso', qtdEstoque: 0, custoUnitario: 0, cadastradoNaContagem: true }
    ];
    const bipagens = [
      { ean: '07891', quantidade: 10 },
      { ean: '07892', quantidade: 5 },
      { ean: '07893', quantidade: 3 },
      { ean: '99999', quantidade: 2 } // avulso via simulação
    ];

    const dados = await cruzarProdutosContagens(produtos, bipagens);
    const resumo = calcularResumo(dados);

    // Apenas P1 e P2 são do cadastro original -> 1 OK de 2 = 50.0%
    assert.equal(resumo.totalCadastrados, 2);
    assert.equal(resumo.corretos, 1);
    assert.equal(resumo.acuraciaPct, '50.0');
    assert.equal(resumo.qtdNaoCadastrado, 2);
    assert.equal(resumo.totalSobraUn, 5); // 3 + 2 unidades avulsas
    assert.equal(resumo.totalSobraVal, 0);
    assert.equal(resumo.qtdA, 1); // apenas P2 tem impacto financeiro (-100)
    assert.equal(resumo.qtdB, 0);
    assert.equal(resumo.qtdC, 0);
  });
});

describe('Acuracidade Financeira (%) em calcularResumo', () => {
  it('calcula corretamente em cenário normal (ignorando itens NAO_CADASTRADO)', async () => {
    // Estoque cadastrado: P1 = 10*100 (1000) + P2 = 5*200 (1000) = R$ 2000
    // Divergência absoluta cadastrados: P1 = 0, P2 = |(-1)*200| = R$ 200
    // Acuracidade financeira = (1 - 200/2000) * 100 = 90.0%
    const produtos = [
      { id: 1, codigo: 'P1', ean: '07890001', descricao: 'Item A', qtdEstoque: 10, custoUnitario: 100 },
      { id: 2, codigo: 'P2', ean: '07890002', descricao: 'Item B', qtdEstoque: 5, custoUnitario: 200 }
    ];
    const bipagens = [
      { ean: '07890001', quantidade: 10 },
      { ean: '07890002', quantidade: 4 },
      { ean: '99999999', quantidade: 50 } // avulso não entra no estoque cadastrado
    ];

    const dados = await cruzarProdutosContagens(produtos, bipagens);
    const resumo = calcularResumo(dados);

    assert.equal(resumo.acuraciaPct, '50.0');
    assert.equal(resumo.valorTotalEstoque, 2000);
    assert.equal(resumo.totalDivergenciaAbsVal, 200);
    assert.equal(resumo.acuracidadeFinanceiraPct, '90.0');
  });

  it('trata estoque total zero: 100.0% sem divergência e 0.0% com divergência', () => {
    const semDivergencia = [
      { status: 'OK', qtdEstoque: 0, custoUnitario: 50, difQtd: 0, difValor: 0, curvaAbc: '-' }
    ];
    const rOk = calcularResumo(semDivergencia);
    assert.equal(rOk.valorTotalEstoque, 0);
    assert.equal(rOk.acuracidadeFinanceiraPct, '100.0');

    const comDivergencia = [
      { status: 'SOBRA', qtdEstoque: 0, custoUnitario: 50, difQtd: 2, difValor: 100, curvaAbc: 'A' }
    ];
    const rDiv = calcularResumo(comDivergencia);
    assert.equal(rDiv.valorTotalEstoque, 0);
    assert.equal(rDiv.acuracidadeFinanceiraPct, '0.0');

    const vazio = calcularResumo([]);
    assert.equal(vazio.acuracidadeFinanceiraPct, '0.0');
  });

  it('limita acuracidadeFinanceira em 0.0% quando a divergência absoluta supera o valor total do estoque', () => {
    // Estoque cadastrado = 2 * 50 = R$ 100; sobra de +5 unidades = |difValor| R$ 250 (> R$ 100)
    const dados = [
      { status: 'SOBRA', qtdEstoque: 2, custoUnitario: 50, difQtd: 5, difValor: 250, curvaAbc: 'A' }
    ];
    const resumo = calcularResumo(dados);

    assert.equal(resumo.valorTotalEstoque, 100);
    assert.equal(resumo.totalDivergenciaAbsVal, 250);
    assert.equal(resumo.acuracidadeFinanceiraPct, '0.0');
  });
});

