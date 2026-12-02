const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const Comparativo = require('../js/comparativo.js');

describe('Histórico Comparativo — Regras de Finalização, Dados Suficientes e Preços Históricos', () => {
  it('ignora inventários em aberto e não apresenta evolução quando há menos de 2 inventários finalizados', () => {
    const prodBase = [
      { id: 1, codigo: 'P1', ean: '07890001', descricao: 'Arroz 5kg', categoria: 'Mercearia', qtdEstoque: 10, custoUnitario: 25 }
    ];
    const bipOk = [{ ean: '07890001', quantidade: 10 }];

    const snapEncerrado = Comparativo.prepararSnapshotInventario(
      { id: 1, nome: 'Inv Jan', data: '2026-01-31', status: 'encerrado' },
      prodBase,
      bipOk
    );
    const snapAberto = Comparativo.prepararSnapshotInventario(
      { id: 2, nome: 'Inv Fev (Aberto)', data: '2026-02-28', status: 'aberto' },
      prodBase,
      bipOk
    );

    const res = Comparativo.compararInventariosFinalizados([snapEncerrado, snapAberto]);
    assert.equal(res.possuiDadosSuficientes, false);
    assert.equal(res.ignoradosAbertos, 1);
    assert.equal(res.quantidadeFinalizados, 1);
    assert.equal(res.evolucaoCiclos.length, 0);
  });

  it('preserva preços originais de cada inventário sem recalcular ciclos antigos com custos atuais', () => {
    // Em Jan o custo era R$ 10,00 (falta de 2 un = -R$ 20,00)
    const snapJan = Comparativo.prepararSnapshotInventario(
      { id: 1, nome: 'Jan/2026', data: '2026-01-31', status: 'encerrado' },
      [{ id: 1, codigo: 'P1', ean: '07890001', descricao: 'Café 500g', categoria: 'Mercearia', qtdEstoque: 10, custoUnitario: 10 }],
      [{ ean: '07890001', quantidade: 8 }]
    );

    // Em Fev o custo subiu para R$ 18,00 (mesma falta de 2 un = -R$ 36,00)
    const snapFev = Comparativo.prepararSnapshotInventario(
      { id: 2, nome: 'Fev/2026', data: '2026-02-28', status: 'encerrado' },
      [{ id: 2, codigo: 'P1', ean: '07890001', descricao: 'Café 500g', categoria: 'Mercearia', qtdEstoque: 10, custoUnitario: 18 }],
      [{ ean: '07890001', quantidade: 8 }]
    );

    const res = Comparativo.compararInventariosFinalizados([snapFev, snapJan]); // também testa ordenação cronológica automática
    assert.equal(res.possuiDadosSuficientes, true);
    assert.equal(res.evolucaoCiclos[0].nome, 'Jan/2026');
    assert.equal(res.evolucaoCiclos[0].totalDivergenciaAbsVal, 20); // mantém R$ 20 originais de Jan!
    assert.equal(res.evolucaoCiclos[1].totalDivergenciaAbsVal, 36); // R$ 36 em Fev!

    // Impacto acumulado respeita a soma histórica real (20 + 36 = 56)
    assert.equal(res.recorrencias.length, 1);
    assert.equal(res.recorrencias[0].impactoFinanceiroAcumuladoAbs, 56);
    assert.equal(res.recorrencias[0].saldoFinanceiroAcumulado, -56);
  });
});

