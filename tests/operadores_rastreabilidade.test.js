const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const Operadores = require('../js/operadores.js');

/* Cria um banco IndexedDB em memória leve para testar todos os fluxos de Operadores e Rastreabilidade */
function criarDbMemoria() {
  const stores = {
    inventarios: [],
    produtos: [],
    bipagens: [],
    configuracoes: [],
    operadores: [],
    logs: []
  };
  let seq = 1;

  return {
    stores,
    async getAll(nome, indice, consulta) {
      const arr = stores[nome] || [];
      if (!indice) return [...arr];
      if (indice === 'inv_ean' && Array.isArray(consulta)) {
        return arr.filter(r => r.inventarioId === consulta[0] && r.ean === consulta[1]);
      }
      return arr.filter(r => r[indice] === consulta);
    },
    async get(nome, chave) {
      const arr = stores[nome] || [];
      if (nome === 'configuracoes') return arr.find(r => r.chave === chave) || null;
      return arr.find(r => r.id === chave) || null;
    },
    async add(nome, valor) {
      const item = { ...valor, id: valor.id ?? seq++ };
      stores[nome].push(item);
      return item.id;
    },
    async put(nome, valor) {
      const arr = stores[nome];
      const idx = nome === 'configuracoes'
        ? arr.findIndex(r => r.chave === valor.chave)
        : arr.findIndex(r => r.id === valor.id);
      if (idx >= 0) arr[idx] = { ...valor };
      else arr.push({ ...valor });
      return valor.chave ?? valor.id;
    },
    async delete(nome, chave) {
      if (nome === 'configuracoes') {
        stores[nome] = stores[nome].filter(r => r.chave !== chave);
      } else {
        stores[nome] = stores[nome].filter(r => r.id !== chave);
      }
    }
  };
}

describe('Cadastro, Edição, Consulta e Anti-duplicidade de Operadores', () => {
  it('inclui, normaliza código, consulta e edita operadores bloqueando códigos duplicados', async () => {
    const db = criarDbMemoria();

    const op1 = await Operadores.salvarOperador({ codigo: ' op 01 ', nome: '  Ana   Souza ', status: 'ativo' }, db);
    assert.equal(op1.codigo, 'OP-01');
    assert.equal(op1.nome, 'Ana Souza');
    assert.equal(op1.status, 'ativo');

    const op2 = await Operadores.salvarOperador({ codigo: 'MAT200', nome: 'Carlos Lima', status: 'ativo' }, db);
    assert.equal(op2.codigo, 'MAT200');

    // Duplicidade na inclusão (case-insensitive / espaços)
    await assert.rejects(
      () => Operadores.salvarOperador({ codigo: 'op-01', nome: 'Outro Nome' }, db),
      /Já existe um operador cadastrado com o código "OP-01"/
    );

    // Duplicidade na edição tentando assumir código de outro operador
    await assert.rejects(
      () => Operadores.salvarOperador({ id: op2.id, codigo: 'OP-01', nome: 'Carlos Lima' }, db),
      /Já existe um operador cadastrado com o código "OP-01"/
    );

    // Edição válida do próprio registro
    const op2Editado = await Operadores.salvarOperador(
      { id: op2.id, codigo: 'MAT-200', nome: 'Carlos Eduardo Lima', status: 'ativo' },
      db
    );
    assert.equal(op2Editado.codigo, 'MAT-200');
    assert.equal(op2Editado.nome, 'Carlos Eduardo Lima');

    // Consulta filtrada
    const filtrados = await Operadores.listarOperadores({ busca: 'eduardo' }, db);
    assert.equal(filtrados.length, 1);
    assert.equal(filtrados[0].id, op2.id);
  });

  it('exige operador ativo quando o controle está habilitado e bloqueia operador desativado', async () => {
    const db = criarDbMemoria();
    const op = await Operadores.salvarOperador({ codigo: 'OP10', nome: 'Marcos Rocha', status: 'ativo' }, db);
    await Operadores.definirOperadorPreferidoId(op.id, db);

    // Controle habilitado por padrão: sem operadorId deve falhar
    await assert.rejects(
      () => Operadores.resolverOperadorParaLancamento({ operadorId: null }, db),
      /Controle de operadores habilitado/
    );

    // Com operador ativo funciona
    const resolvido = await Operadores.resolverOperadorParaLancamento({ operadorId: op.id }, db);
    assert.equal(resolvido.operadorCodigo, 'OP10');
    assert.equal(resolvido.legadoSemVinculo, false);

    // Desativar operador remove preferência ativa e bloqueia novos lançamentos
    await Operadores.alterarSituacaoOperador(op.id, 'inativo', db);
    assert.equal(await Operadores.obterOperadorPreferidoId(db), null);

    await assert.rejects(
      () => Operadores.resolverOperadorParaLancamento({ operadorId: op.id }, db),
      /está INATIVO e não pode registrar novas contagens/
    );

    // Quando o controle estrito é desabilitado, permite lançamento livre sem vincular a operador inexistente
    await Operadores.definirControleOperadoresAtivo(false, db);
    const livre = await Operadores.resolverOperadorParaLancamento({ operadorId: null, identificacaoLivre: 'Balcão 2' }, db);
    assert.equal(livre.operadorId, null);
    assert.equal(livre.operadorCodigo, '');
    assert.equal(livre.operadorExibicao, 'Balcão 2');
    assert.equal(livre.legadoSemVinculo, true);
  });
});

