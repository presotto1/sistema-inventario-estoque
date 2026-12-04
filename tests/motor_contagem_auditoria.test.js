const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = require('../js/ui.js');
const Analise = require('../js/analise.js');
const Operadores = require('../js/operadores.js');
const Enderecos = require('../js/enderecos.js');
const Contagem = require('../js/contagem.js');
const Comparativo = require('../js/comparativo.js');
const Relatorios = require('../js/relatorios.js');

/* Mock em memória do IndexedDB v4 (incluindo store ajustesContagem com índice único estornoBipagemId) */
function criarDbV4Memoria() {
  const seq = {
    inventarios: 1, produtos: 1, bipagens: 1, ajustesContagem: 1,
    operadores: 1, enderecos: 1, vinculosEndereco: 1, enderecosInventario: 1, logs: 1
  };
  const tabelas = {
    inventarios: [], produtos: [], bipagens: [], ajustesContagem: [],
    configuracoes: [], operadores: [], enderecos: [], vinculosEndereco: [], enderecosInventario: [], logs: []
  };

  function casar(item, idx, val) {
    if (!idx) return true;
    if (idx === 'inv_ean') return item.inventarioId === val[0] && item.ean === val[1];
    if (idx === 'inv_endereco') return item.inventarioId === val[0] && item.enderecoId === val[1];
    if (idx === 'inv_ean_end') return item.inventarioId === val[0] && item.ean === val[1] && item.enderecoId === val[2];
    return item[idx] === val;
  }

  return {
    VERSAO: 4,
    tabelas,
    async add(nome, val) {
      const c = JSON.parse(JSON.stringify(val));
      if (nome === 'ajustesContagem' && c.estornoBipagemId !== undefined) {
        const dup = tabelas.ajustesContagem.some(a => a.estornoBipagemId === c.estornoBipagemId);
        if (dup) throw new Error('ConstraintError: estornoBipagemId duplicado');
      }
      if (nome !== 'configuracoes') {
        c.id = c.id || seq[nome]++;
        if (c.id >= seq[nome]) seq[nome] = c.id + 1;
      }
      tabelas[nome].push(c);
      return nome === 'configuracoes' ? c.chave : c.id;
    },
    async put(nome, val) {
      const c = JSON.parse(JSON.stringify(val));
      const k = nome === 'configuracoes' ? 'chave' : 'id';
      const idx = tabelas[nome].findIndex(x => x[k] === c[k]);
      if (idx >= 0) tabelas[nome][idx] = c;
      else {
        if (nome !== 'configuracoes' && !c.id) c.id = seq[nome]++;
        tabelas[nome].push(c);
      }
      return c[k];
    },
    async get(nome, key) {
      const k = nome === 'configuracoes' ? 'chave' : 'id';
      const x = tabelas[nome].find(it => it[k] === key);
      return x ? JSON.parse(JSON.stringify(x)) : undefined;
    },
    async getOne(nome, idx, val) {
      const x = tabelas[nome].find(it => casar(it, idx, val));
      return x ? JSON.parse(JSON.stringify(x)) : undefined;
    },
    async getAll(nome, idx, val) {
      return tabelas[nome].filter(it => casar(it, idx, val)).map(it => JSON.parse(JSON.stringify(it)));
    },
    async delete(nome, key) {
      const k = nome === 'configuracoes' ? 'chave' : 'id';
      tabelas[nome] = tabelas[nome].filter(it => it[k] !== key);
    },
    async addMany(nome, lista) {
      for (const it of lista) await this.add(nome, it);
      return lista.length;
    }
  };
}

