const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = require('../js/ui.js');
const Analise = require('../js/analise.js');
const Contagem = require('../js/contagem.js');
const Operadores = require('../js/operadores.js');
const Enderecos = require('../js/enderecos.js');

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
        if (tabelas.ajustesContagem.some(a => a.estornoBipagemId === c.estornoBipagemId)) {
          throw new Error('ConstraintError: estornoBipagemId duplicado');
        }
      }
      if (nome !== 'configuracoes') {
        c.id = c.id || seq[nome]++;
        if (c.id >= seq[nome]) seq[nome] = c.id + 1;
      }
      tabelas[nome].push(c);
      return c.id || c.chave;
    },
    async addMany(nome, lista) {
      for (let i = 0; i < lista.length; i++) {
        await this.add(nome, lista[i]);
      }
    },
    async clearMany(nomes) {
      for (let i = 0; i < nomes.length; i++) {
        tabelas[nomes[i]] = [];
      }
    },
    async put(nome, val) {
      const c = JSON.parse(JSON.stringify(val));
      const chave = nome === 'configuracoes' ? 'chave' : 'id';
      const idx = tabelas[nome].findIndex(x => x[chave] === c[chave]);
      if (idx >= 0) tabelas[nome][idx] = c;
      else tabelas[nome].push(c);
      return c[chave];
    },
    async get(nome, id) {
      const chave = nome === 'configuracoes' ? 'chave' : 'id';
      return tabelas[nome].find(x => x[chave] === id) || null;
    },
    async getAll(nome, idx, val) {
      if (!idx) return tabelas[nome].slice();
      return tabelas[nome].filter(x => casar(x, idx, val));
    },
    async getOne(nome, idx, val) {
      return tabelas[nome].find(x => casar(x, idx, val)) || null;
    },
    async getOneByIndex(nome, idx, val) {
      return tabelas[nome].find(x => casar(x, idx, val)) || null;
    }
  };
}

function carregarAppComDb(dbMock) {
  const codigo = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  const ctx = {
    UI,
    DB: dbMock,
    document: { addEventListener() {} },
    console, Date, Math, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, Promise
  };
  vm.createContext(ctx);
  vm.runInContext(`${codigo}\nthis.__App = App;`, ctx);
  return ctx.__App;
}