describe('Rastreabilidade: Contagem, Recontagem, Alteração (Antes/Depois), Estorno e Desativação', () => {
  it('registra trilha completa de contagem, recontagem, alteração e estorno sem apagar histórico', async () => {
    const db = criarDbMemoria();
    const invId = await db.add('inventarios', { nome: 'Inventário Matriz', data: '2026-12-01', status: 'aberto' });
    await db.add('produtos', {
      inventarioId: invId,
      codigo: 'P0001',
      ean: '0789100000012',
      descricao: 'Azeite Extra Virgem 500ml',
      categoria: 'Mercearia',
      qtdEstoque: 10,
      custoUnitario: 35.0
    });

    const ana = await Operadores.salvarOperador({ codigo: 'OP01', nome: 'Ana Souza' }, db);
    const carlos = await Operadores.salvarOperador({ codigo: 'OP02', nome: 'Carlos Lima' }, db);

    // 1. Contagem inicial por Ana (+4 un)
    const bip1Id = await db.add('bipagens', {
      inventarioId: invId,
      ean: '0789100000012',
      codigo: 'P0001',
      descricao: 'Azeite Extra Virgem 500ml',
      quantidade: 4,
      operador: 'OP01 — Ana Souza',
      operadorId: ana.id,
      operadorCodigo: ana.codigo,
      operadorNome: ana.nome,
      tipoLancamento: 'CONTAGEM',
      dataHora: '2026-12-01T09:00:00.000Z'
    });
    await Operadores.registrarEventoAuditoria({
      inventarioId: invId,
      inventarioNome: 'Inventário Matriz',
      tipoEvento: 'CONTAGEM_INICIAL',
      bipagemId: bip1Id,
      ean: '0789100000012',
      codigo: 'P0001',
      descricao: 'Azeite Extra Virgem 500ml',
      operadorId: ana.id,
      operadorCodigo: ana.codigo,
      operadorNome: ana.nome,
      operadorExibicao: 'OP01 — Ana Souza',
      qtdLancamentoAnterior: 0,
      qtdLancamentoNovo: 4,
      saldoProdutoAnterior: 0,
      saldoProdutoNovo: 4,
      dataHora: '2026-12-01T09:00:00.000Z'
    }, db);

    // 2. Recontagem por Carlos (+3 un -> saldo vai de 4 para 7)
    const bip2Id = await db.add('bipagens', {
      inventarioId: invId,
      ean: '0789100000012',
      codigo: 'P0001',
      descricao: 'Azeite Extra Virgem 500ml',
      quantidade: 3,
      operador: 'OP02 — Carlos Lima',
      operadorId: carlos.id,
      operadorCodigo: carlos.codigo,
      operadorNome: carlos.nome,
      tipoLancamento: 'RECONTAGEM',
      dataHora: '2026-12-01T10:00:00.000Z'
    });
    await Operadores.registrarEventoAuditoria({
      inventarioId: invId,
      inventarioNome: 'Inventário Matriz',
      tipoEvento: 'RECONTAGEM',
      bipagemId: bip2Id,
      ean: '0789100000012',
      codigo: 'P0001',
      descricao: 'Azeite Extra Virgem 500ml',
      operadorId: carlos.id,
      operadorCodigo: carlos.codigo,
      operadorNome: carlos.nome,
      operadorExibicao: 'OP02 — Carlos Lima',
      qtdLancamentoAnterior: 0,
      qtdLancamentoNovo: 3,
      saldoProdutoAnterior: 4,
      saldoProdutoNovo: 7,
      dataHora: '2026-12-01T10:00:00.000Z'
    }, db);

    // 3. Alteração de quantidade da leitura de Carlos (de 3 para 5 -> saldo vai de 7 para 9)
    await db.put('bipagens', {
      ...(await db.get('bipagens', bip2Id)),
      quantidade: 5
    });
    await Operadores.registrarEventoAuditoria({
      inventarioId: invId,
      inventarioNome: 'Inventário Matriz',
      tipoEvento: 'EDICAO_QUANTIDADE',
      bipagemId: bip2Id,
      ean: '0789100000012',
      codigo: 'P0001',
      descricao: 'Azeite Extra Virgem 500ml',
      operadorId: carlos.id,
      operadorCodigo: carlos.codigo,
      operadorNome: carlos.nome,
      operadorExibicao: 'OP02 — Carlos Lima',
      qtdLancamentoAnterior: 3,
      qtdLancamentoNovo: 5,
      saldoProdutoAnterior: 7,
      saldoProdutoNovo: 9,
      dataHora: '2026-12-01T10:15:00.000Z'
    }, db);

    // 4. Desativa Ana Souza e verifica que seu histórico NÃO desaparece
    await Operadores.alterarSituacaoOperador(ana.id, 'inativo', db);

    const rastreio = await Operadores.consultarRastreabilidadeProduto(invId, '0789100000012', db);
    assert.equal(rastreio.eventos.length, 3);
    assert.equal(rastreio.qtdRecontagens, 1);
    assert.equal(rastreio.qtdAlteracoes, 1);
    assert.equal(rastreio.operadoresAtivosNoItem.length, 2); // Ana (4 un) e Carlos (5 un)

    const eventoEdicao = rastreio.eventos.find(e => e.tipoEvento === 'EDICAO_QUANTIDADE');
    assert.equal(eventoEdicao.qtdLancamentoAnterior, 3);
    assert.equal(eventoEdicao.qtdLancamentoNovo, 5);
    assert.equal(eventoEdicao.saldoProdutoAnterior, 7);
    assert.equal(eventoEdicao.saldoProdutoNovo, 9);

    // 5. Estorno da leitura bip1Id: remove da contagem ativa, mas preserva todos os 4 eventos no histórico!
    await db.delete('bipagens', bip1Id);
    await Operadores.registrarEventoAuditoria({
      inventarioId: invId,
      inventarioNome: 'Inventário Matriz',
      tipoEvento: 'ESTORNO_LEITURA',
      bipagemId: bip1Id,
      ean: '0789100000012',
      codigo: 'P0001',
      descricao: 'Azeite Extra Virgem 500ml',
      operadorId: carlos.id,
      operadorCodigo: carlos.codigo,
      operadorNome: carlos.nome,
      operadorExibicao: 'OP02 — Carlos Lima',
      qtdLancamentoAnterior: 4,
      qtdLancamentoNovo: 0,
      saldoProdutoAnterior: 9,
      saldoProdutoNovo: 5,
      dataHora: '2026-12-01T11:00:00.000Z'
    }, db);

    const rastreioAposEstorno = await Operadores.consultarRastreabilidadeProduto(invId, '0789100000012', db);
    assert.equal(rastreioAposEstorno.eventos.length, 4); // Nenhuma operação foi apagada silenciosamente
    assert.equal(rastreioAposEstorno.qtdEstornos, 1);
    assert.equal(rastreioAposEstorno.operadoresAtivosNoItem.length, 1);
    assert.equal(rastreioAposEstorno.operadoresAtivosNoItem[0].unidadesAtivas, 5);
  });
});