describe('Motor de Contagem e Auditoria — Bipagens Originais, Ajustes Positivos/Negativos e Sucessivos', () => {
  it('cenário oficial: 200 bipagens originais + ajuste manual -5 = 195 efetivo, preservando todas as 200 bipagens', async () => {
    const db = criarDbV4Memoria();
    const invId = await db.add('inventarios', { nome: 'Inv Motor', data: '2026-12-03', status: 'aberto' });
    const op1 = await Operadores.salvarOperador({ codigo: 'OP01', nome: 'Ana Silva', status: 'ativo' }, db);
    const op2 = await Operadores.salvarOperador({ codigo: 'OP02', nome: 'Carlos Lima', status: 'ativo' }, db);

    await db.add('produtos', {
      inventarioId: invId, codigo: '00100', ean: '0789000000100',
      descricao: 'Produto Teste 200', categoria: 'Mercearia', localizacao: 'A-01',
      qtdEstoque: 195, custoUnitario: 10
    });

    // 1. Bipagem normal: 200 bipagens originais de 1 unidade cada
    const lote200 = Array.from({ length: 200 }, (_, i) => ({
      inventarioId: invId,
      ean: '0789000000100',
      codigo: '00100',
      descricao: 'Produto Teste 200',
      quantidade: 1,
      operador: `${op1.codigo} — ${op1.nome}`,
      operadorId: op1.id,
      operadorCodigo: op1.codigo,
      operadorNome: op1.nome,
      tipoLancamento: i === 0 ? 'CONTAGEM' : 'RECONTAGEM',
      enderecoId: null,
      local: 'A-01',
      dataHora: `2026-12-03T10:00:${String(i % 60).padStart(2, '0')}.000Z`
    }));
    await db.addMany('bipagens', lote200);

    // 2. Ajuste negativo (-5) feito por outro operador (OP02)
    const ajNeg = await Contagem.registrarAjusteManual({
      inventarioId: invId,
      ean: '0789000000100',
      diferenca: -5,
      motivo: 'Conferência manual: 5 unidades avariadas removidas da pilha',
      operadorId: op2.id
    }, db);

    assert.equal(ajNeg.tipoEvento, 'AJUSTE_MANUAL');
    assert.equal(ajNeg.quantidadeAnterior, 200);
    assert.equal(ajNeg.quantidadeNova, 195);
    assert.equal(ajNeg.diferenca, -5);
    assert.equal(ajNeg.operadorCodigo, 'OP02');

    // Garante que as 200 bipagens originais continuam 100% intactas na store bipagens
    const bipsDepois = await db.getAll('bipagens', 'inventarioId', invId);
    assert.equal(bipsDepois.length, 200);
    assert.equal(bipsDepois.reduce((a, b) => a + b.quantidade, 0), 200);

    // Confere quantidade efetiva no motor centralizado (Analise, Contagem, Relatorios)
    const prods = await db.getAll('produtos', 'inventarioId', invId);
    const ajustes = await db.getAll('ajustesContagem', 'inventarioId', invId);
    const cruzados = Analise.cruzarDados(prods, bipsDepois, ajustes);
    assert.equal(cruzados[0].qtdBipadaBruta, 200);
    assert.equal(cruzados[0].deltaAjustes, -5);
    assert.equal(cruzados[0].qtdContada, 195);
    assert.equal(cruzados[0].status, 'OK');

    // 3. Ajuste positivo (+10) e ajustes sucessivos (novaQuantidade: 198 -> -7)
    const ajPos = await Contagem.registrarAjusteManual({
      inventarioId: invId,
      ean: '0789000000100',
      diferenca: 10,
      motivo: 'Caixa fechada encontrada atrás da gôndola',
      operadorId: op1.id
    }, db);
    assert.equal(ajPos.quantidadeAnterior, 195);
    assert.equal(ajPos.quantidadeNova, 205);

    const ajSuc = await Contagem.registrarAjusteManual({
      inventarioId: invId,
      ean: '0789000000100',
      novaQuantidade: 198,
      motivo: 'Recontagem final de auditoria',
      operadorId: op2.id
    }, db);
    assert.equal(ajSuc.quantidadeAnterior, 205);
    assert.equal(ajSuc.quantidadeNova, 198);
    assert.equal(ajSuc.diferenca, -7);

    // Bloqueia ajuste que resultaria em quantidade efetiva negativa
    await assert.rejects(
      () => Contagem.registrarAjusteManual({
        inventarioId: invId,
        ean: '0789000000100',
        diferenca: -250,
        motivo: 'Tentativa inválida',
        operadorId: op2.id
      }, db),
      /negativa/i
    );

    const resumoEan = await Contagem.obterResumoContagemPorEan(invId, { ean: '0789000000100' }, db);
    assert.equal(resumoEan[0].qtdBipadaBruta, 200);
    assert.equal(resumoEan[0].deltaAjustesManuais, -2); // -5 + 10 - 7 = -2
    assert.equal(resumoEan[0].qtdEfetiva, 198);
    assert.equal(resumoEan[0].qtdAjustesManuais, 3);
    assert.equal(resumoEan[0].operadores.length, 2);

    const timeline = await Contagem.listarHistoricoEventosContagem(invId, '0789000000100', db);
    assert.equal(timeline.length, 203); // 200 bipagens originais + 3 ajustes manuais
  });
});