describe('Etapa 5 — Regressão e Integridade Funcional Completa', () => {
  it('Contagem + Histórico: 1 bipagem, 200 bipagens, ajustes 200->195->205, estorno único, bloqueio duplicado e ajustes sucessivos', async () => {
    const db = criarDbV4Memoria();
    const op1 = await db.add('operadores', { nome: 'Operador Um', codigo: 'OP01', status: 'ativo' });
    const op2 = await db.add('operadores', { nome: 'Supervisor Dois', codigo: 'OP02', status: 'ativo' });
    const invId = await db.add('inventarios', { nome: 'Inv Etapa 5 Contagem', data: '2026-07-01', status: 'aberto' });
    const ean = '0789111222333';
    await db.add('produtos', { inventarioId: invId, codigo: 'SKU-E5', ean, descricao: 'Item Teste Etapa 5', qtdEstoque: 200, custoUnitario: 12.5 });

    // 1. Registrar 1 bipagem
    const baseMs = Date.parse('2026-07-01T08:00:00.000Z');
    const b1Id = await db.add('bipagens', {
      inventarioId: invId, ean, codigo: 'SKU-E5', descricao: 'Item Teste Etapa 5',
      quantidade: 1, operadorId: op1, operadorCodigo: 'OP01', operadorNome: 'Operador Um', operador: 'OP01 — Operador Um',
      dataHora: new Date(baseMs).toISOString()
    });
    let res = await Contagem.obterResumoContagemPorEan(invId, { ean }, db);
    assert.equal(res[0].qtdEfetiva, 1);

    // 2. Registrar mais 199 bipagens (total 200 bipagens individuais do mesmo EAN)
    let bipAlvoEstornoId = b1Id;
    for (let i = 1; i < 200; i++) {
      const id = await db.add('bipagens', {
        inventarioId: invId, ean, codigo: 'SKU-E5', descricao: 'Item Teste Etapa 5',
        quantidade: 1, operadorId: op1, operadorCodigo: 'OP01', operadorNome: 'Operador Um', operador: 'OP01 — Operador Um',
        dataHora: new Date(baseMs + i * 1000).toISOString()
      });
      if (i === 50) bipAlvoEstornoId = id;
    }

    // 3. Consultar total acumulado
    res = await Contagem.obterResumoContagemPorEan(invId, { ean }, db);
    assert.equal(res[0].qtdBipagensOriginais, 200);
    assert.equal(res[0].qtdBipadaBruta, 200);
    assert.equal(res[0].qtdEfetiva, 200);

    // 4. Ajustar 200 -> 195
    const aj1 = await Contagem.registrarAjusteManual({
      inventarioId: invId, ean, novaQuantidade: 195, motivo: 'Avaria detectada',
      operadorId: op2, dataHora: new Date(baseMs + 300000).toISOString()
    }, db);
    assert.equal(aj1.diferenca, -5);
    res = await Contagem.obterResumoContagemPorEan(invId, { ean }, db);
    assert.equal(res[0].qtdEfetiva, 195);

    // 5. Ajustar 195 -> 205
    const aj2 = await Contagem.registrarAjusteManual({
      inventarioId: invId, ean, novaQuantidade: 205, motivo: 'Caixa fechada localizada',
      operadorId: op2, dataHora: new Date(baseMs + 310000).toISOString()
    }, db);
    assert.equal(aj2.diferenca, 10);
    res = await Contagem.obterResumoContagemPorEan(invId, { ean }, db);
    assert.equal(res[0].qtdEfetiva, 205);

    // 6. Estornar bipagem específica (205 -> 204)
    const est1 = await Contagem.registrarEstornoIndividual({
      inventarioId: invId, bipagemId: bipAlvoEstornoId, motivo: 'Leitura em duplicidade',
      operadorId: op2, dataHora: new Date(baseMs + 320000).toISOString()
    }, db);
    assert.equal(est1.diferenca, -1);
    assert.equal(est1.bipagemOriginalId, bipAlvoEstornoId);
    res = await Contagem.obterResumoContagemPorEan(invId, { ean }, db);
    assert.equal(res[0].qtdEfetiva, 204);

    // 7. Tentar estornar novamente o mesmo evento (deve bloquear)
    await assert.rejects(
      () => Contagem.registrarEstornoIndividual({
        inventarioId: invId, bipagemId: bipAlvoEstornoId, motivo: 'Tentativa duplicada',
        operadorId: op2, dataHora: new Date(baseMs + 325000).toISOString()
      }, db),
      /já foi estornada/i
    );

    // 8. Vários ajustes sucessivos: 204 -> 200 -> 210 -> 198
    await Contagem.registrarAjusteManual({ inventarioId: invId, ean, novaQuantidade: 200, motivo: 'Recontagem 1', operadorId: op2, dataHora: new Date(baseMs + 330000).toISOString() }, db);
    await Contagem.registrarAjusteManual({ inventarioId: invId, ean, novaQuantidade: 210, motivo: 'Recontagem 2', operadorId: op1, dataHora: new Date(baseMs + 340000).toISOString() }, db);
    await Contagem.registrarAjusteManual({ inventarioId: invId, ean, novaQuantidade: 198, motivo: 'Recontagem 3', operadorId: op2, dataHora: new Date(baseMs + 350000).toISOString() }, db);

    res = await Contagem.obterResumoContagemPorEan(invId, { ean }, db);
    assert.equal(res[0].qtdBipadaBruta, 200);
    assert.equal(res[0].qtdEfetiva, 198);
    assert.equal(res[0].qtdAjustesManuais, 5);
    assert.equal(res[0].qtdEstornos, 1);

    // 9. Histórico: preservação das 200 bipagens originais, operador + motivo, referência do estorno e ordem cronológica
    const historico = await Contagem.listarHistoricoEventosContagem(invId, ean, db);
    assert.equal(historico.length, 206); // 200 bipagens + 5 ajustes + 1 estorno
    assert.equal(historico.filter(h => h.origem === 'BIPAGEM').length, 200);
    const ajustesHist = historico.filter(h => h.origem === 'AJUSTE');
    assert.equal(ajustesHist.length, 6);
    for (const ev of ajustesHist) {
      assert.ok(ev.operadorExibicao && ev.operadorCodigo, 'Ajuste/estorno deve registrar operador');
      assert.ok(ev.motivo && ev.motivo.trim().length > 0, 'Ajuste/estorno deve registrar motivo');
    }
    const estornoHist = ajustesHist.find(h => h.tipoEvento === 'ESTORNO_BIPAGEM');
    assert.equal(estornoHist.bipagemOriginalId, bipAlvoEstornoId);

    for (let i = 1; i < historico.length; i++) {
      assert.ok(Date.parse(historico[i].dataHora) >= Date.parse(historico[i - 1].dataHora), 'Histórico deve estar em ordem cronológica');
    }
  });

  it('Múltiplos endereços e múltiplos operadores: ajuste isolado em um endereço sem afetar o outro e rastreabilidade individual', async () => {
    const db = criarDbV4Memoria();
    const op1 = await db.add('operadores', { nome: 'Maria', codigo: 'OP10', status: 'ativo' });
    const op2 = await db.add('operadores', { nome: 'João', codigo: 'OP20', status: 'ativo' });
    const op3 = await db.add('operadores', { nome: 'Carla', codigo: 'OP30', status: 'ativo' });
    const end1 = await db.add('enderecos', { codigo: 'DEP1-R01-P01', deposito: 'DEP1', rua: 'R01', posicao: 'P01', status: 'ativo' });
    const end2 = await db.add('enderecos', { codigo: 'DEP1-R02-P02', deposito: 'DEP1', rua: 'R02', posicao: 'P02', status: 'ativo' });

    const invId = await db.add('inventarios', { nome: 'Inv Multi End/Op', data: '2026-07-02', status: 'aberto' });
    const ean = '0789444555666';
    await db.add('produtos', { inventarioId: invId, codigo: 'SKU-M', ean, descricao: 'Produto Multi', qtdEstoque: 180, custoUnitario: 20 });
    await db.add('vinculosEndereco', { inventarioId: invId, ean, enderecoId: end1, enderecoCodigo: 'DEP1-R01-P01', qtdEsperada: 100 });
    await db.add('vinculosEndereco', { inventarioId: invId, ean, enderecoId: end2, enderecoCodigo: 'DEP1-R02-P02', qtdEsperada: 80 });

    await db.add('bipagens', {
      inventarioId: invId, ean, codigo: 'SKU-M', descricao: 'Produto Multi',
      quantidade: 100, operadorId: op1, operadorCodigo: 'OP10', operadorNome: 'Maria', operador: 'OP10 — Maria',
      enderecoId: end1, local: 'DEP1-R01-P01', dataHora: '2026-07-02T09:00:00.000Z'
    });
    await db.add('bipagens', {
      inventarioId: invId, ean, codigo: 'SKU-M', descricao: 'Produto Multi',
      quantidade: 80, operadorId: op2, operadorCodigo: 'OP20', operadorNome: 'João', operador: 'OP20 — João',
      enderecoId: end2, local: 'DEP1-R02-P02', dataHora: '2026-07-02T09:05:00.000Z'
    });

    // Ajusta -15 apenas no endereço 1 (180 -> 165) pelo OP30
    await Contagem.registrarAjusteManual({
      inventarioId: invId, ean, novaQuantidade: 165, motivo: 'Quebra no endereço 1',
      operadorId: op3, enderecoId: end1, dataHora: '2026-07-02T09:10:00.000Z'
    }, db);

    const endRes = Enderecos.analisarInventarioPorEndereco({
      produtos: db.tabelas.produtos,
      bipagens: db.tabelas.bipagens,
      ajustes: db.tabelas.ajustesContagem,
      enderecos: db.tabelas.enderecos,
      vinculos: db.tabelas.vinculosEndereco
    });
    const r1 = endRes.analiseEnderecos.find(e => e.enderecoId === end1);
    const r2 = endRes.analiseEnderecos.find(e => e.enderecoId === end2);
    assert.equal(r1.unidadesContadas, 85); // 100 - 15
    assert.equal(r2.unidadesContadas, 80); // inalterado!
    assert.equal(r1.unidadesContadas + r2.unidadesContadas, 165);

    const rastr = await Operadores.consultarRastreabilidadeProduto(invId, ean, db);
    assert.equal(rastr.qtdBipadaBruta, 180);
    assert.equal(rastr.qtdEfetiva, 165);
    assert.ok(rastr.operadoresAtivosNoItem.some(o => o.operadorExibicao.includes('OP10') && o.unidadesAtivas === 100));
    assert.ok(rastr.operadoresAtivosNoItem.some(o => o.operadorExibicao.includes('OP20') && o.unidadesAtivas === 80));
    assert.ok(rastr.operadoresAtivosNoItem.some(o => o.operadorExibicao.includes('OP30') && o.unidadesAjustadas === -15));
  });

  it('Backup e Restauração: ciclo completo sem duplicação e preservação de histórico', async () => {
    const dbOrigem = criarDbV4Memoria();
    const opId = await dbOrigem.add('operadores', { nome: 'Auditor', codigo: 'AUD1', status: 'ativo' });
    const invId = await dbOrigem.add('inventarios', { nome: 'Inv Backup', data: '2026-07-03', status: 'aberto' });
    const ean = '0789777888999';
    await dbOrigem.add('produtos', { inventarioId: invId, codigo: 'SKU-BK', ean, descricao: 'Produto Backup', qtdEstoque: 50, custoUnitario: 10 });
    const bId = await dbOrigem.add('bipagens', {
      inventarioId: invId, ean, codigo: 'SKU-BK', descricao: 'Produto Backup', quantidade: 55,
      operadorId: opId, operadorCodigo: 'AUD1', operadorNome: 'Auditor', operador: 'AUD1 — Auditor',
      dataHora: '2026-07-03T10:00:00.000Z'
    });
    await Contagem.registrarAjusteManual({ inventarioId: invId, ean, novaQuantidade: 50, motivo: 'Correção backup', operadorId: opId }, dbOrigem);
    assert.ok(bId);

    const snapshotBackup = JSON.parse(JSON.stringify({
      versao: 1,
      versaoSchema: 4,
      inventarios: dbOrigem.tabelas.inventarios,
      produtos: dbOrigem.tabelas.produtos,
      bipagens: dbOrigem.tabelas.bipagens,
      ajustesContagem: dbOrigem.tabelas.ajustesContagem,
      configuracoes: [],
      operadores: dbOrigem.tabelas.operadores,
      enderecos: [],
      vinculosEndereco: [],
      enderecosInventario: [],
      logs: dbOrigem.tabelas.logs
    }));

    const dbDestino = criarDbV4Memoria();
    const AppVm = carregarAppComDb(dbDestino);

    // Restaura duas vezes seguidas para garantir ausência de duplicação
    for (let rodada = 0; rodada < 2; rodada++) {
      const dados = JSON.parse(JSON.stringify(snapshotBackup));
      assert.equal(AppVm.validarBackupJson(dados), true);
      await dbDestino.clearMany([
        'inventarios', 'produtos', 'bipagens', 'ajustesContagem', 'configuracoes',
        'operadores', 'enderecos', 'vinculosEndereco', 'enderecosInventario', 'logs'
      ]);
      for (const store of ['inventarios', 'produtos', 'bipagens', 'ajustesContagem', 'operadores', 'logs']) {
        if (dados[store].length) await dbDestino.addMany(store, dados[store]);
      }
    }

    assert.equal(dbDestino.tabelas.bipagens.length, 1);
    assert.equal(dbDestino.tabelas.ajustesContagem.length, 1);
    const resDest = await Contagem.obterResumoContagemPorEan(invId, { ean }, dbDestino);
    assert.equal(resDest[0].qtdBipadaBruta, 55);
    assert.equal(resDest[0].qtdEfetiva, 50);
    const histDest = await Contagem.listarHistoricoEventosContagem(invId, ean, dbDestino);
    assert.equal(histDest.length, 2);
  });

  it('Compatibilidade e Migrações IndexedDB: migra v0, v1, v2 e v3 para v4 preservando stores e índices', () => {
    const dbCodigo = fs.readFileSync(path.join(__dirname, '..', 'js', 'db.js'), 'utf8');
    // Extrai e executa migrarEstrutura via VM simulando IDBDatabase
    const ctx = { indexedDB: {}, console };
    vm.createContext(ctx);
    vm.runInContext(`${dbCodigo.replace('return {', 'return { migrarEstrutura,')}\nthis.__DB = DB;`, ctx);

    for (const oldVersion of [0, 1, 2, 3]) {
      const storesCriadas = new Map();
      const fakeDb = {
        objectStoreNames: { contains: (n) => storesCriadas.has(n) },
        createObjectStore(nome, opts) {
          const idxs = new Map();
          const st = {
            opts,
            indexNames: { contains: (i) => idxs.has(i) },
            createIndex(iNome, kp, iOpts) { idxs.set(iNome, { kp, iOpts }); },
            idxs
          };
          storesCriadas.set(nome, st);
          return st;
        }
      };
      const fakeTx = { objectStore: (n) => storesCriadas.get(n) };

      // Pré-popula stores já existentes na oldVersion
      if (oldVersion >= 1) ctx.__DB.migrarEstrutura(fakeDb, 0, fakeTx);
      ctx.__DB.migrarEstrutura(fakeDb, oldVersion, fakeTx);

      assert.ok(storesCriadas.has('ajustesContagem'), `oldVersion=${oldVersion} deve criar ajustesContagem`);
      assert.ok(storesCriadas.get('ajustesContagem').idxs.has('estornoBipagemId'), 'índice estornoBipagemId obrigatório');
      assert.equal(storesCriadas.get('ajustesContagem').idxs.get('estornoBipagemId').iOpts.unique, true);
      assert.ok(storesCriadas.has('bipagens') && storesCriadas.has('produtos') && storesCriadas.has('inventarios'));
    }
  });
});