describe('Histórico Comparativo — Produtos em Comum, Novos, Removidos e Recorrências', () => {
  // Cenário completo com 3 ciclos finalizados (Jan, Fev, Mar):
  // - P1 (078901): Comum -> Melhorou (Jan: falta -4 / -R$40; Fev: falta -1 / -R$10; Mar: OK 0) -> Recorrente em 2 ciclos (Jan e Fev)
  // - P2 (078902): Comum -> Piorou   (Jan: OK 0; Fev: falta -2 / -R$30; Mar: sobra +5 / +R$75) -> Recorrente em 2 ciclos (Fev e Mar)
  // - P3 (078903): Comum -> Estável OK nos 3 ciclos -> Não recorrente
  // - P4 (078904): Removido após Jan (presente em Jan com OK, removido em Fev e Mar)
  // - P5 (078905): Novo a partir de Fev (ausente em Jan, presente em Fev com falta -3/-R$60 e Mar com falta -3/-R$60) -> Novo + Recorrente em 2 ciclos!

  const snapJan = Comparativo.prepararSnapshotInventario(
    { id: 1, nome: 'Ciclo 01 - Jan', data: '2026-01-15', status: 'encerrado' },
    [
      { id: 1, codigo: 'P1', ean: '078901', descricao: 'Arroz Tipo 1', categoria: 'Mercearia', qtdEstoque: 20, custoUnitario: 10 },
      { id: 2, codigo: 'P2', ean: '078902', descricao: 'Suco Uva 1L', categoria: 'Bebidas', qtdEstoque: 10, custoUnitario: 15 },
      { id: 3, codigo: 'P3', ean: '078903', descricao: 'Sal Refinado', categoria: 'Mercearia', qtdEstoque: 30, custoUnitario: 4 },
      { id: 4, codigo: 'P4', ean: '078904', descricao: 'Item Descontinuado', categoria: 'Limpeza', qtdEstoque: 5, custoUnitario: 12 }
    ],
    [
      { ean: '078901', quantidade: 16 }, // -4 un (-R$ 40)
      { ean: '078902', quantidade: 10 }, // OK
      { ean: '078903', quantidade: 30 }, // OK
      { ean: '078904', quantidade: 5 }   // OK
    ]
  );

  const snapFev = Comparativo.prepararSnapshotInventario(
    { id: 2, nome: 'Ciclo 02 - Fev', data: '2026-02-15', status: 'encerrado' },
    [
      { id: 1, codigo: 'P1', ean: '078901', descricao: 'Arroz Tipo 1', categoria: 'Mercearia', qtdEstoque: 20, custoUnitario: 10 },
      { id: 2, codigo: 'P2', ean: '078902', descricao: 'Suco Uva 1L', categoria: 'Bebidas', qtdEstoque: 10, custoUnitario: 15 },
      { id: 3, codigo: 'P3', ean: '078903', descricao: 'Sal Refinado', categoria: 'Mercearia', qtdEstoque: 30, custoUnitario: 4 },
      { id: 5, codigo: 'P5', ean: '078905', descricao: 'Azeite Novo', categoria: 'Mercearia', qtdEstoque: 10, custoUnitario: 20 }
    ],
    [
      { ean: '078901', quantidade: 19 }, // -1 un (-R$ 10)
      { ean: '078902', quantidade: 8 },  // -2 un (-R$ 30)
      { ean: '078903', quantidade: 30 }, // OK
      { ean: '078905', quantidade: 7 }   // -3 un (-R$ 60)
    ]
  );

  const snapMar = Comparativo.prepararSnapshotInventario(
    { id: 3, nome: 'Ciclo 03 - Mar', data: '2026-03-15', status: 'encerrado' },
    [
      { id: 1, codigo: 'P1', ean: '078901', descricao: 'Arroz Tipo 1', categoria: 'Mercearia', qtdEstoque: 20, custoUnitario: 10 },
      { id: 2, codigo: 'P2', ean: '078902', descricao: 'Suco Uva 1L', categoria: 'Bebidas', qtdEstoque: 10, custoUnitario: 15 },
      { id: 3, codigo: 'P3', ean: '078903', descricao: 'Sal Refinado', categoria: 'Mercearia', qtdEstoque: 30, custoUnitario: 4 },
      { id: 5, codigo: 'P5', ean: '078905', descricao: 'Azeite Novo', categoria: 'Mercearia', qtdEstoque: 10, custoUnitario: 20 }
    ],
    [
      { ean: '078901', quantidade: 20 }, // OK!
      { ean: '078902', quantidade: 15 }, // +5 un (+R$ 75)
      { ean: '078903', quantidade: 30 }, // OK
      { ean: '078905', quantidade: 7 }   // -3 un (-R$ 60)
    ]
  );

  it('identifica produtos comuns (melhoraram, pioraram, estáveis), novos e removidos', () => {
    const res = Comparativo.compararInventariosFinalizados([snapJan, snapFev, snapMar]);

    assert.equal(res.possuiDadosSuficientes, true);
    assert.equal(res.compatibilidade.nivel, 'parcial');
    assert.equal(res.compatibilidade.skusComunsTodos, 3); // P1, P2, P3
    assert.equal(res.compatibilidade.skusNovosUltimo, 1); // P5
    assert.equal(res.compatibilidade.skusRemovidosUltimo, 1); // P4

    const porCod = new Map(res.evolucaoProdutos.map(p => [p.codigo, p.classificacaoEvolucao]));
    assert.equal(porCod.get('P1'), 'MELHOROU');
    assert.equal(porCod.get('P2'), 'PIOROU');
    assert.equal(porCod.get('P3'), 'ESTAVEL_OK');
    assert.equal(porCod.get('P4'), 'REMOVIDO_DO_CATALOGO');
    assert.equal(porCod.get('P5'), 'NOVO_NO_CATALOGO');

    assert.deepEqual(res.resumoEvolucaoProdutos, {
      melhoraram: 1,
      pioraram: 1,
      mantiveramDivergencia: 0,
      estaveisOk: 1,
      novos: 1,
      removidos: 1
    });
  });

  it('consolida corretamente a Análise de Recorrência (faltas/sobras acumuladas, impacto e última ocorrência)', () => {
    const res = Comparativo.compararInventariosFinalizados([snapJan, snapFev, snapMar]);

    // P1 (2x), P2 (2x) e P5 (2x) divergiram em 2 ou mais ciclos; P3 e P4 tiveram 0 divergências
    assert.equal(res.recorrencias.length, 3);
    const recPorCod = new Map(res.recorrencias.map(r => [r.codigo, r]));

    // P2 teve falta em Fev (-2 un, -R$30) e sobra em Mar (+5 un, +R$75)
    const rP2 = recPorCod.get('P2');
    assert.equal(rP2.qtdInventariosComDivergencia, 2);
    assert.equal(rP2.unidadesFaltaAcumuladas, 2);
    assert.equal(rP2.unidadesSobraAcumuladas, 5);
    assert.equal(rP2.impactoFinanceiroAcumuladoAbs, 105);
    assert.equal(rP2.saldoFinanceiroAcumulado, 45);
    assert.equal(rP2.ultimaOcorrencia.inventarioNome, 'Ciclo 03 - Mar');
    assert.equal(rP2.ultimaOcorrencia.status, 'SOBRA');

    // P5 teve falta em Fev e Mar (-3 e -3 = 6 un faltantes, R$ 120 absoluto)
    const rP5 = recPorCod.get('P5');
    assert.equal(rP5.qtdInventariosComDivergencia, 2);
    assert.equal(rP5.unidadesFaltaAcumuladas, 6);
    assert.equal(rP5.unidadesSobraAcumuladas, 0);
    assert.equal(rP5.impactoFinanceiroAcumuladoAbs, 120);
  });

  it('detecta bases de produtos incompatíveis e aplica filtros de período e categoria', () => {
    const snapOutroDepto = Comparativo.prepararSnapshotInventario(
      { id: 9, nome: 'Inventário Eletrônicos', data: '2026-04-01', status: 'encerrado' },
      [
        { id: 91, codigo: 'E1', ean: '7899991', descricao: ' Cabo HDMI ', categoria: 'Eletrônicos', qtdEstoque: 10, custoUnitario: 50 },
        { id: 92, codigo: 'E2', ean: '7899992', descricao: ' Mouse USB ', categoria: 'Eletrônicos', qtdEstoque: 8, custoUnitario: 40 }
      ],
      [{ ean: '7899991', quantidade: 9 }, { ean: '7899992', quantidade: 8 }]
    );

    const incomp = Comparativo.compararInventariosFinalizados([snapJan, snapOutroDepto]);
    assert.equal(incomp.compatibilidade.nivel, 'incompativel');
    assert.equal(incomp.compatibilidade.compativel, false);
    assert.equal(incomp.compatibilidade.skusComunsTodos, 0);
    assert.match(incomp.compatibilidade.mensagem, /incompatíveis/i);

    // Filtro por período (Fev a Mar)
    const filtradosPeriodo = Comparativo.filtrarInventariosPorPeriodo(
      [snapJan.inventario, snapFev.inventario, snapMar.inventario],
      '2026-02-01',
      '2026-03-31'
    );
    assert.equal(filtradosPeriodo.length, 2);

    // Filtro por categoria 'Bebidas' nos snapshots de Jan e Mar
    const janBeb = Comparativo.prepararSnapshotInventario(
      snapJan.inventario,
      [{ id: 2, codigo: 'P2', ean: '078902', descricao: 'Suco Uva 1L', categoria: 'Bebidas', qtdEstoque: 10, custoUnitario: 15 }],
      [{ ean: '078902', quantidade: 10 }],
      { categoria: 'Bebidas' }
    );
    const marBeb = Comparativo.prepararSnapshotInventario(
      snapMar.inventario,
      [{ id: 2, codigo: 'P2', ean: '078902', descricao: 'Suco Uva 1L', categoria: 'Bebidas', qtdEstoque: 10, custoUnitario: 15 }],
      [{ ean: '078902', quantidade: 15 }],
      { categoria: 'Bebidas' }
    );
    const resBeb = Comparativo.compararInventariosFinalizados([janBeb, marBeb]);
    assert.equal(resBeb.compatibilidade.nivel, 'total');
    assert.equal(resBeb.variacaoPeriodo.deltaFisicaPp, -100); // 100% -> 0% em Bebidas
  });
});
