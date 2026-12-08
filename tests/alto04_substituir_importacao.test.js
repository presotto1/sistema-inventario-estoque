const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = require('../js/ui.js');
const XLSX = require('../lib/xlsx.full.min.js');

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
  const ctx = { indexedDB: indexedDBMock, alert() {}, console, Promise, Error, Array, Object, setTimeout };
  vm.createContext(ctx);
  vm.runInContext(`${codigoDb}\nthis.__DB = DB;`, ctx);
  return ctx.__DB;
}

function montarImportadorEmVm({ produtosIniciais, vinculosIniciais, falharAddManyParcial = false }) {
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
      async dispatch(ev, evtObj = {}) {
        const fns = listeners[ev] || [];
        for (const fn of fns) await fn({ preventDefault() {}, target: el, ...evtObj });
      },
      focus() {}, select() {}, click() {}, scrollIntoView() {},
      ...props
    };
    elementos.set('#' + id, el);
    return el;
  };

  const inputArquivo = criarEl('input-arquivo');
  const btnValidar = criarEl('btn-validar-importar');
  const btnSalvar = criarEl('btn-salvar-produtos');
  const selectsMapeamento = [
    { dataset: { campo: 'codigo' }, value: 'Código' },
    { dataset: { campo: 'ean' }, value: 'EAN' },
    { dataset: { campo: 'descricao' }, value: 'Descrição' },
    { dataset: { campo: 'categoria' }, value: 'Categoria' },
    { dataset: { campo: 'localizacao' }, value: 'Localização' },
    { dataset: { campo: 'quantidade' }, value: 'Quantidade' },
    { dataset: { campo: 'custo' }, value: 'Custo' }
  ];

  const tabelas = {
    inventarios: [{ id: 1, nome: 'Inv ALTO04', data: '2026-12-08', status: 'aberto' }],
    produtos: JSON.parse(JSON.stringify(produtosIniciais)),
    vinculosEndereco: JSON.parse(JSON.stringify(vinculosIniciais)),
    bipagens: [],
    configuracoes: []
  };

  let seqProd = 100;
  let chamadasDeleteIndividualVinculos = 0;
  const chamadasDeleteMany = [];

  const casar = (item, idx, val) => !idx ? true : item[idx] === val;

  const dbMock = {
    async get(s, id) { const k = s === 'configuracoes' ? 'chave' : 'id'; return (tabelas[s] || []).find(x => x[k] === id) || null; },
    async put(s, val) {
      const k = s === 'configuracoes' ? 'chave' : 'id';
      const idx = tabelas[s].findIndex(x => x[k] === val[k]);
      if (idx >= 0) tabelas[s][idx] = val; else tabelas[s].push(val);
    },
    async getAll(s, idx, val) { return (tabelas[s] || []).filter(x => casar(x, idx, val)); },
    async count(s, idx, val) { return (tabelas[s] || []).filter(x => casar(x, idx, val)).length; },
    async delete(s, id) {
      if (s === 'vinculosEndereco') chamadasDeleteIndividualVinculos++;
      const idx = (tabelas[s] || []).findIndex(x => x.id === id);
      if (idx >= 0) tabelas[s].splice(idx, 1);
    },
    async deleteWhere(s, idx, val) {
      tabelas[s] = (tabelas[s] || []).filter(x => !casar(x, idx, val));
    },
    async deleteMany(s, ids) {
      chamadasDeleteMany.push({ store: s, ids: [...ids] });
      const setIds = new Set(ids);
      tabelas[s] = (tabelas[s] || []).filter(x => !setIds.has(x.id));
      return ids.length;
    },
    async addMany(s, lista) {
      if (s === 'produtos' && falharAddManyParcial) {
        // Simula falha no meio da gravação (1º item entrou, 2º lote estourou quota)
        const primeiro = JSON.parse(JSON.stringify(lista[0]));
        primeiro.id = seqProd++;
        tabelas[s].push(primeiro);
        throw new Error('QuotaExceededError simulado durante addMany');
      }
      for (const item of lista) {
        const c = JSON.parse(JSON.stringify(item));
        if (!c.id) c.id = seqProd++;
        tabelas[s].push(c);
      }
      return lista.length;
    }
  };

  class FileReaderMock {
    readAsArrayBuffer(file) {
      setImmediate(() => {
        if (this.onload) this.onload({ target: { result: file._buffer } });
      });
    }
  }

  const toasts = [];
  const uiMock = {
    ...UI,
    $: (sel) => {
      if (sel === 'input[name="modo-importacao"]:checked') return { value: 'substituir' };
      return elementos.get(sel) || (sel.startsWith('#') ? criarEl(sel.slice(1)) : null);
    },
    $$: (sel) => (sel === '#grid-mapeamento select' ? selectsMapeamento : []),
    toast: (msg, erro = false) => toasts.push({ msg, erro }),
    mostrar: () => {},
    aoMudarTela: () => {}
  };

  const codigoImportar = fs.readFileSync(path.join(__dirname, '..', 'js', 'importar.js'), 'utf8');
  const ctx = {
    UI: uiMock,
    DB: dbMock,
    XLSX,
    App: { obterAtivo: async () => tabelas.inventarios[0] },
    FileReader: FileReaderMock,
    confirm: () => true,
    document: { addEventListener() {} },
    setTimeout, clearTimeout,
    console: { ...console, error() {} },
    Date, Math, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, Promise
  };
  vm.createContext(ctx);
  vm.runInContext(`${codigoImportar}\nthis.__Importador = Importador;`, ctx);
  ctx.__Importador.inicializar();

  async function importarPlanilha(linhas) {
    const ws = XLSX.utils.aoa_to_sheet(linhas);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Estoque');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

    await inputArquivo.dispatch('change', {
      target: { files: [{ name: 'novo_estoque.xlsx', _buffer: buf }] }
    });
    // Aguarda FileReader + setTimeout(20) em processarArquivo
    await new Promise(r => setTimeout(r, 60));

    await btnValidar.dispatch('click');
    await btnSalvar.dispatch('click');
  }

  return {
    tabelas,
    toasts,
    importarPlanilha,
    obterChamadasDeleteIndividualVinculos: () => chamadasDeleteIndividualVinculos,
    chamadasDeleteMany
  };
}

