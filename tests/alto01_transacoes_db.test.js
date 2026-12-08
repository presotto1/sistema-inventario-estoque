const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/* Carrega js/db.js real em uma VM com simulador de IDBDatabase / IDBTransaction / IDBRequest */
function carregarDbComSimuladorIdb(controladorTx) {
  const codigoDb = fs.readFileSync(path.join(__dirname, '..', 'js', 'db.js'), 'utf8');

  const indexedDBMock = {
    open() {
      const openReq = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      setImmediate(() => {
        openReq.result = {
          close() {},
          transaction(nomeStore, modo) {
            return controladorTx(nomeStore, modo);
          }
        };
        if (openReq.onsuccess) openReq.onsuccess();
      });
      return openReq;
    }
  };

  const ctx = {
    indexedDB: indexedDBMock,
    alert() {},
    console,
    Promise,
    Error,
    Array,
    Object,
    setTimeout
  };
  vm.createContext(ctx);
  vm.runInContext(`${codigoDb}\nthis.__DB = DB;`, ctx);
  return ctx.__DB;
}

describe('ALTO-01 — Confirmação transacional (tx.oncomplete / onabort / onerror) em js/db.js', () => {
  it('add, put, delete e clear só resolvem após tx.oncomplete (e não prematuramente em req.onsuccess)', async () => {
    const operacoes = [
      { metodo: 'add', args: ['bipagens', { ean: '07891', quantidade: 1 }], reqResult: 42, esperado: 42 },
      { metodo: 'put', args: ['inventarios', { id: 7, status: 'encerrado' }], reqResult: 7, esperado: 7 },
      { metodo: 'delete', args: ['vinculosEndereco', 99], reqResult: undefined, esperado: undefined },
      { metodo: 'clear', args: ['logs'], reqResult: undefined, esperado: undefined }
    ];

    for (const op of operacoes) {
      let txAtual = null;
      let reqAtual = null;

      const DB = carregarDbComSimuladorIdb(() => {
        const req = { result: undefined, error: null, onsuccess: null, onerror: null };
        const st = {
          add: () => req,
          put: () => req,
          delete: () => req,
          clear: () => req
        };
        const tx = {
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore: () => st
        };
        txAtual = tx;
        reqAtual = req;
        return tx;
      });

      let resolvida = false;
      const promessaOp = DB[op.metodo](...op.args).then((val) => {
        resolvida = true;
        return val;
      });

      // Aguarda abrir() e criação da transação
      await new Promise((r) => setImmediate(r));
      assert.ok(txAtual && reqAtual, `Transação deve existir para DB.${op.metodo}`);

      // Dispara req.onsuccess ANTES de tx.oncomplete
      reqAtual.result = op.reqResult;
      if (reqAtual.onsuccess) reqAtual.onsuccess({ target: reqAtual });
      await new Promise((r) => setImmediate(r));

      assert.equal(
        resolvida,
        false,
        `DB.${op.metodo} NÃO pode resolver em req.onsuccess antes de tx.oncomplete`
      );

      // Agora confirma a transação no disco (tx.oncomplete)
      assert.equal(typeof txAtual.oncomplete, 'function', `DB.${op.metodo} deve escutar tx.oncomplete`);
      txAtual.oncomplete();
      const retorno = await promessaOp;
      assert.equal(resolvida, true);
      assert.equal(retorno, op.esperado, `DB.${op.metodo} deve retornar o resultado original da request`);
    }
  });

  it('rejeita com erro claro se req.onsuccess disparar mas a transação abortar no commit (ex.: QuotaExceededError)', async () => {
    const DB = carregarDbComSimuladorIdb(() => {
      const req = { result: 101, error: null, onsuccess: null, onerror: null };
      const st = {
        add: () => {
          setImmediate(() => {
            // 1º: request individual sinaliza sucesso em memória
            if (req.onsuccess) req.onsuccess({ target: req });
            // 2º: commit da transação falha por falta de espaço em disco
            setImmediate(() => {
              const quotaErr = new Error('Disk full');
              quotaErr.name = 'QuotaExceededError';
              tx.error = quotaErr;
              if (tx.onabort) tx.onabort();
            });
          });
          return req;
        }
      };
      const tx = {
        error: null,
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () => st
      };
      return tx;
    });

    await assert.rejects(
      () => DB.add('bipagens', { ean: '0789123456789', quantidade: 5 }),
      /QuotaExceededError|Espaço em disco insuficiente/i,
      'DB.add deve rejeitar quando tx.onabort ocorre após req.onsuccess'
    );
  });

  it('rejeita com erro claro em tx.onerror em put, delete e clear', { timeout: 1500 }, async () => {
    const DB = carregarDbComSimuladorIdb(() => {
      const req = { result: undefined, error: null, onsuccess: null, onerror: null };
      const dispararErroTx = () => {
        setImmediate(() => {
          tx.error = new Error('Falha de I/O na transação');
          if (tx.onerror) tx.onerror();
        });
        return req;
      };
      const st = {
        put: dispararErroTx,
        delete: dispararErroTx,
        clear: dispararErroTx
      };
      const tx = {
        error: null,
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () => st
      };
      return tx;
    });

    await assert.rejects(() => DB.put('inventarios', { id: 1 }), /Falha de I\/O na transação/);
    await assert.rejects(() => DB.delete('bipagens', 1), /Falha de I\/O na transação/);
    await assert.rejects(() => DB.clear('logs'), /Falha de I\/O na transação/);
  });
});
