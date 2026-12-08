const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = require('../js/ui.js');

/* Simulador transacional de IndexedDB com semântica real de commit/rollback por transação */
function carregarDbEAppComIdbTransacional({ tabelasIniciais, falharNaStore = null }) {
  const persistido = JSON.parse(JSON.stringify(tabelasIniciais));
  let transacoesReadwrite = 0;
  const storesPorTransacao = [];

  const IDBKeyRangeMock = {
    only: (val) => ({ _only: val })
  };

  const indexedDBMock = {
    open() {
      const openReq = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      setImmediate(() => {
        openReq.result = {
          close() {},
          transaction(nomesInput, modo) {
            const nomes = Array.isArray(nomesInput) ? nomesInput : [nomesInput];
            if (modo === 'readwrite') {
              transacoesReadwrite++;
              storesPorTransacao.push([...nomes]);
            }

            // Cópia isolada (staging) para simular commit atômico ou rollback completo da transação
            const staging = {};
            for (const n of nomes) {
              staging[n] = JSON.parse(JSON.stringify(persistido[n] || []));
            }

            let abortada = false;
            let pendentes = 0;
            let agendadoFim = false;

            const tx = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              abort(err) {
                if (abortada) return;
                abortada = true;
                tx.error = err || new Error('Transação abortada');
                setImmediate(() => {
                  if (tx.onabort) tx.onabort();
                });
              },
              objectStore(nome) {
                if (!staging[nome]) throw new Error(`Store "${nome}" não incluída na transação.`);
                const chaveCampo = nome === 'configuracoes' ? 'chave' : 'id';

                const agendarFechamento = () => {
                  if (agendadoFim || abortada) return;
                  agendadoFim = true;
                  const checar = () => {
                    if (abortada) return;
                    if (pendentes > 0) {
                      setImmediate(checar);
                      return;
                    }
                    // Commit atômico de TODAS as stores desta transação
                    for (const n of nomes) {
                      persistido[n] = staging[n];
                    }
                    if (tx.oncomplete) tx.oncomplete();
                  };
                  setImmediate(checar);
                };

                const executarDelete = (pk) => {
                  const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                  pendentes++;
                  agendarFechamento();
                  setImmediate(() => {
                    pendentes--;
                    if (abortada) return;
                    if (falharNaStore && nome === falharNaStore) {
                      const err = new Error(`Falha simulada ao excluir em "${nome}"`);
                      req.error = err;
                      if (req.onerror) req.onerror();
                      tx.abort(err);
                      return;
                    }
                    staging[nome] = staging[nome].filter(item => item[chaveCampo] !== pk);
                    if (req.onsuccess) req.onsuccess({ target: req });
                  });
                  return req;
                };

                const executarOpenKeyCursor = (indice, intervalo) => {
                  const req = { result: null, error: null, onsuccess: null, onerror: null };
                  const alvo = intervalo ? intervalo._only : undefined;
                  const lista = staging[nome]
                    .filter(item => (alvo === undefined ? true : item[indice] === alvo))
                    .map(item => item[chaveCampo]);
                  let pos = 0;

                  const emitirProximo = () => {
                    pendentes++;
                    agendarFechamento();
                    setImmediate(() => {
                      pendentes--;
                      if (abortada) return;
                      if (pos < lista.length) {
                        const pk = lista[pos++];
                        req.result = {
                          primaryKey: pk,
                          continue: () => emitirProximo()
                        };
                      } else {
                        req.result = null;
                      }
                      if (req.onsuccess) req.onsuccess({ target: req });
                    });
                  };
                  emitirProximo();
                  return req;
                };

                return {
                  get(chave) {
                    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                    pendentes++;
                    agendarFechamento();
                    setImmediate(() => {
                      pendentes--;
                      if (abortada) return;
                      req.result = staging[nome].find(item => item[chaveCampo] === chave);
                      if (req.onsuccess) req.onsuccess({ target: req });
                    });
                    return req;
                  },
                  delete: executarDelete,
                  index(indice) {
                    return {
                      openKeyCursor: (intervalo) => executarOpenKeyCursor(indice, intervalo)
                    };
                  }
                };
              }
            };

            return tx;
          }
        };
        if (openReq.onsuccess) openReq.onsuccess();
      });
      return openReq;
    }
  };

  const codigoDb = fs.readFileSync(path.join(__dirname, '..', 'js', 'db.js'), 'utf8');
  const codigoApp = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  const ctx = {
    indexedDB: indexedDBMock,
    IDBKeyRange: IDBKeyRangeMock,
    UI,
    document: { addEventListener() {} },
    alert() {},
    console, Date, Math, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, Promise, setTimeout
  };
  vm.createContext(ctx);
  vm.runInContext(`${codigoDb}\n${codigoApp}\nthis.__DB = DB;\nthis.__App = App;`, ctx);

  return {
    DB: ctx.__DB,
    App: ctx.__App,
    persistido,
    obterTransacoesReadwrite: () => transacoesReadwrite,
    storesPorTransacao
  };
}

