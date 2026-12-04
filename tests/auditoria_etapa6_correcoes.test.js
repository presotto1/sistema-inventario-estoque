const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = require('../js/ui.js');
const Analise = require('../js/analise.js');
const Contagem = require('../js/contagem.js');
const Operadores = require('../js/operadores.js');
const Relatorios = require('../js/relatorios.js');
const XLSX = require('../lib/xlsx.full.min.js');

describe('Etapa 6 — Verificação das Correções da Auditoria Independente', () => {
  it('M1: obterResumoContagemPorEan com EAN específico usa índice composto inv_ean (sem full-scan de 50k/100k)', async () => {
    const chamadas = [];
    const dbSpy = {
      async getAll(store, idx, val) {
        chamadas.push({ store, idx, val });
        if (store === 'produtos') return [{ inventarioId: 1, ean: '0789000111222', codigo: 'SKU-1', descricao: 'Prod 1', qtdEstoque: 10 }];
        if (store === 'bipagens') return [{ id: 10, inventarioId: 1, ean: '0789000111222', quantidade: 10, operador: 'OP01', dataHora: '2026-07-01T10:00:00.000Z' }];
        return [];
      }
    };

    const res = await Contagem.obterResumoContagemPorEan(1, { ean: '0789000111222' }, dbSpy);
    assert.equal(res.length, 1);
    assert.equal(res[0].qtdEfetiva, 10);
    assert.equal(chamadas.length, 3);
    for (const c of chamadas) {
      assert.equal(c.idx, 'inv_ean', `Store ${c.store} deve consultar por índice inv_ean`);
      assert.deepEqual(c.val, [1, '0789000111222']);
    }
  });

  it('M2: Relatórios PDF (HTML A4) e Excel Gerencial exibem Valor do Estoque Contado e Produtos Ajustados', () => {
    const inv = { id: 1, nome: 'Inv M2', data: '2026-07-01', status: 'aberto' };
    const produtos = [{ id: 1, inventarioId: 1, codigo: 'SKU1', ean: '07891', descricao: 'Item M2', categoria: 'Geral', qtdEstoque: 20, custoUnitario: 50 }];
    const bipagens = [{ id: 1, inventarioId: 1, ean: '07891', quantidade: 20, operador: 'OP01', dataHora: '2026-07-01T09:00:00.000Z' }];
    const ajustes = [{ id: 1, inventarioId: 1, tipoEvento: 'AJUSTE_MANUAL', ean: '07891', diferenca: -2, operadorExibicao: 'OP02 — Sup', motivo: 'Avaria', dataHora: '2026-07-01T10:00:00.000Z' }];

    const dados = Relatorios.montarDadosRelatorioGerencial({ inventario: inv, produtos, bipagens, ajustes });
    assert.equal(dados.executivo.valorTotalContado, 900); // 18 * 50
    assert.equal(dados.executivo.totalProdutosAjustados, 1);

    const html = Relatorios.gerarHtmlRelatorioImpressao(dados, 'executivo');
    assert.ok(html.includes('Valor do Estoque Contado'), 'HTML A4 deve exibir Valor do Estoque Contado');
    assert.ok(html.includes('Produtos Ajustados / Estornados'), 'HTML A4 deve exibir Produtos Ajustados / Estornados');

    const wb = Relatorios.construirWorkbookGerencial(dados, 'executivo', XLSX);
    const linhasExec = XLSX.utils.sheet_to_json(wb.Sheets['Resumo_Executivo'], { header: 1 });
    assert.ok(linhasExec.some(r => r[0] === 'Valor do Estoque Contado (R$)' && r[1] === 900));
    assert.ok(linhasExec.some(r => r[0] === 'Produtos Ajustados / Estornados' && r[1] === 1));
  });

  it('M3: validarBackupJson rejeita ajuste sem EAN, estorno de outro EAN/inventário e diferença incompatível', () => {
    const codigo = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
    const ctx = { UI, DB: { VERSAO: 4 }, document: { addEventListener() {} }, console, Date, Math, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, Promise };
    vm.createContext(ctx);
    vm.runInContext(`${codigo}\nthis.__App = App;`, ctx);
    const AppVm = ctx.__App;

    const base = {
      versao: 1,
      versaoSchema: 4,
      inventarios: [{ id: 1, nome: 'Inv', data: '2026-07-01', status: 'aberto' }],
      produtos: [{ id: 1, inventarioId: 1, ean: '07891', codigo: 'S1', descricao: 'P1', qtdEstoque: 10 }],
      bipagens: [{ id: 10, inventarioId: 1, ean: '07891', quantidade: 5 }],
      ajustesContagem: [{ id: 1, inventarioId: 1, tipoEvento: 'ESTORNO_BIPAGEM', ean: '07891', bipagemOriginalId: 10, diferenca: -5 }],
      configuracoes: [], operadores: [], enderecos: [], vinculosEndereco: [], enderecosInventario: [], logs: []
    };
    assert.equal(AppVm.validarBackupJson(JSON.parse(JSON.stringify(base))), true);

    const semEan = JSON.parse(JSON.stringify(base));
    semEan.ajustesContagem[0].ean = '';
    assert.throws(() => AppVm.validarBackupJson(semEan), /EAN vazio/i);

    const eanErrado = JSON.parse(JSON.stringify(base));
    eanErrado.ajustesContagem[0].ean = '09999';
    assert.throws(() => AppVm.validarBackupJson(eanErrado), /diverge do inventário ou EAN/i);

    const difIncompativel = JSON.parse(JSON.stringify(base));
    difIncompativel.ajustesContagem[0].diferenca = -3;
    assert.throws(() => AppVm.validarBackupJson(difIncompativel), /incompatível/i);
  });

  it('C1 + A1 + A3: handlers DOM do modal Produtos Contados resolvem operador ativo, ajustam 200->195 e estornam sem erro', async () => {
    // Cria elementos DOM mínimos simulados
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

    const selOp = criarEl('select-operador-contagem', {
      value: '1',
      selectedIndex: 0,
      options: [{ value: '1', textContent: 'OP01 — Ana Operadora' }]
    });
    criarEl('campo-operador');
    criarEl('campo-local', { value: 'A1' });
    criarEl('campo-multiplicador', { value: '1' });
    criarEl('input-ean');
    criarEl('btn-desfazer');
    criarEl('tbody-bipagens');
    criarEl('btn-cadastrar-manual');
    criarEl('btn-fechar-modal');
    criarEl('form-manual');
    criarEl('btn-fechar-editar-bipagem');
    criarEl('form-editar-bipagem');
    criarEl('btn-simular-contagem');
    criarEl('btn-fechar-simulacao');
    criarEl('btn-iniciar-simulacao');
    criarEl('input-simular-txt');
    criarEl('tbody-produtos-contados');
    criarEl('analitico-info-registros');
    criarEl('analitico-paginacao');
    criarEl('analitico-pag-info');
    criarEl('btn-analitico-ant');
    criarEl('btn-analitico-prox');
    criarEl('modal-detalhe-produto-contagem');
    criarEl('detalhe-prod-ean');
    criarEl('detalhe-prod-sku');
    criarEl('detalhe-prod-desc');
    criarEl('detalhe-prod-bipagens-originais');
    criarEl('detalhe-prod-qtd-efetiva');
    criarEl('detalhe-prod-qtd-esperada');
    criarEl('detalhe-prod-divergencia');
    const elNovaQtd = criarEl('ajuste-nova-qtd');
    const elMotivo = criarEl('ajuste-motivo');
    const elOpExib = criarEl('ajuste-operador-exibicao');
    const elErro = criarEl('ajuste-erro');
    criarEl('btn-confirmar-ajuste-manual');
    criarEl('wrap-ajuste-endereco');
    criarEl('ajuste-endereco-id');
    criarEl('detalhe-hist-total');
    const tbodyHist = criarEl('tbody-historico-produto-contagem');
    const formAjuste = criarEl('form-ajuste-manual-ean');
    criarEl('alerta-bloqueio-contagem');
    criarEl('alerta-sem-inv-contagem');
    criarEl('corpo-contagem');
    criarEl('badge-inv-contagem');
    criarEl('contador-recentes');
    criarEl('metrica-lidos');
    criarEl('metrica-total-cad');
    criarEl('metrica-total-pecas');
    criarEl('metrica-total-bips');
    criarEl('barra-progresso-fill');
    criarEl('progresso-pct-txt');

    const tabelas = {
      inventarios: [{ id: 1, nome: 'Inv DOM', data: '2026-07-01', status: 'aberto' }],
      produtos: [{ id: 1, inventarioId: 1, ean: '0789100000001', codigo: 'SKU1', descricao: 'Produto DOM', qtdEstoque: 200, custoUnitario: 10 }],
      bipagens: [{ id: 10, inventarioId: 1, ean: '0789100000001', codigo: 'SKU1', descricao: 'Produto DOM', quantidade: 200, operador: 'OP01 — Ana Operadora', operadorId: 1, operadorCodigo: 'OP01', operadorNome: 'Ana Operadora', local: 'A1', dataHora: '2026-07-01T09:00:00.000Z' }],
      ajustesContagem: [],
      operadores: [{ id: 1, codigo: 'OP01', nome: 'Ana Operadora', status: 'ativo' }],
      configuracoes: [{ chave: 'controle_operadores_ativo', valor: true }],
      logs: []
    };
    let seqAj = 1;
    let seqLog = 1;
    const casar = (item, idx, val) => !idx ? true : (idx === 'inv_ean' ? (item.inventarioId === val[0] && item.ean === val[1]) : item[idx] === val);
    const dbMock = {
      VERSAO: 4,
      async get(s, id) { const k = s === 'configuracoes' ? 'chave' : 'id'; return (tabelas[s] || []).find(x => x[k] === id) || null; },
      async getAll(s, idx, val) { return (tabelas[s] || []).filter(x => casar(x, idx, val)); },
      async getOne(s, idx, val) { return (tabelas[s] || []).find(x => casar(x, idx, val)) || null; },
      async getLast(s, idx, val, lim) { return (tabelas[s] || []).filter(x => casar(x, idx, val)).slice(-lim).reverse(); },
      async add(s, obj) {
        const c = JSON.parse(JSON.stringify(obj));
        if (s === 'ajustesContagem') c.id = seqAj++;
        if (s === 'logs') c.id = seqLog++;
        tabelas[s].push(c);
        return c.id;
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

    const codigoOperadores = fs.readFileSync(path.join(__dirname, '..', 'js', 'operadores.js'), 'utf8');
    const codigoContagem = fs.readFileSync(path.join(__dirname, '..', 'js', 'contagem.js'), 'utf8');
    const ctx = {
      UI: uiMock,
      DB: dbMock,
      App: { obterAtivo: async () => tabelas.inventarios[0] },
      Analise,
      confirm: () => true,
      document: { addEventListener() {} },
      setTimeout, clearTimeout, console, Date, Math, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, Promise
    };
    vm.createContext(ctx);
    vm.runInContext(`${codigoOperadores}\n${codigoContagem}\nthis.__Contagem = Contagem;`, ctx);
    const ContagemVm = ctx.__Contagem;

    ContagemVm.inicializar();
    await ContagemVm.aoAbrirTela();
    selOp.value = '1';
    selOp.selectedIndex = 0;
    selOp.options = [{ value: '1', textContent: 'OP01 — Ana Operadora' }];

    // Abre modal pelo editarBipagem (A1) -> deve abrir modal analítico com saldo 200 e operador real (C1)
    await ContagemVm.editarBipagem(10);
    assert.equal(elementos.get('#modal-detalhe-produto-contagem').classList.contains('aberto'), true);
    assert.equal(elOpExib.value, 'OP01 — Ana Operadora');
    assert.equal(elNovaQtd.value, '200');

    // Submete ajuste 200 -> 195 com controle_operadores_ativo = true (C1)
    elNovaQtd.value = '195';
    elMotivo.value = 'Conferência física no modal';
    await formAjuste.dispatch('submit');
    assert.equal(elErro.textContent, '');
    assert.equal(tabelas.ajustesContagem.length, 1);
    assert.equal(tabelas.ajustesContagem[0].diferenca, -5);
    assert.equal(tabelas.ajustesContagem[0].operadorCodigo, 'OP01');

    // Executa estorno individual da bipagem #10 pelo botão do histórico (C1)
    // Primeiro ajusta para 200 para permitir estorno de -200 sem negativar
    elNovaQtd.value = '200';
    elMotivo.value = 'Restaurar antes de estornar';
    await formAjuste.dispatch('submit');
    await tbodyHist.dispatch('click', {
      target: { closest: () => ({ dataset: { acao: 'estornar-bipagem', id: '10' } }) }
    });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(tabelas.ajustesContagem.some(a => a.tipoEvento === 'ESTORNO_BIPAGEM' && a.bipagemOriginalId === 10 && a.operadorCodigo === 'OP01'), true);
  });
});
