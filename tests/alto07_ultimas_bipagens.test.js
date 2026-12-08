const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = require('../js/ui.js');
const Analise = require('../js/analise.js');

function montarContagemComDbReal({ qtdAtivas, qtdEstornadasNoTopo }) {
  const elementos = new Map();
  const criarEl = (id, props = {}) => {
    const classes = new Set();
    const el = {
      id, value: '', textContent: '', innerHTML: '', disabled: false,
      style: {}, dataset: {}, options: [], selectedIndex: -1,
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c)
      },
      addEventListener() {},
      focus() {}, select() {}, click() {},
      ...props
    };
    elementos.set('#' + id, el);
    return el;
  };

  const tbodyBipagens = criarEl('tbody-bipagens');
  const btnDesfazer = criarEl('btn-desfazer');

  const bipagens = [];
  const ajustesContagem = [];
  const totalBips = qtdAtivas + qtdEstornadasNoTopo;
  const baseTs = Date.parse('2026-12-08T08:00:00.000Z');

  for (let i = 1; i <= totalBips; i++) {
    bipagens.push({
      id: i,
      inventarioId: 1,
      ean: '0789000000001',
      codigo: 'SKU1',
      descricao: `Leitura #${i}`,
      quantidade: 1,
      operador: 'OP01 — Ana',
      local: 'A1',
      dataHora: new Date(baseTs + i * 1000).toISOString()
    });
    if (i > qtdAtivas) {
      ajustesContagem.push({
        id: i,
        inventarioId: 1,
        tipoEvento: 'ESTORNO_BIPAGEM',
        ean: '0789000000001',
        bipagemOriginalId: i,
        estornoBipagemId: i,
        diferenca: -1,
        operadorExibicao: 'OP01 — Ana',
        motivo: 'Estorno em lote',
        dataHora: new Date(baseTs + (totalBips + i) * 1000).toISOString()
      });
    }
  }

  const tabelas = {
    inventarios: [{ id: 1, nome: 'Inv ALTO07', data: '2026-12-08', status: 'aberto' }],
    produtos: [{ id: 1, inventarioId: 1, ean: '0789000000001', codigo: 'SKU1', descricao: 'Produto 1', qtdEstoque: 100, custoUnitario: 10 }],
    bipagens,
    ajustesContagem,
    operadores: [{ id: 1, codigo: 'OP01', nome: 'Ana', status: 'ativo' }],
    configuracoes: [],
    logs: []
  };

  const IDBKeyRangeMock = { only: (v) => ({ _only: v }) };
  const casar = (item, idx, val) => {
    if (!idx) return true;
    if (idx === 'inv_ean') return item.inventarioId === val[0] && item.ean === val[1];
    return item[idx] === val;
  };

  const indexedDBMock = {
    open() {
      const openReq = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      setImmediate(() => {
        openReq.result = {
          close() {},
          transaction(nomeStore) {
            return {
              objectStore(nome) {
                const lista = tabelas[nome] || [];
                const chave = nome === 'configuracoes' ? 'chave' : 'id';
                const criarFonte = (indice) => ({
                  getAll(consulta) {
                    const req = { result: null, error: null, onsuccess: null, onerror: null };
                    setImmediate(() => {
                      req.result = consulta === undefined ? lista.slice() : lista.filter(x => casar(x, indice, consulta));
                      if (req.onsuccess) req.onsuccess({ target: req });
                    });
                    return req;
                  },
                  get(consulta) {
                    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                    setImmediate(() => {
                      req.result = indice ? lista.find(x => casar(x, indice, consulta)) : lista.find(x => x[chave] === consulta);
                      if (req.onsuccess) req.onsuccess({ target: req });
                    });
                    return req;
                  },
                  openCursor(intervalo, direcao) {
                    const req = { result: null, error: null, onsuccess: null, onerror: null };
                    const alvo = intervalo ? intervalo._only : undefined;
                    const filtrados = alvo === undefined ? lista.slice() : lista.filter(x => casar(x, indice, alvo));
                    if (direcao === 'prev') filtrados.reverse();
                    let pos = 0;
                    const proximo = () => {
                      setImmediate(() => {
                        if (pos < filtrados.length) {
                          const val = filtrados[pos++];
                          req.result = { value: val, continue: () => proximo() };
                        } else {
                          req.result = null;
                        }
                        if (req.onsuccess) req.onsuccess({ target: req });
                      });
                    };
                    proximo();
                    return req;
                  }
                });
                return {
                  ...criarFonte(null),
                  index: (idx) => criarFonte(idx)
                };
              }
            };
          }
        };
        if (openReq.onsuccess) openReq.onsuccess();
      });
      return openReq;
    }
  };

  const uiMock = {
    ...UI,
    telaAtual: 'contagem',
    $: (sel) => elementos.get(sel) || (sel.startsWith('#') ? criarEl(sel.slice(1)) : null),
    $$: () => [],
    toast: () => {},
    aoMudarTela: () => {}
  };

  const codigoDb = fs.readFileSync(path.join(__dirname, '..', 'js', 'db.js'), 'utf8');
  const codigoOp = fs.readFileSync(path.join(__dirname, '..', 'js', 'operadores.js'), 'utf8');
  const codigoContagem = fs.readFileSync(path.join(__dirname, '..', 'js', 'contagem.js'), 'utf8');

  const ctx = {
    indexedDB: indexedDBMock,
    IDBKeyRange: IDBKeyRangeMock,
    UI: uiMock,
    Analise,
    App: { obterAtivo: async () => tabelas.inventarios[0] },
    document: { addEventListener() {} },
    alert() {},
    setTimeout, clearTimeout, console, Date, Math, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, Promise
  };
  vm.createContext(ctx);
  vm.runInContext(`${codigoDb}\n${codigoOp}\n${codigoContagem}\nthis.__DB = DB;\nthis.__Contagem = Contagem;`, ctx);

  return { DB: ctx.__DB, Contagem: ctx.__Contagem, tbodyBipagens, btnDesfazer };
}

