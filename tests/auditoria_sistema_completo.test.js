const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const XLSX = require('../lib/xlsx.full.min.js');
const UI = require('../js/ui.js');
const Importador = require('../js/importar.js');
const Analise = require('../js/analise.js');
const Operadores = require('../js/operadores.js');
const Comparativo = require('../js/comparativo.js');
const Enderecos = require('../js/enderecos.js');
const Relatorios = require('../js/relatorios.js');

const RAIZ = path.resolve(__dirname, '..');

describe('Auditoria Completa — Offline, Integridade DOM/CSS e Responsividade (Itens 11 e 12)', () => {
  it('garante zero dependências externas HTTP/HTTPS, todos os #ids presentes no HTML e sem grid inline bloqueando mobile', () => {
    const html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
    const jsArquivos = fs.readdirSync(path.join(RAIZ, 'js')).filter(f => f.endsWith('.js'));

    // 1. Funcionamento 100% offline (nenhuma URL externa no HTML, CSS ou JS)
    const arquivosVerificar = ['index.html', 'css/style.css', ...jsArquivos.map(f => `js/${f}`)];
    for (const rel of arquivosVerificar) {
      const conteudo = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
      const urlsExternas = [...conteudo.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map(m => m[0]);
      assert.equal(urlsExternas.length, 0, `Arquivo ${rel} não deve conter URLs externas: ${urlsExternas.join(', ')}`);
    }

    // 2. Todos os seletores $('#id') nos módulos JS existem no index.html (ou nos campos dinâmicos de nível)
    const idsHtml = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
    Enderecos.NIVEIS_HIERARQUIA.forEach(n => idsHtml.add(`end-campo-${n.id}`));

    for (const jf of jsArquivos) {
      const codigo = fs.readFileSync(path.join(RAIZ, 'js', jf), 'utf8');
      for (const m of codigo.matchAll(/\$\(\s*['"]#([a-zA-Z0-9_-]+)['"]\s*\)/g)) {
        assert.ok(idsHtml.has(m[1]), `Seletor #${m[1]} usado em ${jf} deve existir em index.html`);
      }
    }

    // 3. Responsividade: nenhuma barra .dash-filtros-grid pode usar grid-template-columns inline que anule media queries
    const gridsInline = [...html.matchAll(/class="[^"]*dash-filtros-grid[^"]*"\s+style="[^"]*grid-template-columns:[^"]*"/g)];
    assert.equal(gridsInline.length, 0, 'Não deve haver grid-template-columns inline em .dash-filtros-grid');
  });
});

describe('Auditoria Completa — Importação Real estoque_com_erros.xlsx e Compatibilidade v1/v2 (Itens 2, 3 e 4)', () => {
  it('detecta exatamente 30 válidos e os 70 erros oficiais em dados_teste/estoque_com_erros.xlsx', () => {
    const wb = XLSX.read(fs.readFileSync(path.join(RAIZ, 'dados_teste', 'estoque_com_erros.xlsx')), {
      type: 'buffer',
      raw: false,
      cellText: true,
      codepage: 65001
    });
    const matriz = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });

    let validos = 0;
    const porTipo = {};
    const eansVistos = new Set();

    for (let r = 1; r < matriz.length; r++) {
      const lin = matriz[r];
      if (lin.every(c => String(c ?? '').trim() === '')) continue;
      const cod = UI.normalizarCodigo(lin[0]);
      const ean = UI.normalizarEan(String(lin[1] ?? '').trim());
      const desc = String(lin[2] ?? '').trim();
      const rq = Importador.parseQuantidade(lin[5]);
      const rc = Importador.parseCusto(lin[6]);

      const errs = [];
      if (!cod) errs.push('Código Vazio');
      if (!desc) errs.push('Descrição Vazia');
      if (!ean) errs.push('EAN Vazio');
      else if (Importador.isNotacaoCientifica(ean)) errs.push('EAN Notação Científica');
      else if (eansVistos.has(ean)) errs.push('EAN Duplicado');
      else eansVistos.add(ean);
      if (!rq.valido) errs.push(rq.tipo);
      if (!rc.valido) errs.push(rc.tipo);

      if (errs.length === 0) validos++;
      else errs.forEach(t => { porTipo[t] = (porTipo[t] || 0) + 1; });
    }

    assert.equal(validos, 30);
    assert.deepEqual(porTipo, {
      'EAN Vazio': 15,
      'EAN Duplicado': 15,
      'Quantidade Inválida': 15,
      'Custo Negativo': 15,
      'EAN Notação Científica': 10
    });
  });

  it('mantém consistência de período e cálculos em inventários legados (v1) sem dataHora, sem operadorCodigo e sem endereços', () => {
    const invLegado = { id: 1, nome: 'Inventário Legado 2025', data: '2025-11-20', status: 'encerrado' };
    const prodsLegado = [
      { id: 1, inventarioId: 1, codigo: '001', ean: '0789000000018', descricao: 'Item A', categoria: 'Geral', localizacao: 'G1', qtdEstoque: 10, custoUnitario: 20 }
    ];
    // Bipagem v1 legada: sem dataHora, sem operadorCodigo, sem enderecoId
    const bipsLegado = [
      { id: 1, inventarioId: 1, ean: '0789000000018', quantidade: 8, operador: 'Balcão' }
    ];

    assert.equal(Analise.extrairDataIso('data_invalida_xyz'), '');

    const filtroPeriodo = { dataDe: '2025-11-01', dataAte: '2025-11-30' };
    const bipsDash = Analise.filtrarBipagensPorPeriodo(bipsLegado, filtroPeriodo.dataDe, filtroPeriodo.dataAte, invLegado.data);
    assert.equal(bipsDash.length, 1);

    const rel = Relatorios.montarDadosRelatorioGerencial({
      inventario: invLegado,
      produtos: prodsLegado,
      bipagens: bipsLegado,
      filtros: filtroPeriodo
    });
    assert.equal(rel.executivo.valorTotalDivergenciasAbs, 40); // |-2 * 20| = 40

    const opMetricas = Operadores.calcularAnaliseGerencialOperadores({
      produtos: prodsLegado,
      bipagens: bipsLegado,
      operadores: [],
      logs: [],
      dataDe: filtroPeriodo.dataDe,
      dataAte: filtroPeriodo.dataAte,
      dataFallbackInv: invLegado.data
    });
    assert.equal(opMetricas.length, 1);
    assert.equal(opMetricas[0].unidadesContadas, 8);
    assert.equal(opMetricas[0].valorDivergenciasAbs, 40);
  });

  it('calcula impacto financeiro único (sem dupla contagem) em SKU multi-endereço sem rateio fixo', () => {
    const prods = [
      { id: 1, inventarioId: 1, codigo: 'P10', ean: '7890000000103', descricao: 'Item Multi', categoria: 'Geral', qtdEstoque: 20, custoUnitario: 15 }
    ];
    const enderecos = [
      { id: 1, codigo: 'R01-01', rua: '01', posicao: '01', status: 'ativo' },
      { id: 2, codigo: 'R01-02', rua: '01', posicao: '02', status: 'ativo' }
    ];
    const vinculos = [
      { id: 1, inventarioId: 1, ean: '7890000000103', enderecoId: 1, enderecoCodigo: 'R01-01', qtdEsperada: null },
      { id: 2, inventarioId: 1, ean: '7890000000103', enderecoId: 2, enderecoCodigo: 'R01-02', qtdEsperada: null }
    ];
    // Contou 14 un no total (faltam 6 un * R$ 15 = R$ 90,00 — deve ser contabilizado 1 vez, não 2x!)
    const bipagens = [
      { id: 1, inventarioId: 1, ean: '7890000000103', quantidade: 14, enderecoId: 1, local: 'R01-01' }
    ];

    const res = Enderecos.analisarInventarioPorEndereco({ produtos: prods, bipagens, enderecos, vinculos, escopoRegistros: [] });
    assert.equal(res.indicadores.impactoFinanceiroEnderecosAbs, 90);
    assert.equal(res.indicadores.qtdEnderecosComDivergencia, 1);
  });
});

describe('Auditoria Completa — Validação Estrita de Backups Corrompidos e Performance 50k/100k (Itens 1, 13 e 14)', () => {
  it('rejeita backups com versão futura, referências órfãs ou chaves únicas duplicadas antes de limpar dados', () => {
    const sandbox = {
      console, setTimeout, clearTimeout, Date, Math, Number, String, Boolean, Array, Object, Set, Map, Promise, RegExp, JSON, Intl, Error,
      document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] },
      window: { addEventListener() {} },
      navigator: {},
      UI,
      Enderecos,
      DB: { VERSAO: 3 }
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(RAIZ, 'js', 'app.js'), 'utf8'), sandbox);

    // Versão futura rejeitada
    assert.throws(
      () => vm.runInContext(`App.validarBackupJson({ versaoSchema: 99, inventarios: [], produtos: [], bipagens: [], configuracoes: [] })`, sandbox),
      /versão futura/i
    );

    // Vínculo duplicado (mesmo inventarioId + ean + enderecoId) rejeitado na pré-validação
    assert.throws(
      () => vm.runInContext(`App.validarBackupJson({
        versaoSchema: 3,
        inventarios: [{ id: 1, nome: 'Inv', data: '2026-01-01', status: 'aberto' }],
        produtos: [{ id: 1, inventarioId: 1, codigo: 'P1', ean: '7891', descricao: 'Item', qtdEstoque: 5, custoUnitario: 10 }],
        bipagens: [],
        configuracoes: [],
        enderecos: [{ id: 10, codigo: 'CD01-01', rua: '01' }],
        vinculosEndereco: [
          { id: 1, inventarioId: 1, ean: '7891', enderecoId: 10 },
          { id: 2, inventarioId: 1, ean: '7891', enderecoId: 10 }
        ]
      })`, sandbox),
      /Vínculo duplicado/i
    );

    // Endereços com códigos distintos porém mesma estrutura física de níveis rejeitados
    assert.throws(
      () => vm.runInContext(`App.validarBackupJson({
        versaoSchema: 3,
        inventarios: [],
        produtos: [],
        bipagens: [],
        configuracoes: [],
        enderecos: [
          { id: 1, codigo: 'END-A', deposito: 'CD1', rua: '01' },
          { id: 2, codigo: 'END-B', deposito: 'CD1', rua: '01' }
        ]
      })`, sandbox),
      /Combinação estrutural de níveis duplicada/i
    );
  });

  it('processa 50.000 produtos e 100.000 bipagens em memória com integridade e alta velocidade (< 1,5s por motor)', () => {
    const prods = new Array(50000);
    const bips = new Array(100000);
    for (let i = 1; i <= 50000; i++) {
      const ean = (i % 5 === 0 ? '0789' : '7891') + String(i).padStart(9, '0');
      prods[i - 1] = {
        id: i,
        inventarioId: 1,
        codigo: `P${String(i).padStart(6, '0')}`,
        ean,
        descricao: `Produto #${i}`,
        categoria: i % 2 === 0 ? 'Mercearia' : 'Bebidas',
        localizacao: 'A-01-1',
        qtdEstoque: 2,
        custoUnitario: 10
      };
    }
    for (let i = 0; i < 100000; i++) {
      const p = prods[i % 50000];
      bips[i] = { id: i + 1, inventarioId: 1, ean: p.ean, quantidade: 1, operador: 'OP01 — Ana', operadorCodigo: 'OP01' };
    }

    const t0 = performance.now();
    const cruzados = Analise.cruzarDados(prods, bips);
    const resumo = Analise.calcularResumo(cruzados);
    const duracaoMs = performance.now() - t0;

    assert.equal(resumo.totalCadastrados, 50000);
    assert.equal(resumo.corretos, 50000);
    assert.equal(resumo.acuraciaPct, '100.0');
    assert.equal(resumo.acuracidadeFinanceiraPct, '100.0');
    assert.ok(duracaoMs < 1500, `Cruzamento 50k x 100k levou ${duracaoMs.toFixed(1)}ms (esperado < 1500ms)`);
  });
});