describe('Motor de Contagem e Auditoria — Estorno Individual, Estorno Duplicado, Múltiplos Operadores e Múltiplos Endereços', () => {
  it('estorna bipagem individual preservando original, bloqueia estorno duplicado e reflete em múltiplos endereços e operadores', async () => {
    const db = criarDbV4Memoria();
    const invId = await db.add('inventarios', { nome: 'Inv WMS Multi', data: '2026-12-03', status: 'aberto' });
    const op1 = await Operadores.salvarOperador({ codigo: 'OP01', nome: 'Ana', status: 'ativo' }, db);
    const op2 = await Operadores.salvarOperador({ codigo: 'OP02', nome: 'Bruno', status: 'ativo' }, db);

    const end1 = await Enderecos.salvarEndereco({ deposito: 'CD01', rua: '01', posicao: '01' }, db);
    const end2 = await Enderecos.salvarEndereco({ deposito: 'CD01', rua: '02', posicao: '01' }, db);

    await db.add('produtos', {
      inventarioId: invId, codigo: 'P50', ean: '0789000000506',
      descricao: 'Azeite 500ml', categoria: 'Mercearia', localizacao: '-',
      qtdEstoque: 15, custoUnitario: 20
    });

    await Enderecos.vincularProdutoEndereco({ inventarioId: invId, ean: '0789000000506', enderecoId: end1.id, qtdEsperada: 10 }, db);
    await Enderecos.vincularProdutoEndereco({ inventarioId: invId, ean: '0789000000506', enderecoId: end2.id, qtdEsperada: 5 }, db);

    // Bipagens em 2 endereços por 2 operadores: 10 em END-1 (OP01) + 5 em END-2 (OP02) + 3 duplicadas acidentais em END-2 (OP02)
    const bip1Id = await db.add('bipagens', {
      inventarioId: invId, ean: '0789000000506', codigo: 'P50', descricao: 'Azeite 500ml', quantidade: 10,
      operador: 'OP01 — Ana', operadorId: op1.id, operadorCodigo: 'OP01', operadorNome: 'Ana',
      enderecoId: end1.id, local: end1.codigo, dataHora: '2026-12-03T09:00:00.000Z'
    });
    await db.add('bipagens', {
      inventarioId: invId, ean: '0789000000506', codigo: 'P50', descricao: 'Azeite 500ml', quantidade: 5,
      operador: 'OP02 — Bruno', operadorId: op2.id, operadorCodigo: 'OP02', operadorNome: 'Bruno',
      enderecoId: end2.id, local: end2.codigo, dataHora: '2026-12-03T09:05:00.000Z'
    });
    const bipErradaId = await db.add('bipagens', {
      inventarioId: invId, ean: '0789000000506', codigo: 'P50', descricao: 'Azeite 500ml', quantidade: 3,
      operador: 'OP02 — Bruno', operadorId: op2.id, operadorCodigo: 'OP02', operadorNome: 'Bruno',
      enderecoId: end2.id, local: end2.codigo, dataHora: '2026-12-03T09:06:00.000Z'
    });

    // Estorno individual da bipagem errada (#bipErradaId) feita por OP01
    const estorno = await Contagem.registrarEstornoIndividual({
      inventarioId: invId,
      bipagemId: bipErradaId,
      motivo: 'Caixa lida duas vezes no endereço CD01-02-01',
      operadorId: op1.id
    }, db);

    assert.equal(estorno.tipoEvento, 'ESTORNO_BIPAGEM');
    assert.equal(estorno.bipagemOriginalId, bipErradaId);
    assert.equal(estorno.diferenca, -3);
    assert.equal(estorno.quantidadeAnterior, 18);
    assert.equal(estorno.quantidadeNova, 15);
    assert.equal(estorno.enderecoId, end2.id);
    assert.equal(estorno.local, end2.codigo);

    // Bipagem original continua intacta em bipagens!
    const bipOriginalPreservada = await db.get('bipagens', bipErradaId);
    assert.ok(bipOriginalPreservada);
    assert.equal(bipOriginalPreservada.quantidade, 3);

    // Estorno duplicado da mesma bipagem deve ser estritamente bloqueado!
    await assert.rejects(
      () => Contagem.registrarEstornoIndividual({
        inventarioId: invId,
        bipagemId: bipErradaId,
        motivo: 'Tentativa duplicada',
        operadorId: op2.id
      }, db),
      /já foi estornada|duplicado/i
    );

    // Verifica impacto exato em Enderecos: END-1 continua 10/10 (OK) e END-2 volta de 8 para 5/5 (OK)!
    const analiseEnd = await Enderecos.carregarAnaliseCompletaInventario(invId, db);
    const aEnd1 = analiseEnd.analiseEnderecos.find(a => a.enderecoId === end1.id);
    const aEnd2 = analiseEnd.analiseEnderecos.find(a => a.enderecoId === end2.id);
    assert.equal(aEnd1.unidadesContadas, 10);
    assert.equal(aEnd1.possuiDivergencia, false);
    assert.equal(aEnd2.unidadesContadas, 5);
    assert.equal(aEnd2.possuiDivergencia, false);

    // Verifica ajuste manual negativo em END-1 (-2 un): END-1 fica com 8 (falta -2) e END-2 permanece intacto com 5!
    await Contagem.registrarAjusteManual({
      inventarioId: invId,
      ean: '0789000000506',
      diferenca: -2,
      motivo: 'Avaria na posição de picking',
      operadorId: op2.id,
      enderecoId: end1.id
    }, db);

    const analiseEnd2 = await Enderecos.carregarAnaliseCompletaInventario(invId, db);
    assert.equal(analiseEnd2.analiseEnderecos.find(a => a.enderecoId === end1.id).unidadesContadas, 8);
    assert.equal(analiseEnd2.analiseEnderecos.find(a => a.enderecoId === end2.id).unidadesContadas, 5);

    // Verifica Operadores: OP01 tem 10 un e 1 estorno; OP02 tem 5 - 2 = 3 un e 1 alteração!
    const [prods, bips, ajustes, ops, logs] = await Promise.all([
      db.getAll('produtos', 'inventarioId', invId),
      db.getAll('bipagens', 'inventarioId', invId),
      db.getAll('ajustesContagem', 'inventarioId', invId),
      db.getAll('operadores'),
      db.getAll('logs', 'inventarioId', invId)
    ]);
    const opGer = Operadores.calcularAnaliseGerencialOperadores({ produtos: prods, bipagens: bips, ajustes, operadores: ops, logs });
    const gOp1 = opGer.find(x => x.codigo === 'OP01');
    const gOp2 = opGer.find(x => x.codigo === 'OP02');
    assert.equal(gOp1.unidadesContadas, 10);
    assert.equal(gOp1.qtdEstornos, 1);
    assert.equal(gOp2.unidadesContadas, 3);
    assert.equal(gOp2.qtdAlteracoes, 1);

    // Verifica Relatórios e Comparativo consumindo exatamente 13 unidades efetivas (15 - 2)
    const rel = Relatorios.montarDadosRelatorioGerencial({
      inventario: await db.get('inventarios', invId),
      produtos: prods,
      bipagens: bips,
      ajustes
    });
    assert.equal(rel.executivo.valorTotalDivergenciasAbs, 40); // |-2 * 20| = 40
    assert.ok(bip1Id > 0);
  });
});

