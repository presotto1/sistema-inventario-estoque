const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = require('../js/ui.js');
const Analise = require('../js/analise.js');

function montarAmbienteContagem({ atrasoAddMs = 0, gatePrimeiraBipagem = null, acelerarPolling15ms = false } = {}) {
  const elementos = new Map();
  const criarEl = (id, props = {}) => {
    const listeners = {};
    const classes = new Set();
    const el = {
      id, value: '', textContent: '', innerHTML: '', disabled: false,
      style: {}, dataset: {}, options: [], selectedIndex: -1,
      querySelector: () => ({ disabled: false }),
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c)
      },
      addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
      dispatch(ev, evtObj = {}) {
        const fns = listeners[ev] || [];
        const resultados = [];
        for (const fn of fns) {
          resultados.push(fn({ preventDefault() {}, target: el, ...evtObj }));
        }
        return Promise.all(resultados);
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
  const elNovaQtd = criarEl('ajuste-nova-qtd');
  const elMotivo = criarEl('ajuste-motivo');
  const formAjuste = criarEl('form-ajuste-manual-ean');
  const formManual = criarEl('form-manual');
  const manualEan = criarEl('manual-ean');
  const manualDesc = criarEl('manual-desc');
  const manualQtd = criarEl('manual-qtd', { value: '3' });
  const manualLocal = criarEl('manual-local', { value: 'A1' });

  const tabelas = {
    inventarios: [{ id: 1, nome: 'Inv ALTO02', data: '2026-12-08', status: 'aberto' }],
    produtos: [
      { id: 1, inventarioId: 1, ean: '0789000000001', codigo: 'SKU1', descricao: 'Produto 1', qtdEstoque: 20, custoUnitario: 10 }
    ],
    bipagens: [
      {
        id: 1, inventarioId: 1, ean: '0789000000001', codigo: 'SKU1', descricao: 'Produto 1',
        quantidade: 10, operador: 'OP01 — Ana Operadora', operadorId: 1, operadorCodigo: 'OP01',
        operadorNome: 'Ana Operadora', local: 'A1', dataHora: '2026-12-08T09:00:00.000Z'
      }
    ],
    ajustesContagem: [],
    operadores: [{ id: 1, codigo: 'OP01', nome: 'Ana Operadora', status: 'ativo' }],
    configuracoes: [{ chave: 'controle_operadores_ativo', valor: true }],
    logs: []
  };

  let seqProd = 10;
  let seqBip = 2;
  let seqAj = 1;
  let seqLog = 1;
  let escritasPrincipaisAtivas = 0;
  let concorrenciaMaxima = 0;
  let primeiraBipagemUsouGate = false;
  const ordemEventos = [];

  const casar = (item, idx, val) => !idx ? true : (idx === 'inv_ean' ? (item.inventarioId === val[0] && item.ean === val[1]) : item[idx] === val);

  const dbMock = {
    VERSAO: 4,
    async get(s, id) { const k = s === 'configuracoes' ? 'chave' : 'id'; return (tabelas[s] || []).find(x => x[k] === id) || null; },
    async getAll(s, idx, val) { return (tabelas[s] || []).filter(x => casar(x, idx, val)); },
    async getOne(s, idx, val) { return (tabelas[s] || []).find(x => casar(x, idx, val)) || null; },
    async getLast(s, idx, val, lim) { return (tabelas[s] || []).filter(x => casar(x, idx, val)).slice(-lim).reverse(); },
    async delete(s, id) {
      const idx = (tabelas[s] || []).findIndex(x => x.id === id);
      if (idx >= 0) tabelas[s].splice(idx, 1);
    },
    async add(s, obj) {
      const ehEscritaContagem = s === 'bipagens' || s === 'ajustesContagem';
      if (ehEscritaContagem) {
        escritasPrincipaisAtivas++;
        if (escritasPrincipaisAtivas > concorrenciaMaxima) {
          concorrenciaMaxima = escritasPrincipaisAtivas;
        }
        ordemEventos.push(`inicio:${s}:${obj.tipoEvento || obj.tipoLancamento || 'BIP'}`);
      }

      try {
        if (s === 'bipagens' && gatePrimeiraBipagem && !primeiraBipagemUsouGate) {
          primeiraBipagemUsouGate = true;
          await gatePrimeiraBipagem.promessa;
        } else if (ehEscritaContagem && atrasoAddMs > 0) {
          await new Promise(r => setTimeout(r, atrasoAddMs));
        }

        const c = JSON.parse(JSON.stringify(obj));
        if (s === 'produtos') c.id = seqProd++;
        if (s === 'bipagens') c.id = seqBip++;
        if (s === 'ajustesContagem') c.id = seqAj++;
        if (s === 'logs') c.id = seqLog++;
        tabelas[s].push(c);

        if (ehEscritaContagem) {
          ordemEventos.push(`fim:${s}:${obj.tipoEvento || obj.tipoLancamento || 'BIP'}`);
        }
        return c.id;
      } finally {
        if (ehEscritaContagem) {
          escritasPrincipaisAtivas--;
        }
      }
    }
  };

  const setTimeoutVm = (fn, ms, ...args) => {
    if (acelerarPolling15ms && ms === 15) {
      return setImmediate(fn, ...args);
    }
    return setTimeout(fn, ms, ...args);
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
    setTimeout: setTimeoutVm,
    clearTimeout,
    console, Date, Math, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, Promise
  };
  vm.createContext(ctx);
  vm.runInContext(`${codigoOperadores}\n${codigoContagem}\nthis.__Contagem = Contagem;`, ctx);

  return {
    Contagem: ctx.__Contagem,
    tabelas,
    elementos,
    inputEan,
    selOp,
    elNovaQtd,
    elMotivo,
    formAjuste,
    formManual,
    manualEan,
    manualDesc,
    manualQtd,
    manualLocal,
    obterConcorrenciaMaxima: () => concorrenciaMaxima,
    ordemEventos
  };
}

describe('ALTO-02 — Fila única serializando bipagem, item manual, ajuste, estorno, desfazer e excluir', () => {
  it('serializa bipagem, item manual e excluir/desfazer disparados durante um ajuste manual (sem atropelo)', async () => {
    const amb = montarAmbienteContagem({ atrasoAddMs: 35 });
    amb.Contagem.inicializar();
    await amb.Contagem.aoAbrirTela();
    amb.selOp.value = '1';

    await amb.Contagem.abrirModalProdutoContagem('0789000000001');
    amb.elNovaQtd.value = '15';
    amb.elMotivo.value = 'Ajuste lento em andamento';

    // 1. Dispara ajuste (10 -> 15) sem aguardar conclusão imediata
    const pAjuste = amb.formAjuste.dispatch('submit');

    // Aguarda 5ms para garantir que o ajuste já iniciou sua gravação no banco
    await new Promise(r => setTimeout(r, 5));

    // 2. Enquanto o ajuste grava, o leitor bipa +1 do mesmo EAN, cadastra 1 item manual (+3) e estorna via excluirBipagem
    amb.inputEan.value = '0789000000001';
    amb.inputEan.dispatch('keydown', { key: 'Enter' });

    amb.manualEan.value = '0789999999999';
    amb.manualDesc.value = 'Avulso Concorrente';
    amb.manualQtd.value = '3';
    const pManual = amb.formManual.dispatch('submit');

    const pExcluir = amb.Contagem.excluirBipagem(1);

    await Promise.all([pAjuste, pManual, pExcluir]);
    await new Promise(r => setTimeout(r, 120));

    // Nenhuma operação de escrita pode ter rodado em paralelo com outra
    assert.equal(
      amb.obterConcorrenciaMaxima(),
      1,
      `Operações de contagem se atropelaram (concorrência máxima = ${amb.obterConcorrenciaMaxima()}, eventos: ${amb.ordemEventos.join(' -> ')})`
    );

    // A bipagem enfileirada durante o ajuste só deve ter rodado APÓS o ajuste terminar (enxergando saldo 15 -> 16)
    const bipDuranteAjuste = amb.tabelas.bipagens.find(b => b.id === 2);
    assert.ok(bipDuranteAjuste, 'Bipagem disparada durante o ajuste deve ter sido registrada');
    assert.equal(
      bipDuranteAjuste.qtdAcumuladaAntes,
      15,
      'A bipagem após o ajuste 10->15 deve enxergar qtdAcumuladaAntes = 15 (e não 10 obsoleto)'
    );
  });

  it('não desiste após 1,5 s quando uma bipagem anterior ainda está em processamento', async () => {
    let liberarBipagem;
    const gate = { promessa: new Promise(r => { liberarBipagem = r; }) };

    const amb = montarAmbienteContagem({ gatePrimeiraBipagem: gate, acelerarPolling15ms: true });
    amb.Contagem.inicializar();
    await amb.Contagem.aoAbrirTela();
    amb.selOp.value = '1';
    await amb.Contagem.abrirModalProdutoContagem('0789000000001');

    // 1. Dispara bipagem lenta (+1: 10 -> 11) que fica retida por mais de 1,5 s simulados
    amb.inputEan.value = '0789000000001';
    amb.inputEan.dispatch('keydown', { key: 'Enter' });
    await new Promise(r => setTimeout(r, 10));

    // 2. Operador solicita ajuste para quantidade final desejada = 20
    amb.elNovaQtd.value = '20';
    amb.elMotivo.value = 'Ajuste aguardando fila lenta';
    const pAjuste = amb.formAjuste.dispatch('submit');

    // Dá tempo suficiente para estourar qualquer polling de 100 tentativas (1,5 s)
    await new Promise(r => setTimeout(r, 25));

    // O ajuste NÃO pode ter começado antes da bipagem lenta terminar!
    assert.equal(
      amb.tabelas.ajustesContagem.length,
      0,
      'O ajuste não deve desistir de esperar após 1,5 s e atropelar a bipagem em andamento'
    );

    // Libera a bipagem lenta (saldo passa a 11) e aguarda o ajuste concluir (11 -> 20, diferença +9)
    liberarBipagem();
    await pAjuste;
    await new Promise(r => setTimeout(r, 30));

    assert.equal(amb.obterConcorrenciaMaxima(), 1);
    assert.equal(amb.tabelas.ajustesContagem.length, 1);
    assert.equal(amb.tabelas.ajustesContagem[0].quantidadeAnterior, 11);
    assert.equal(amb.tabelas.ajustesContagem[0].quantidadeNova, 20);
    assert.equal(amb.tabelas.ajustesContagem[0].diferenca, 9);
  });
});