describe('Análise Gerencial por Operador, Filtros e Preservação de Contagens Legadas', () => {
  it('calcula itens contados, divergências e impacto financeiro por operador sem atribuir legados a novos operadores', async () => {
    const db = criarDbMemoria();
    const op1 = await Operadores.salvarOperador({ codigo: 'OP01', nome: 'Ana Souza', status: 'inativo' }, db);
    const op2 = await Operadores.salvarOperador({ codigo: 'OP02', nome: 'Carlos Lima', status: 'ativo' }, db);

    const produtos = [
      { id: 1, codigo: 'P1', ean: '78901', descricao: 'Café', qtdEstoque: 10, custoUnitario: 20 }, // contado 8 por OP01 -> FALTA (-40)
      { id: 2, codigo: 'P2', ean: '78902', descricao: 'Leite', qtdEstoque: 5, custoUnitario: 6 },  // contado 5 por OP01 -> OK (0)
      { id: 3, codigo: 'P3', ean: '78903', descricao: 'Suco', qtdEstoque: 4, custoUnitario: 10 }   // contado 6 por legado 'Padrão' -> SOBRA (+20)
    ];

    const bipagens = [
      { id: 1, inventarioId: 1, ean: '78901', codigo: 'P1', descricao: 'Café', quantidade: 8, operador: 'OP01 — Ana Souza', operadorId: op1.id, operadorCodigo: 'OP01', operadorNome: 'Ana Souza', dataHora: '2026-12-01T10:00:00.000Z' },
      { id: 2, inventarioId: 1, ean: '78902', codigo: 'P2', descricao: 'Leite', quantidade: 5, operador: 'OP01 — Ana Souza', operadorId: op1.id, operadorCodigo: 'OP01', operadorNome: 'Ana Souza', dataHora: '2026-12-01T11:00:00.000Z' },
      // Contagem antiga sem operadorId/operadorCodigo: NÃO deve ser atribuída a OP02 nem OP01!
      { id: 3, inventarioId: 1, ean: '78903', codigo: 'P3', descricao: 'Suco', quantidade: 6, operador: 'Padrão', dataHora: '2026-11-20T09:00:00.000Z' }
    ];

    const analise = Operadores.calcularAnaliseGerencialOperadores({
      produtos,
      bipagens,
      operadores: await db.getAll('operadores')
    });

    assert.equal(analise.length, 2); // OP01 (mesmo inativa preserva histórico!) e LEGADO:Padrão (OP02 não contou nada)

    const mAna = analise.find(a => a.codigo === 'OP01');
    assert.ok(mAna);
    assert.equal(mAna.situacao, 'inativo');
    assert.equal(mAna.skusContados, 2);
    assert.equal(mAna.unidadesContadas, 13);
    assert.equal(mAna.qtdDivergencias, 1); // apenas P1 divergiu
    assert.equal(mAna.valorDivergenciasAbs, 40);
    assert.equal(mAna.saldoDivergenciasVal, -40);

    const mLegado = analise.find(a => a.chave === 'LEGADO:Padrão');
    assert.ok(mLegado);
    assert.equal(mLegado.situacao, 'legado');
    assert.equal(mLegado.skusContados, 1);
    assert.equal(mLegado.qtdDivergencias, 1);
    assert.equal(mLegado.valorDivergenciasAbs, 20);

    // Testa filtro do histórico consolidado por operador e período
    const histConsolidado = Operadores.consolidarHistoricoOperacoes([], bipagens, new Map([[1, { nome: 'Inv 1' }]]));
    assert.equal(histConsolidado.length, 3);

    const soDezembro = Operadores.filtrarHistorico(histConsolidado, { dataDe: '2026-12-01', dataAte: '2026-12-31' });
    assert.equal(soDezembro.length, 2);

    const soProdutoCafe = Operadores.filtrarHistorico(histConsolidado, { termoProduto: '78901' });
    assert.equal(soProdutoCafe.length, 1);
    assert.equal(soProdutoCafe[0].operadorCodigo, 'OP01');
  });
});
