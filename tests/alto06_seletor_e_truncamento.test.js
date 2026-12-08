const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = require('../js/ui.js');
const Analise = require('../js/analise.js');

function criarMapaElementos() {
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
      focus() {}, select() {}, click() {},
      ...props
    };
    elementos.set('#' + id, el);
    return el;
  };
  return { elementos, criarEl };
}

describe('ALTO-06 — Busca de produto sem limite de 1.500 e aviso "Mostrando X de Y registros"', () => {
  it('index.html substitui <select id="vinc-select-produto"> por campo de busca <input> com <datalist>', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.equal(/<select[^>]*id="vinc-select-produto"/.test(html), false, 'Não deve mais usar <select id="vinc-select-produto">');
    assert.equal(/<input[^>]*id="vinc-select-produto"/.test(html), true, 'Deve usar <input id="vinc-select-produto"> para busca por EAN/código/descrição');
    assert.equal(html.includes('id="vinc-produtos-datalist"'), true, 'Deve existir <datalist id="vinc-produtos-datalist">');
  });

  it('Enderecos: encontra produto #2000 (acima do antigo corte de 1.500) por EAN, código ou descrição e exibe "Mostrando X de Y registros" nas tabelas cortadas', async () => {
    const { elementos, criarEl } = criarMapaElementos();
    const inpProd = criarEl('vinc-select-produto');
    const datalist = criarEl('vinc-produtos-datalist');
    const tbodyVinc = criarEl('tbody-vinculos-endereco');
    const tbodyEscopo = criarEl('tbody-escopo-operacional');
    const tbodyAud = criarEl('tbody-end-auditoria');
    const selFiltroModo = criarEl('vinc-filtro-modo', { value: 'SEM_LOCALIZACAO' });
    const selAudFiltro = criarEl('end-aud-filtro', { value: 'SEM_LOCALIZACAO' });

    // Gera 2.000 produtos, 310 endereços e 310 vínculos para acionar todos os cortes de tabela
    const produtos = [];
    for (let i = 1; i <= 2000; i++) {
      produtos.push({
        id: i,
        inventarioId: 1,
        codigo: `SKU-${String(i).padStart(5, '0')}`,
        ean: `0789000${String(i).padStart(6, '0')}`,
        descricao: i === 2000 ? 'Produto Exclusivo Dois Mil' : `Produto Item ${i}`,
        categoria: 'Geral',
        localizacao: '-',
        qtdEstoque: 10,
        custoUnitario: 5
      });
    }

    const enderecos = [];
    const vinculos = [];
    for (let i = 1; i <= 310; i++) {
      enderecos.push({
        id: i,
        codigo: `D01-R${String(i).padStart(3, '0')}`,
        chaveEstrutura: `D01|R${i}`,
        deposito: 'D01',
        rua: `R${String(i).padStart(3, '0')}`,
        status: 'ativo'
      });
      vinculos.push({
        id: i,
        inventarioId: 1,
        ean: produtos[i - 1].ean,
        codigoProduto: produtos[i - 1].codigo,
        enderecoId: i,
        enderecoCodigo: `D01-R${String(i).padStart(3, '0')}`,
        qtdEsperada: 10
      });
    }

    const tabelas = {
      inventarios: [{ id: 1, nome: 'Inv 2000', data: '2026-12-08', status: 'aberto' }],
      produtos,
      enderecos,
      vinculosEndereco: vinculos,
      enderecosInventario: [],
      bipagens: [],
      ajustesContagem: [],
      configuracoes: []
    };

    const dbMock = {
      async get(s, id) { const k = s === 'configuracoes' ? 'chave' : 'id'; return (tabelas[s] || []).find(x => x[k] === id) || null; },
      async getOne(s, idx, val) {
        const list = await this.getAll(s, idx, val);
        return list[0] || null;
      },
      async getAll(s, idx, val) {
        const arr = tabelas[s] || [];
        if (!idx) return arr.slice();
        if (idx === 'inv_ean' && Array.isArray(val)) {
          return arr.filter(x => x.inventarioId === val[0] && x.ean === val[1]);
        }
        return arr.filter(x => x[idx] === val);
      },
      async add(s, obj) {
        const arr = tabelas[s] || (tabelas[s] = []);
        const id = arr.length ? Math.max(...arr.map(x => Number(x.id) || 0)) + 1 : 1;
        arr.push({ ...obj, id });
        return id;
      },
      async put(s, obj) {
        const k = s === 'configuracoes' ? 'chave' : 'id';
        const arr = tabelas[s] || (tabelas[s] = []);
        const pos = arr.findIndex(x => x[k] === obj[k]);
        if (pos >= 0) arr[pos] = { ...obj };
        else arr.push({ ...obj });
        return obj[k];
      }
    };

    const tabBtns = ['cadastro', 'vinculos', 'inventario', 'indicadores'].map(aba =>
      criarEl(`tab-btn-${aba}`, { dataset: { endTab: aba } })
    );
    const tabPorNome = Object.fromEntries(tabBtns.map(b => [b.dataset.endTab, b]));

    const uiMock = {
      ...UI,
      $: (sel) => elementos.get(sel) || (sel.startsWith('#') ? criarEl(sel.slice(1)) : null),
      $$: (sel) => (sel === '.end-tab-btn' ? tabBtns : []),
      debounce: (fn) => fn,
      toast: () => {},
      aoMudarTela: () => {}
    };

    const codigoEnd = fs.readFileSync(path.join(__dirname, '..', 'js', 'enderecos.js'), 'utf8');
    const ctx = {
      UI: uiMock,
      DB: dbMock,
      Analise,
      App: { obterAtivo: async () => tabelas.inventarios[0] },
      document: { addEventListener() {} },
      setTimeout, clearTimeout, console, Date, Math, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, Promise
    };
    vm.createContext(ctx);
    vm.runInContext(`${codigoEnd}\nthis.__Enderecos = Enderecos;`, ctx);
    const EndVm = ctx.__Enderecos;

    EndVm.inicializar();

    // Abre a sub-aba Vínculos (onde ficam a busca de produto e as tabelas de vínculos/sem localização)
    await tabPorNome.vinculos.dispatch('click');
    await EndVm.aoAbrirTela();

    // 1. Busca pelo produto #2000 (fora do antigo limite de 1500) por descrição e código
    inpProd.value = 'Exclusivo Dois Mil';
    await inpProd.dispatch('input');
    assert.ok(
      datalist.innerHTML.includes('0789000002000'),
      'Busca no campo de produto deve encontrar o SKU #2000 (acima do antigo corte de 1.500)'
    );

    inpProd.value = 'SKU-02000';
    await inpProd.dispatch('input');
    assert.ok(datalist.innerHTML.includes('0789000002000'), 'Busca por código interno deve encontrar o SKU #2000');

    // Vincula efetivamente o SKU #2000 ao endereço 1 usando apenas o campo de busca (sem EAN direto)
    const selEnd = uiMock.$('#vinc-select-endereco');
    selEnd.value = '1';
    const formVinc = uiMock.$('#form-vinculo-endereco');
    await formVinc.dispatch('submit');
    assert.ok(
      tabelas.vinculosEndereco.some(v => v.ean === '0789000002000' && v.enderecoId === 1),
      'Deve ser possível vincular o SKU #2000 pelo campo de busca'
    );

    // 2. Tabela de vínculos (311 > 300) deve avisar "Mostrando 300 de 311 registros"
    assert.ok(
      /Mostrando 300 de 311 registros/i.test(tbodyVinc.innerHTML),
      `Tabela de vínculos deve exibir aviso de corte (recebido fim: ${tbodyVinc.innerHTML.slice(-220)})`
    );

    // 3. Tabela de sem localização na aba Vínculos (1689 > 250) deve avisar "Mostrando 250 de 1.689 registros"
    selFiltroModo.value = 'SEM_LOCALIZACAO';
    await selFiltroModo.dispatch('change');
    await EndVm.aoAbrirTela();
    assert.ok(
      /Mostrando 250 de 1\.?689 registros/i.test(tbodyVinc.innerHTML),
      `Tabela de sem localização (Vínculos) deve exibir aviso de corte`
    );

    // 4. Sub-aba Inventário por Endereço: tabela de escopo operacional (310 > 300) deve avisar "Mostrando 300 de 310 registros"
    await tabPorNome.inventario.dispatch('click');
    await EndVm.aoAbrirTela();
    assert.ok(
      /Mostrando 300 de 310 registros/i.test(tbodyEscopo.innerHTML),
      `Tabela de escopo operacional deve exibir aviso de corte`
    );

    // 5. Sub-aba Indicadores: auditoria espacial SEM_LOCALIZACAO (1689 > 200) e TODOS endereços (310 > 250)
    await tabPorNome.indicadores.dispatch('click');
    await EndVm.aoAbrirTela();
    selAudFiltro.value = 'SEM_LOCALIZACAO';
    await selAudFiltro.dispatch('change');
    assert.ok(
      /Mostrando 200 de 1\.?689 registros/i.test(tbodyAud.innerHTML),
      `Tabela de auditoria (sem localização) deve exibir aviso de corte`
    );

    selAudFiltro.value = 'TODOS';
    await selAudFiltro.dispatch('change');
    assert.ok(
      /Mostrando 250 de 310 registros/i.test(tbodyAud.innerHTML),
      `Tabela de auditoria (endereços) deve exibir aviso de corte`
    );
  });

  it('Comparativo: exibe "Mostrando 200 de 230 registros" nas tabelas de recorrências e evolução cortadas', async () => {
    const { elementos, criarEl } = criarMapaElementos();
    const tbodyRec = criarEl('tbody-comp-recorrentes');
    const tbodyEvo = criarEl('tbody-comp-evolucao-skus');

    const inv1 = { id: 1, nome: 'Ciclo 1', data: '2026-01-10', status: 'encerrado', encerradoEm: '2026-01-10T18:00:00Z' };
    const inv2 = { id: 2, nome: 'Ciclo 2', data: '2026-02-10', status: 'encerrado', encerradoEm: '2026-02-10T18:00:00Z' };
    const produtos = [];
    const bipagens = [];
    for (let i = 1; i <= 230; i++) {
      const ean = `0789555${String(i).padStart(6, '0')}`;
      produtos.push({ id: i, inventarioId: 1, codigo: `C${i}`, ean, descricao: `Prod ${i}`, categoria: 'Geral', qtdEstoque: 10, custoUnitario: 5 });
      produtos.push({ id: 1000 + i, inventarioId: 2, codigo: `C${i}`, ean, descricao: `Prod ${i}`, categoria: 'Geral', qtdEstoque: 10, custoUnitario: 5 });
      // Divergência nos dois ciclos (8 vs 10) para gerar 230 recorrências e 230 itens na evolução
      bipagens.push({ id: i, inventarioId: 1, ean, quantidade: 8 });
      bipagens.push({ id: 1000 + i, inventarioId: 2, ean, quantidade: 7 });
    }

    const tabelas = { inventarios: [inv1, inv2], produtos, bipagens, ajustesContagem: [] };
    const dbMock = {
      async getAll(s, idx, val) {
        return idx ? tabelas[s].filter(x => x[idx] === val) : tabelas[s].slice();
      }
    };
    const uiMock = {
      ...UI,
      $: (sel) => elementos.get(sel) || (sel.startsWith('#') ? criarEl(sel.slice(1)) : null),
      $$: () => [],
      debounce: (fn) => fn,
      toast: () => {},
      aoMudarTela: () => {}
    };

    const codigoComp = fs.readFileSync(path.join(__dirname, '..', 'js', 'comparativo.js'), 'utf8');
    const ctx = {
      UI: uiMock,
      DB: dbMock,
      Analise,
      document: { addEventListener() {} },
      setTimeout, clearTimeout, console, Date, Math, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, Promise
    };
    vm.createContext(ctx);
    vm.runInContext(`${codigoComp}\nthis.__Comparativo = Comparativo;`, ctx);
    const CompVm = ctx.__Comparativo;

    CompVm.inicializar();
    await CompVm.aoAbrirTela();

    assert.ok(
      /Mostrando 200 de 230 registros/i.test(tbodyRec.innerHTML),
      `Tabela de recorrências deve exibir "Mostrando 200 de 230 registros"`
    );
    assert.ok(
      /Mostrando 200 de 230 registros/i.test(tbodyEvo.innerHTML),
      `Tabela de evolução de SKUs deve exibir "Mostrando 200 de 230 registros"`
    );
  });
});