function criarDadosBase() {
  return {
    inventarios: [
      { id: 1, nome: 'Inv Para Excluir', status: 'aberto' },
      { id: 2, nome: 'Inv Que Deve Ficar', status: 'aberto' }
    ],
    produtos: [
      { id: 10, inventarioId: 1, ean: '07891', descricao: 'Prod Inv 1' },
      { id: 20, inventarioId: 2, ean: '07892', descricao: 'Prod Inv 2' }
    ],
    bipagens: [
      { id: 100, inventarioId: 1, ean: '07891', quantidade: 5 },
      { id: 200, inventarioId: 2, ean: '07892', quantidade: 3 }
    ],
    ajustesContagem: [
      { id: 101, inventarioId: 1, ean: '07891', diferenca: -1 },
      { id: 201, inventarioId: 2, ean: '07892', diferenca: 2 }
    ],
    logs: [
      { id: 102, inventarioId: 1, ean: '07891', tipoEvento: 'CONTAGEM' },
      { id: 202, inventarioId: 2, ean: '07892', tipoEvento: 'CONTAGEM' }
    ],
    vinculosEndereco: [
      { id: 103, inventarioId: 1, ean: '07891', enderecoId: 1 },
      { id: 203, inventarioId: 2, ean: '07892', enderecoId: 1 }
    ],
    enderecosInventario: [
      { id: 104, inventarioId: 1, enderecoId: 1 },
      { id: 204, inventarioId: 2, enderecoId: 1 }
    ],
    configuracoes: [
      { chave: 'inventarioAtivo', valor: 1 },
      { chave: 'pref_end_atual_1', valor: 1 }
    ]
  };
}

describe('ALTO-05 — Exclusão atômica de inventário em transação única (js/app.js + js/db.js)', () => {
  it('exclui o inventário e todos os seus dados em uma única transação readwrite sem afetar outros inventários', async () => {
    const amb = carregarDbEAppComIdbTransacional({ tabelasIniciais: criarDadosBase() });

    await amb.App.excluirInventario(1);

    assert.equal(
      amb.obterTransacoesReadwrite(),
      1,
      `excluirInventario deve abrir exatamente 1 transação readwrite (abriu ${amb.obterTransacoesReadwrite()})`
    );

    // Todos os dados do inventário 1 devem ter sido removidos
    assert.deepEqual(amb.persistido.inventarios.map(x => x.id), [2]);
    assert.deepEqual(amb.persistido.produtos.map(x => x.id), [20]);
    assert.deepEqual(amb.persistido.bipagens.map(x => x.id), [200]);
    assert.deepEqual(amb.persistido.ajustesContagem.map(x => x.id), [201]);
    assert.deepEqual(amb.persistido.logs.map(x => x.id), [202]);
    assert.deepEqual(amb.persistido.vinculosEndereco.map(x => x.id), [203]);
    assert.deepEqual(amb.persistido.enderecosInventario.map(x => x.id), [204]);
    assert.equal(amb.persistido.configuracoes.some(c => c.chave === 'inventarioAtivo'), false);
  });

  it('é tudo-ou-nada: se ocorrer falha no meio (ex.: em produtos), nenhuma tabela fica parcialmente apagada', async () => {
    const amb = carregarDbEAppComIdbTransacional({
      tabelasIniciais: criarDadosBase(),
      falharNaStore: 'produtos'
    });

    await assert.rejects(
      () => amb.App.excluirInventario(1),
      /Falha simulada ao excluir em "produtos"|abortada/i
    );

    // Como a transação foi abortada, bipagens e ajustesContagem NÃO podem ter sido apagados!
    assert.deepEqual(
      amb.persistido.bipagens.map(x => x.id).sort(),
      [100, 200],
      'Bipagens do inventário 1 não podem ficar apagadas se a exclusão falhou no meio'
    );
    assert.deepEqual(
      amb.persistido.ajustesContagem.map(x => x.id).sort(),
      [101, 201],
      'Ajustes do inventário 1 não podem ficar apagados se a exclusão falhou no meio'
    );
    assert.deepEqual(amb.persistido.produtos.map(x => x.id).sort(), [10, 20]);
    assert.deepEqual(amb.persistido.inventarios.map(x => x.id).sort(), [1, 2]);
    assert.equal(amb.persistido.configuracoes.find(c => c.chave === 'inventarioAtivo').valor, 1);
  });
});
