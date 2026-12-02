const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Enderecos = require('../js/enderecos.js');
const Analise = require('../js/analise.js');

/* Mock leve em memória do IndexedDB compatível com a API de js/db.js */
function criarDbMemoria() {
  const seq = { inventarios: 1, produtos: 1, bipagens: 1, enderecos: 1, vinculosEndereco: 1, enderecosInventario: 1, logs: 1 };
  const tabelas = {
    inventarios: [],
    produtos: [],
    bipagens: [],
    configuracoes: [],
    operadores: [],
    enderecos: [],
    vinculosEndereco: [],
    enderecosInventario: [],
    logs: []
  };

  function casarIndice(item, indice, consulta) {
    if (!indice) return true;
    if (indice === 'inv_ean') return item.inventarioId === consulta[0] && item.ean === consulta[1];
    if (indice === 'inv_endereco') return item.inventarioId === consulta[0] && item.enderecoId === consulta[1];
    if (indice === 'inv_ean_end') return item.inventarioId === consulta[0] && item.ean === consulta[1] && item.enderecoId === consulta[2];
    return item[indice] === consulta;
  }

  return {
    tabelas,
    async add(nome, val) {
      const copia = JSON.parse(JSON.stringify(val));
      if (nome !== 'configuracoes') {
        copia.id = copia.id || seq[nome]++;
        if (copia.id >= seq[nome]) seq[nome] = copia.id + 1;
      }
      tabelas[nome].push(copia);
      return nome === 'configuracoes' ? copia.chave : copia.id;
    },
    async put(nome, val) {
      const copia = JSON.parse(JSON.stringify(val));
      const chaveCampo = nome === 'configuracoes' ? 'chave' : 'id';
      const idx = tabelas[nome].findIndex(x => x[chaveCampo] === copia[chaveCampo]);
      if (idx >= 0) tabelas[nome][idx] = copia;
      else {
        if (nome !== 'configuracoes' && !copia.id) copia.id = seq[nome]++;
        tabelas[nome].push(copia);
      }
      return copia[chaveCampo];
    },
    async get(nome, chave) {
      const chaveCampo = nome === 'configuracoes' ? 'chave' : 'id';
      const achado = tabelas[nome].find(x => x[chaveCampo] === chave);
      return achado ? JSON.parse(JSON.stringify(achado)) : undefined;
    },
    async getOne(nome, indice, consulta) {
      const achado = tabelas[nome].find(x => casarIndice(x, indice, consulta));
      return achado ? JSON.parse(JSON.stringify(achado)) : undefined;
    },
    async getAll(nome, indice, consulta) {
      return tabelas[nome]
        .filter(x => casarIndice(x, indice, consulta))
        .map(x => JSON.parse(JSON.stringify(x)));
    },
    async delete(nome, chave) {
      const chaveCampo = nome === 'configuracoes' ? 'chave' : 'id';
      tabelas[nome] = tabelas[nome].filter(x => x[chaveCampo] !== chave);
    },
    async deleteWhere(nome, indice, consulta) {
      const antes = tabelas[nome].length;
      tabelas[nome] = tabelas[nome].filter(x => !casarIndice(x, indice, consulta));
      return antes - tabelas[nome].length;
    },
    async addMany(nome, lista) {
      for (let i = 0; i < lista.length; i++) {
        await this.add(nome, lista[i]);
      }
      return lista.length;
    }
  };
}

