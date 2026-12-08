const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = require('../js/ui.js');
const Analise = require('../js/analise.js');

describe('CRIT-03 — Resiliência da fila de bipagem (js/contagem.js)', () => {
  it('continua processando itens seguintes na fila, exibe aviso com o EAN que falhou e evita unhandledRejection', async () => {
    const elementos = new Map();
    const criarEl = (id, props = {}) => {
      const listeners = {};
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
        addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
        dispatch(ev, evtObj = {}) {
          const fns = listeners[ev] || [];
          for (const fn of fns) fn({ preventDefault() {}, target: el, ...evtObj });
        },
        focus() {}, select() {}, click() {},
        ...props
      };
      elementos.set('#' + id, el);
      return el;
    };

    const inputEan = criarEl('input-ean');
    const selOp = criarEl('select-operador-contagem', {
      value: '1',
      selectedIndex: 0,
      options: [{ value: '1', textContent: 'OP01 — Ana Operadora' }]
    });
    criarEl('campo-multiplicador', { value: '1' });
    criarEl('campo-local', { value: 'A1' });

    const tabelas = {
      inventarios: [{ id: 1, nome: 'Inv CRIT03', data: '2026-12-08', status: 'aberto' }],
      produtos: [
        { id: 1, inventarioId: 1, ean: '0789000000001', codigo: 'SKU1', descricao: 'Produto 1', qtdEstoque: 10, custoUnitario: 5 },
        { id: 2, inventarioId: 1, ean: '0789000000002', codigo: 'SKU2', descricao: 'Produto 2 (Falha)', qtdEstoque: 10, custoUnitario: 5 },
        { id: 3, inventarioId: 1, ean: '0789000000003', codigo: 'SKU3', descricao: 'Produto 3', qtdEstoque: 10, custoUnitario: 5 }
      ],
      bipagens: [],
      ajustesContagem: [],
      operadores: [{ id: 1, codigo: 'OP01', nome: 'Ana Operadora', status: 'ativo' }],
      configuracoes: [{ chave: 'controle_operadores_ativo', valor: true }],
      logs: []
    };

    let seqBip = 1;
    let seqLog = 1;
    const casar = (item, idx, val) => !idx ? true : (idx === 'inv_ean' ? (item.inventarioId === val[0] && item.ean === val[1]) : item[idx] === val);

    const dbMock = {
      VERSAO: 4,
      async get(s, id) { const k = s === 'configuracoes' ? 'chave' : 'id'; return (tabelas[s] || []).find(x => x[k] === id) || null; },
      async getAll(s, idx, val) { return (tabelas[s] || []).filter(x => casar(x, idx, val)); },
      async getOne(s, idx, val) { return (tabelas[s] || []).find(x => casar(x, idx, val)) || null; },
      async getLast(s, idx, val, lim) { return (tabelas[s] || []).filter(x => casar(x, idx, val)).slice(-lim).reverse(); },
      async add(s, obj) {
        if (s === 'bipagens' && obj.ean === '0789000000002') {
          throw new Error('QuotaExceededError simulado no IndexedDB');
        }
        const c = JSON.parse(JSON.stringify(obj));
        if (s === 'bipagens') c.id = seqBip++;
        if (s === 'logs') c.id = seqLog++;
        tabelas[s].push(c);
        return c.id;
      }
    };

    const toastsErro = [];
    const uiMock = {
      ...UI,
      telaAtual: 'contagem',
      $: (sel) => elementos.get(sel) || (sel.startsWith('#') ? criarEl(sel.slice(1)) : null),
      $$: () => [],
      toast: (msg, erro = false) => { if (erro) toastsErro.push(String(msg)); },
      aoMudarTela: () => {}
    };

    const codigoOperadores = fs.readFileSync(path.join(__dirname, '..', 'js', 'operadores.js'), 'utf8');
    const codigoContagem = fs.readFileSync(path.join(__dirname, '..', 'js', 'contagem.js'), 'utf8');
    const ctx = {
      UI: uiMock,
      DB: dbMock,
      App: { obterAtivo: async () => tabelas.inventarios[0] },
      Analise,
      document: { addEventListener() {} },
      setTimeout, clearTimeout, console: { ...console, error() {} },
      Date, Math, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, Promise
    };
    vm.createContext(ctx);
    vm.runInContext(`${codigoOperadores}\n${codigoContagem}\nthis.__Contagem = Contagem;`, ctx);
    const ContagemVm = ctx.__Contagem;

    ContagemVm.inicializar();
    await ContagemVm.aoAbrirTela();
    selOp.value = '1';

    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      // Dispara 3 leituras em rajada (2ª falha no IndexedDB, 3ª deve continuar sendo processada)
      for (const ean of ['0789000000001', '0789000000002', '0789000000003']) {
        inputEan.value = ean;
        inputEan.dispatch('keydown', { key: 'Enter' });
      }

      await new Promise(r => setTimeout(r, 80));

      assert.equal(unhandled.length, 0, `Não deve gerar unhandledRejection, mas gerou: ${unhandled.map(String).join('; ')}`);
      assert.deepEqual(
        tabelas.bipagens.map(b => b.ean),
        ['0789000000001', '0789000000003'],
        'A fila deve continuar processando o 3º EAN mesmo após erro no 2º'
      );
      assert.ok(
        toastsErro.some(msg => msg.includes('0789000000002')),
        `Deve exibir toast de erro informando o EAN que falhou (recebido: ${JSON.stringify(toastsErro)})`
      );
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