describe('ALTO-04 — DB.deleteMany em transação única e substituição tudo-ou-nada na importação', () => {
  it('DB.deleteMany remove todos os IDs informados em uma única transação readwrite aguardando tx.oncomplete', async () => {
    let qtdTransacoes = 0;
    const idsDeletados = [];

    const DB = carregarDbComSimuladorIdb((nomeStore, modo) => {
      qtdTransacoes++;
      assert.equal(nomeStore, 'vinculosEndereco');
      assert.equal(modo, 'readwrite');
      const st = { delete: (id) => idsDeletados.push(id) };
      const tx = {
        error: null,
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () => st
      };
      setImmediate(() => { if (tx.oncomplete) tx.oncomplete(); });
      return tx;
    });

    assert.equal(typeof DB.deleteMany, 'function', 'DB.deleteMany deve existir e ser exportado em js/db.js');
    const removidos = await DB.deleteMany('vinculosEndereco', [10, 20, 30]);
    assert.equal(removidos, 3);
    assert.equal(qtdTransacoes, 1, 'DB.deleteMany deve abrir exatamente 1 transação para todos os IDs');
    assert.deepEqual(idsDeletados, [10, 20, 30]);
  });

  it('modo Substituir é tudo-ou-nada: se DB.addMany falhar no meio, os produtos antigos e vínculos permanecem intactos', async () => {
    const amb = montarImportadorEmVm({
      produtosIniciais: [
        { id: 1, inventarioId: 1, codigo: 'ANT1', ean: '0789000000001', descricao: 'Antigo 1', categoria: 'Geral', localizacao: 'A1', qtdEstoque: 10, custoUnitario: 5 },
        { id: 2, inventarioId: 1, codigo: 'ANT2', ean: '0789000000002', descricao: 'Antigo 2', categoria: 'Geral', localizacao: 'A2', qtdEstoque: 20, custoUnitario: 8 }
      ],
      vinculosIniciais: [
        { id: 50, inventarioId: 1, ean: '0789000000001', enderecoId: 1 },
        { id: 51, inventarioId: 1, ean: '0789000000002', enderecoId: 2 }
      ],
      falharAddManyParcial: true
    });

    await amb.importarPlanilha([
      ['Código', 'EAN', 'Descrição', 'Categoria', 'Localização', 'Quantidade', 'Custo'],
      ['NOV1', '0789999999001', 'Novo 1', 'Geral', 'B1', '5', '10'],
      ['NOV2', '0789999999002', 'Novo 2', 'Geral', 'B2', '8', '12']
    ]);

    assert.ok(
      amb.toasts.some(t => t.erro && /QuotaExceededError/i.test(t.msg)),
      'Deve ter atingido gravarNoBanco e reportado o erro de QuotaExceededError'
    );
    assert.deepEqual(
      amb.tabelas.produtos.map(p => p.ean).sort(),
      ['0789000000001', '0789000000002'],
      'Se a gravação dos novos produtos falhar no meio, os produtos antigos devem continuar intactos (sem itens parciais nem inventário vazio)'
    );
    assert.deepEqual(
      amb.tabelas.vinculosEndereco.map(v => v.id).sort(),
      [50, 51],
      'Os vínculos de endereço antigos devem continuar intactos quando a substituição falha'
    );
  });

  it('modo Substituir bem-sucedido remove vínculos órfãos via DB.deleteMany em lote único (0 chamadas DB.delete individuais)', async () => {
    const amb = montarImportadorEmVm({
      produtosIniciais: [
        { id: 1, inventarioId: 1, codigo: 'KEEP', ean: '0789000000001', descricao: 'Mantido', categoria: 'Geral', localizacao: 'A1', qtdEstoque: 10, custoUnitario: 5 },
        { id: 2, inventarioId: 1, codigo: 'OLD1', ean: '0789000000002', descricao: 'Removido 1', categoria: 'Geral', localizacao: 'A2', qtdEstoque: 20, custoUnitario: 8 },
        { id: 3, inventarioId: 1, codigo: 'OLD2', ean: '0789000000003', descricao: 'Removido 2', categoria: 'Geral', localizacao: 'A3', qtdEstoque: 30, custoUnitario: 9 }
      ],
      vinculosIniciais: [
        { id: 50, inventarioId: 1, ean: '0789000000001', enderecoId: 1 },
        { id: 51, inventarioId: 1, ean: '0789000000002', enderecoId: 2 },
        { id: 52, inventarioId: 1, ean: '0789000000003', enderecoId: 3 }
      ],
      falharAddManyParcial: false
    });

    await amb.importarPlanilha([
      ['Código', 'EAN', 'Descrição', 'Categoria', 'Localização', 'Quantidade', 'Custo'],
      ['KEEP', '0789000000001', 'Mantido Atualizado', 'Geral', 'A1', '15', '6'],
      ['NEW1', '0789000000099', 'Produto Novo', 'Geral', 'B1', '25', '12']
    ]);

    assert.equal(
      amb.obterChamadasDeleteIndividualVinculos(),
      0,
      'Não deve apagar vínculos órfãos um por um com DB.delete em loop'
    );
    const delVinc = amb.chamadasDeleteMany.find(c => c.store === 'vinculosEndereco');
    assert.ok(delVinc, 'Deve chamar DB.deleteMany para remover os vínculos órfãos');
    assert.deepEqual(delVinc.ids.sort(), [51, 52]);
    assert.deepEqual(amb.tabelas.produtos.map(p => p.ean).sort(), ['0789000000001', '0789000000099']);
    assert.deepEqual(amb.tabelas.vinculosEndereco.map(v => v.id), [50]);
  });
});
