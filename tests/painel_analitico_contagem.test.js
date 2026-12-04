const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Contagem = require('../js/contagem.js');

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
    async getOneByIndex(nome, idx, val) {
      return tabelas[nome].find(x => casar(x, idx, val)) || null;
    },
    async getOne(nome, idx, val) {
      return tabelas[nome].find(x => casar(x, idx, val)) || null;
    }
  };
}

describe('Painel Analítico de Contagem ("Produtos Contados")', () => {
  it('pesquisa por EAN, SKU e descrição preservando zeros à esquerda', () => {
    const amostra = [
      { ean: '0789100010010', codigo: 'SKU-001', descricao: 'Café Torrado 500g', qtdBipadaBruta: 20, qtdEfetiva: 20, difQtd: 0, qtdAjustesManuais: 0, qtdEstornos: 0, ultimaDataHora: '2026-06-01T10:00:00.000Z' },
      { ean: '0789100020020', codigo: 'SKU-002', descricao: 'Açúcar Cristal 1kg', qtdBipadaBruta: 50, qtdEfetiva: 45, difQtd: -5, qtdAjustesManuais: 1, qtdEstornos: 0, ultimaDataHora: '2026-06-01T11:00:00.000Z' },
      { ean: '0789100030030', codigo: 'SKU-003', descricao: 'Arroz Integral 1kg', qtdBipadaBruta: 10, qtdEfetiva: 8, difQtd: 2, qtdAjustesManuais: 0, qtdEstornos: 1, ultimaDataHora: '2026-06-01T09:00:00.000Z' }
    ];

    assert.equal(Contagem.filtrarOrdenarProdutosContados(amostra, { busca: '078910001' }).length, 1);
    assert.equal(Contagem.filtrarOrdenarProdutosContados(amostra, { busca: 'sku-002' })[0].ean, '0789100020020');
    assert.equal(Contagem.filtrarOrdenarProdutosContados(amostra, { busca: 'integral' })[0].codigo, 'SKU-003');
  });

  it('aplica corretamente filtros (todos, divergencia, ajustados, estornos) e ordenações', () => {
    const amostra = [
      { ean: '001', codigo: 'A', descricao: 'Zebra Produto', qtdBipadaBruta: 10, qtdEfetiva: 10, difQtd: 0, qtdAjustesManuais: 0, qtdEstornos: 0, ultimaDataHora: '2026-06-01T10:00:00.000Z' },
      { ean: '002', codigo: 'B', descricao: 'Alfa Produto', qtdBipadaBruta: 100, qtdEfetiva: 95, difQtd: -15, qtdAjustesManuais: 1, qtdEstornos: 0, ultimaDataHora: '2026-06-01T12:00:00.000Z' },
      { ean: '003', codigo: 'C', descricao: 'Meio Produto', qtdBipadaBruta: 30, qtdEfetiva: 25, difQtd: 5, qtdAjustesManuais: 0, qtdEstornos: 1, ultimaDataHora: '2026-06-01T11:00:00.000Z' }
    ];

    assert.equal(Contagem.filtrarOrdenarProdutosContados(amostra, { filtro: 'todos' }).length, 3);
    assert.deepEqual(
      Contagem.filtrarOrdenarProdutosContados(amostra, { filtro: 'divergencia' }).map(x => x.ean),
      ['002', '003']
    );
    assert.deepEqual(
      Contagem.filtrarOrdenarProdutosContados(amostra, { filtro: 'ajustados' }).map(x => x.ean),
      ['002']
    );
    assert.deepEqual(
      Contagem.filtrarOrdenarProdutosContados(amostra, { filtro: 'estornos' }).map(x => x.ean),
      ['003']
    );

    assert.deepEqual(
      Contagem.filtrarOrdenarProdutosContados(amostra, { ordenacao: 'recentes' }).map(x => x.ean),
      ['002', '003', '001']
    );
    assert.deepEqual(
      Contagem.filtrarOrdenarProdutosContados(amostra, { ordenacao: 'maior_qtd' }).map(x => x.ean),
      ['002', '003', '001']
    );
    assert.deepEqual(
      Contagem.filtrarOrdenarProdutosContados(amostra, { ordenacao: 'maior_divergencia' }).map(x => x.ean),
      ['002', '003', '001']
    );
    assert.deepEqual(
      Contagem.filtrarOrdenarProdutosContados(amostra, { ordenacao: 'alfabetica' }).map(x => x.ean),
      ['002', '003', '001']
    );
  });

  it('integra resumo, ajuste 200 -> 195 e estorno individual preservando histórico completo', async () => {
    const db = criarDbV4Memoria();
    const opId = await db.add('operadores', { nome: 'Supervisor', codigo: 'SUP01', status: 'ativo', dataCriacao: '2026-06-01T07:50:00.000Z' });
    const invId = await db.add('inventarios', { nome: 'Inv Painel Analítico', status: 'aberto', dataCriacao: '2026-06-01T08:00:00.000Z' });
    await db.add('produtos', { inventarioId: invId, ean: '0789123456789', codigo: 'SKU-200', descricao: 'Produto Teste 200', qtdEstoque: 195, custo: 10 });

    const b1 = await db.add('bipagens', { inventarioId: invId, ean: '0789123456789', descricao: 'Produto Teste 200', quantidade: 150, operador: 'Maria', local: 'A1', dataHora: '2026-06-01T09:00:00.000Z' });
    const b2 = await db.add('bipagens', { inventarioId: invId, ean: '0789123456789', descricao: 'Produto Teste 200', quantidade: 50, operador: 'João', local: 'A1', dataHora: '2026-06-01T09:05:00.000Z' });
    assert.ok(b1 && b2);

    const ajRes = await Contagem.registrarAjusteManual({
      inventarioId: invId,
      ean: '0789123456789',
      novaQuantidade: 195,
      motivo: 'Conferência manual de caixa aberta',
      operadorId: opId
    }, db);
    assert.ok(ajRes.id);
    assert.equal(ajRes.diferenca, -5);

    const resumoPosAjuste = await Contagem.obterResumoContagemPorEan(invId, { ean: '0789123456789' }, db);
    assert.equal(resumoPosAjuste.length, 1);
    assert.equal(resumoPosAjuste[0].qtdBipadaBruta, 200);
    assert.equal(resumoPosAjuste[0].qtdEfetiva, 195);
    assert.equal(resumoPosAjuste[0].difQtd, 0);
    assert.equal(resumoPosAjuste[0].qtdAjustesManuais, 1);

    const estRes = await Contagem.registrarEstornoIndividual({
      inventarioId: invId,
      bipagemId: b2,
      motivo: 'Leitura em duplicidade na esteira',
      operadorId: opId
    }, db);
    assert.ok(estRes.id);

    const resumoFinal = await Contagem.obterResumoContagemPorEan(invId, { ean: '0789123456789' }, db);
    assert.equal(resumoFinal[0].qtdBipadaBruta, 200);
    assert.equal(resumoFinal[0].qtdEfetiva, 145);
    assert.equal(resumoFinal[0].qtdEstornos, 1);
    assert.equal(resumoFinal[0].difQtd, -50);

    const historico = await Contagem.listarHistoricoEventosContagem(invId, '0789123456789', db);
    assert.equal(historico.length, 4);
    assert.equal(historico.filter(e => e.origem === 'BIPAGEM').length, 2);
    assert.equal(historico.filter(e => e.origem === 'AJUSTE').length, 2);
  });

  it('possui todos os elementos e seletores esperados em index.html e css/style.css', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'style.css'), 'utf8');

    const idsEsperados = [
      'tab-contagem-recentes',
      'tab-contagem-analitico',
      'contagem-painel-recentes',
      'contagem-painel-analitico',
      'analitico-busca-ean',
      'analitico-filtro',
      'analitico-ordem',
      'tbody-produtos-contados',
      'analitico-paginacao',
      'modal-detalhe-produto-contagem',
      'form-ajuste-manual-ean',
      'ajuste-nova-qtd',
      'ajuste-motivo',
      'tbody-historico-produto-contagem'
    ];
    for (const id of idsEsperados) {
      assert.ok(html.includes(`id="${id}"`), `Esperado id="${id}" em index.html`);
    }
    assert.ok(css.includes('.analitico-controles'));
    assert.ok(css.includes('.modal-box-largo'));
  });
});