describe('Endereçamento Físico — Estrutura Configurável e Anti-Duplicidade', () => {
  it('permite cadastrar com todos os 8 níveis ou apenas níveis parciais preservando zeros à esquerda', async () => {
    const db = criarDbMemoria();

    await Enderecos.salvarConfigEstrutura({
      niveisAtivos: ['deposito', 'rua', 'nivel', 'posicao'],
      separador: '.'
    }, db);

    const endParcial = await Enderecos.salvarEndereco({
      deposito: 'cd01',
      rua: '01',
      nivel: '02',
      posicao: '005'
    }, db);

    assert.equal(endParcial.codigo, 'CD01.01.02.005');
    assert.equal(endParcial.rua, '01');
    assert.equal(endParcial.posicao, '005');
    assert.equal(endParcial.setor, '');

    const endCompleto = await Enderecos.salvarEndereco({
      deposito: 'CD01',
      setor: 'MER',
      rua: '02',
      corredor: 'A',
      modulo: '03',
      prateleira: 'P1',
      nivel: '01',
      posicao: '01'
    }, db);
    assert.equal(endCompleto.codigo, 'CD01.MER.02.A.03.P1.01.01');

    // Bloqueia duplicidade pelo mesmo código ou mesma estrutura física de níveis
    await assert.rejects(
      () => Enderecos.salvarEndereco({ deposito: 'CD01', rua: '01', nivel: '02', posicao: '005' }, db),
      /Já existe|já está cadastrada/i
    );
    await assert.rejects(
      () => Enderecos.salvarEndereco({ deposito: 'CD01', rua: '01', nivel: '02', posicao: '005', codigo: 'APELIDO-EXTRA' }, db),
      /combinação física de níveis já está cadastrada/i
    );
  });
});

describe('Endereçamento Físico — Múltiplos Endereços por SKU, Importação Excel e Preservação de Dados Originais', () => {
  it('permite múltiplos endereços para o mesmo SKU, identifica sem localização e não altera dados originais', async () => {
    const db = criarDbMemoria();
    const invId = await db.add('inventarios', { nome: 'Inv CD', data: '2026-04-01', status: 'aberto' });

    await db.addMany('produtos', [
      { inventarioId: invId, codigo: '00010', ean: '0789111111111', descricao: 'Arroz 5kg', categoria: 'Mercearia', localizacao: 'LEGADO-A1', qtdEstoque: 50, custoUnitario: 22.5 },
      { inventarioId: invId, codigo: '00020', ean: '0789222222222', descricao: 'Feijão 1kg', categoria: 'Mercearia', localizacao: 'LEGADO-A2', qtdEstoque: 30, custoUnitario: 8.9 },
      { inventarioId: invId, codigo: '00030', ean: '0789333333333', descricao: 'Azeite 500ml', categoria: 'Mercearia', localizacao: '-', qtdEstoque: 12, custoUnitario: 34.0 }
    ]);

    const snapshotProdutosAntes = await db.getAll('produtos', 'inventarioId', invId);

    // Importa via matriz de planilha: SKU 00010 vinculado a DOIS endereços (Picking + Pulmão), SKU 00020 em 1 endereço, SKU 00030 fica sem endereço
    const matrizPlanilha = [
      ['Deposito', 'Setor', 'Rua', 'Nivel', 'Posicao', 'EAN', 'Codigo_Produto', 'Qtd_Esperada'],
      ['CD01', 'PICKING', '01', '01', '01', '0789111111111', '00010', '15'],
      ['CD01', 'PULMAO', '10', '04', '02', '0789111111111', '00010', '35'],
      ['CD01', 'PICKING', '01', '01', '02', '', '00020', '30']
    ];

    const { registros, erros } = Enderecos.parseMatrizPlanilhaEnderecos(matrizPlanilha, '-');
    assert.equal(erros.length, 0);
    assert.equal(registros.length, 3);

    const resImp = await Enderecos.importarRegistrosEnderecos({ registros, inventarioId: invId }, db);
    assert.equal(resImp.enderecosCriados, 3);
    assert.equal(resImp.vinculosCriados, 3);

    // Verifica que vincular manualmente o mesmo SKU ao mesmo endereço sem flag de atualização é bloqueado
    const enderecos = await Enderecos.listarEnderecos({}, db);
    await assert.rejects(
      () => Enderecos.vincularProdutoEndereco({ inventarioId: invId, ean: '0789111111111', enderecoId: enderecos[0].id }, db),
      /já está vinculado/i
    );

    // Verifica identificação de produto sem localização (SKU 00030) e compatibilidade com análise tradicional
    const vinculos = await db.getAll('vinculosEndereco', 'inventarioId', invId);
    const produtosDepois = await db.getAll('produtos', 'inventarioId', invId);

    // REGRA CRÍTICA: Dados originais dos produtos permanecem 100% intactos!
    assert.deepEqual(produtosDepois, snapshotProdutosAntes);

    const semLoc = Enderecos.identificarProdutosSemLocalizacao(produtosDepois, vinculos);
    assert.equal(semLoc.length, 1);
    assert.equal(semLoc[0].codigo, '00030');
    assert.equal(semLoc[0].ean, '0789333333333');

    // Análise tradicional de produtos sem endereçamento continua 100% funcional
    const cruzamentoPadrao = Analise.cruzarDados(produtosDepois, [
      { inventarioId: invId, ean: '0789333333333', quantidade: 12 }
    ]);
    const itemSemEnd = cruzamentoPadrao.find(x => x.ean === '0789333333333');
    assert.equal(itemSemEnd.status, 'OK');
  });
});