describe('Motor de Contagem e Auditoria — Inventário Antigo e Backup/Restauração v4', () => {
  it('mantém 100% compatibilidade com inventário antigo sem ajustesContagem e valida backups v1/v3/v4', () => {
    // 1. Inventário antigo (sem store ajustesContagem, sem operadorCodigo)
    const invAntigo = { id: 1, nome: 'Legado 2024', data: '2024-08-10', status: 'encerrado' };
    const prodsAntigos = [{ id: 1, inventarioId: 1, codigo: '001', ean: '07891', descricao: 'Legado', categoria: 'Geral', qtdEstoque: 10, custoUnitario: 5 }];
    const bipsAntigas = [{ id: 1, inventarioId: 1, ean: '07891', quantidade: 10, operador: 'Balcão' }];

    const snap = Comparativo.prepararSnapshotInventario(invAntigo, prodsAntigos, bipsAntigas);
    assert.equal(snap.resumo.acuraciaPct, '100.0');

    // 2. Validação de Backup JSON v1 (sem ajustesContagem) e v4 (com ajustesContagem) + rejeição de estorno duplicado
    const sandbox = {
      console, setTimeout, clearTimeout, Date, Math, Number, String, Boolean, Array, Object, Set, Map, Promise, RegExp, JSON, Intl, Error,
      document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] },
      window: { addEventListener() {} },
      navigator: {},
      UI,
      Enderecos,
      DB: { VERSAO: 4 }
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8'), sandbox);

    // Backup v1 legado aceito
    assert.equal(
      vm.runInContext(`App.validarBackupJson({ versaoSchema: 1, inventarios: [], produtos: [], bipagens: [], configuracoes: [] })`, sandbox),
      true
    );

    // Backup v4 válido com ajuste manual e estorno vinculado aceito
    assert.equal(
      vm.runInContext(`App.validarBackupJson({
        versaoSchema: 4,
        inventarios: [{ id: 1, nome: 'Inv', data: '2026-12-03', status: 'aberto' }],
        produtos: [{ id: 1, inventarioId: 1, codigo: 'P1', ean: '7891', descricao: 'A', qtdEstoque: 10, custoUnitario: 5 }],
        bipagens: [{ id: 10, inventarioId: 1, ean: '7891', quantidade: 5 }],
        ajustesContagem: [
          { id: 1, inventarioId: 1, tipoEvento: 'AJUSTE_MANUAL', ean: '7891', bipagemOriginalId: null, diferenca: -1 },
          { id: 2, inventarioId: 1, tipoEvento: 'ESTORNO_BIPAGEM', ean: '7891', bipagemOriginalId: 10, diferenca: -5 }
        ],
        configuracoes: []
      })`, sandbox),
      true
    );

    // Backup v4 corrompido com estorno duplicado da mesma bipagem rejeitado
    assert.throws(
      () => vm.runInContext(`App.validarBackupJson({
        versaoSchema: 4,
        inventarios: [{ id: 1, nome: 'Inv', data: '2026-12-03', status: 'aberto' }],
        produtos: [{ id: 1, inventarioId: 1, codigo: 'P1', ean: '7891', descricao: 'A', qtdEstoque: 10, custoUnitario: 5 }],
        bipagens: [{ id: 10, inventarioId: 1, ean: '7891', quantidade: 5 }],
        ajustesContagem: [
          { id: 1, inventarioId: 1, tipoEvento: 'ESTORNO_BIPAGEM', ean: '7891', bipagemOriginalId: 10, diferenca: -5 },
          { id: 2, inventarioId: 1, tipoEvento: 'ESTORNO_BIPAGEM', ean: '7891', bipagemOriginalId: 10, diferenca: -5 }
        ],
        configuracoes: []
      })`, sandbox),
      /Estorno duplicado/i
    );
  });
});