describe('ALTO-07 — Últimas 20 bipagens ativas mesmo após 60+ estornos consecutivos', () => {
  it('continua andando para trás além de 60 estornos consecutivos até reunir 20 bipagens ativas', async () => {
    const amb = montarContagemComDbReal({ qtdAtivas: 30, qtdEstornadasNoTopo: 75 });

    await amb.Contagem.aoAbrirTela();

    assert.equal(amb.btnDesfazer.style.display, 'inline-block', 'Botão Desfazer deve continuar visível quando há bipagens ativas');
    const idsExibidos = [...amb.tbodyBipagens.innerHTML.matchAll(/data-acao="excluir" data-id="(\d+)"/g)].map(m => Number(m[1]));
    assert.equal(idsExibidos.length, 20, `Deve exibir exatamente 20 bipagens ativas (exibiu ${idsExibidos.length})`);
    assert.equal(idsExibidos[0], 30, 'A bipagem ativa mais recente deve ser a #30');
    assert.equal(idsExibidos[19], 11, 'A 20ª bipagem ativa exibida deve ser a #11');
  });

  it('retorna todas as bipagens ativas disponíveis quando existem menos de 20 após 70 estornos (até o início do store)', async () => {
    const amb = montarContagemComDbReal({ qtdAtivas: 5, qtdEstornadasNoTopo: 70 });

    await amb.Contagem.aoAbrirTela();

    assert.equal(amb.btnDesfazer.style.display, 'inline-block');
    const idsExibidos = [...amb.tbodyBipagens.innerHTML.matchAll(/data-acao="excluir" data-id="(\d+)"/g)].map(m => Number(m[1]));
    assert.deepEqual(idsExibidos, [5, 4, 3, 2, 1]);
  });
});