describe('Endereçamento Físico — Inventário Parcial, Conclusão por Endereço e Movimentações entre Posições', () => {
  it('cria inventário parcial por rua/setor, conclui endereço sem encerrar inventário e detecta movimentações e locais incorretos', async () => {
    const db = criarDbMemoria();
    const invBaseId = await db.add('inventarios', { nome: 'Base Geral', data: '2026-04-01', status: 'aberto' });

    const endR01A = await Enderecos.salvarEndereco({ deposito: 'CD01', setor: 'MER', rua: '01', corredor: 'A', posicao: '01' }, db);
    const endR01B = await Enderecos.salvarEndereco({ deposito: 'CD01', setor: 'MER', rua: '01', corredor: 'A', posicao: '02' }, db);
    const endR02A = await Enderecos.salvarEndereco({ deposito: 'CD01', setor: 'BEB', rua: '02', corredor: 'B', posicao: '01' }, db);
    const endPulmao = await Enderecos.salvarEndereco({ deposito: 'CD01', setor: 'PUL', rua: '09', corredor: 'P', posicao: '01' }, db);

    await db.addMany('produtos', [
      // SKU 1: Multi-endereço (10 na Rua 01 Pos 01 + 20 no Pulmão = 30)
      { inventarioId: invBaseId, codigo: 'P001', ean: '7890000000011', descricao: 'Café Torrado', categoria: 'Mercearia', localizacao: '-', qtdEstoque: 30, custoUnitario: 15 },
      // SKU 2: Esperado na Rua 02 (Bebidas), mas parte será encontrada erroneamente na Rua 01 Pos 02!
      { inventarioId: invBaseId, codigo: 'P002', ean: '7890000000028', descricao: 'Suco Integral', categoria: 'Bebidas', localizacao: '-', qtdEstoque: 12, custoUnitario: 10 },
      // SKU 3: Sem endereço vinculado em nenhum lugar
      { inventarioId: invBaseId, codigo: 'P003', ean: '7890000000035', descricao: 'Item Sem Endereço', categoria: 'Geral', localizacao: '-', qtdEstoque: 5, custoUnitario: 8 }
    ]);

    await Enderecos.vincularProdutoEndereco({ inventarioId: invBaseId, ean: '7890000000011', enderecoId: endR01A.id, qtdEsperada: 10 }, db);
    await Enderecos.vincularProdutoEndereco({ inventarioId: invBaseId, ean: '7890000000011', enderecoId: endPulmao.id, qtdEsperada: 20 }, db);
    await Enderecos.vincularProdutoEndereco({ inventarioId: invBaseId, ean: '7890000000028', enderecoId: endR02A.id, qtdEsperada: 12 }, db);

    // Cria Inventário Parcial apenas para a Rua 01 (Setor MER)
    const { inventarioId: invParcialId, qtdEnderecos } = await Enderecos.criarInventarioPorEndereco({
      nome: 'Cíclico Rua 01',
      data: '2026-04-02',
      modo: 'parcial',
      filtros: { deposito: 'CD01', rua: '01' },
      inventarioBaseId: invBaseId
    }, db);

    assert.equal(qtdEnderecos, 2); // Apenas endR01A e endR01B entram no escopo!

    const rota = await Enderecos.listarEnderecosOperacionaisInventario(invParcialId, db);
    assert.deepEqual(rota.map(r => r.codigo), [endR01A.codigo, endR01B.codigo]);

    // Testa leitura de etiqueta de endereço via código de barras sem confundir com EAN de produto
    const tagProd = await Enderecos.resolverLeituraEtiquetaEndereco(invParcialId, '7890000000011', db);
    assert.equal(tagProd, null);
    const tagEnd = await Enderecos.resolverLeituraEtiquetaEndereco(invParcialId, `LOC:${endR01A.codigo}`, db);
    assert.equal(tagEnd.endereco.id, endR01A.id);

    // Registra contagens:
    // 1) Em R01-Pos01: esperava 10 de P001, contou apenas 6 (-4 un = -R$ 60,00)
    // 2) Em R01-Pos02 (que não tinha itens previstos): encontrou 4 un de P001 (movimentação interna para local incorreto!) + 3 un de P002 (que pertencia à Rua 02!)
    await db.addMany('bipagens', [
      { inventarioId: invParcialId, ean: '7890000000011', quantidade: 6, enderecoId: endR01A.id, local: endR01A.codigo },
      { inventarioId: invParcialId, ean: '7890000000011', quantidade: 4, enderecoId: endR01B.id, local: endR01B.codigo },
      { inventarioId: invParcialId, ean: '7890000000028', quantidade: 3, enderecoId: endR01B.id, local: endR01B.codigo }
    ]);

    // Conclui o primeiro endereço SEM encerrar todo o inventário
    await Enderecos.concluirEnderecoInventario(invParcialId, endR01A.id, 'OP01 — Ana', db);
    const invAposConcluirEnd = await db.get('inventarios', invParcialId);
    assert.equal(invAposConcluirEnd.status, 'aberto');

    const analise = await Enderecos.carregarAnaliseCompletaInventario(invParcialId, db);

    // Indicadores esperados:
    // - Escopo: 2 endereços (R01-Pos01 concluído e R01-Pos02 com leitura => 2/2 = 100% inventariados, 1 concluído)
    assert.equal(analise.indicadores.totalEnderecosEscopo, 2);
    assert.equal(analise.indicadores.enderecosConcluidos, 1);
    assert.equal(analise.indicadores.enderecosInventariados, 2);
    assert.equal(analise.indicadores.percentualEnderecosInventariados, 100);

    // - Produtos sem localização: P003 (1 SKU)
    assert.equal(analise.indicadores.qtdProdutosSemLocalizacao, 1);
    assert.equal(analise.produtosSemLocalizacao[0].codigo, 'P003');

    // - Produtos em endereços incorretos: P001 e P002 encontrados em R01-Pos02 (2 SKUs)
    assert.equal(analise.indicadores.qtdProdutosEnderecoIncorreto, 2);
    assert.equal(analise.indicadores.qtdEnderecosComNaoPrevistos, 1);
    assert.equal(analise.enderecosComNaoPrevistos[0].enderecoCodigo, endR01B.codigo);

    // - Movimentação detectada para P001: falta de -4 un em R01-Pos01 e presença de +4 un em R01-Pos02!
    const movP001 = analise.movimentacoesEntrePosicoes.find(m => m.codigo === 'P001');
    assert.ok(movP001, 'Deve detectar movimentação entre posições para o SKU P001');
    assert.equal(movP001.unidadesMovimentadas, 4);

    // - Ranking financeiro: R01-Pos02 tem +4*15 (60) + 3*10 (30) = R$ 90,00; R01-Pos01 tem |-4*15| = R$ 60,00
    assert.equal(analise.rankingEnderecosImpacto[0].codigo, endR01B.codigo);
    assert.equal(analise.rankingEnderecosImpacto[0].impactoFinanceiroAbs, 90);
    assert.equal(analise.rankingEnderecosImpacto[1].codigo, endR01A.codigo);
    assert.equal(analise.rankingEnderecosImpacto[1].impactoFinanceiroAbs, 60);
  });
});
