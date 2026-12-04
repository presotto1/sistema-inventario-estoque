const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const Analise = require('../js/analise.js');
const Contagem = require('../js/contagem.js');
const Operadores = require('../js/operadores.js');
const Enderecos = require('../js/enderecos.js');
const Comparativo = require('../js/comparativo.js');
const Relatorios = require('../js/relatorios.js');
const UI = require('../js/ui.js');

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
    if (idx === 'inv_endereco') return item.inventarioId === val[0] && item.enderecoId === val[1];
    if (idx === 'inv_ean_end') return item.inventarioId === val[0] && item.ean === val[1] && item.enderecoId === val[2];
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
    async getOne(nome, idx, val) {
      return tabelas[nome].find(x => casar(x, idx, val)) || null;
    },
    async getOneByIndex(nome, idx, val) {
      return tabelas[nome].find(x => casar(x, idx, val)) || null;
    }
  };
}

function carregarAppEmVm() {
  const codigo = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  const ctx = {
    UI,
    DB: { VERSAO: 4 },
    document: { addEventListener() {} },
    console,
    Date,
    Math,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    JSON,
    Error,
    Promise
  };
  vm.createContext(ctx);
  vm.runInContext(`${codigo}\nthis.__App = App;`, ctx);
  return ctx.__App;
}

describe('Etapa 4 — Integração Consistente do Motor em Todos os 12 Módulos (200 - 5 - 1 = 194)', () => {
  it('garante exatamente 194 unidades efetivas e rastreabilidade integral em todos os módulos', async () => {
    const db = criarDbV4Memoria();

    // 1. Operadores distintos: OP01 bipa, OP02 realiza ajuste manual e estorno
    const op1Id = await db.add('operadores', { nome: 'Ana Operadora', codigo: 'OP01', status: 'ativo' });
    const op2Id = await db.add('operadores', { nome: 'Carlos Supervisor', codigo: 'OP02', status: 'ativo' });

    // 2. Dois endereços físicos distintos para o mesmo SKU
    const endAId = await db.add('enderecos', { codigo: 'D01-R01-P01', deposito: 'D01', rua: 'R01', posicao: 'P01', status: 'ativo' });
    const endBId = await db.add('enderecos', { codigo: 'D01-R02-P02', deposito: 'D01', rua: 'R02', posicao: 'P02', status: 'ativo' });

    // 3. Inventário com 1 SKU (estoque esperado = 200, custo unitário = R$ 10,00 -> valor estoque = R$ 2.000,00)
    const invId = await db.add('inventarios', { nome: 'Inv Integração 194', data: '2026-06-15', status: 'aberto' });
    await db.add('produtos', {
      inventarioId: invId,
      codigo: 'SKU-194',
      ean: '0789000000194',
      descricao: 'Produto Integração Multi-Endereço',
      categoria: 'Bebidas',
      qtdEstoque: 200,
      custoUnitario: 10
    });
    await db.add('vinculosEndereco', { inventarioId: invId, ean: '0789000000194', enderecoId: endAId, enderecoCodigo: 'D01-R01-P01', qtdEsperada: 120 });
    await db.add('vinculosEndereco', { inventarioId: invId, ean: '0789000000194', enderecoId: endBId, enderecoCodigo: 'D01-R02-P02', qtdEsperada: 80 });

    // 4. Bipagens originais totalizando 200: 120 em END-A + 79 em END-B + 1 em END-B
    await db.add('bipagens', {
      inventarioId: invId, ean: '0789000000194', codigo: 'SKU-194', descricao: 'Produto Integração Multi-Endereço',
      quantidade: 120, operadorId: op1Id, operadorCodigo: 'OP01', operadorNome: 'Ana Operadora', operador: 'OP01 — Ana Operadora',
      enderecoId: endAId, local: 'D01-R01-P01', dataHora: '2026-06-15T09:00:00.000Z'
    });
    await db.add('bipagens', {
      inventarioId: invId, ean: '0789000000194', codigo: 'SKU-194', descricao: 'Produto Integração Multi-Endereço',
      quantidade: 79, operadorId: op1Id, operadorCodigo: 'OP01', operadorNome: 'Ana Operadora', operador: 'OP01 — Ana Operadora',
      enderecoId: endBId, local: 'D01-R02-P02', dataHora: '2026-06-15T09:05:00.000Z'
    });
    const bipEstornarId = await db.add('bipagens', {
      inventarioId: invId, ean: '0789000000194', codigo: 'SKU-194', descricao: 'Produto Integração Multi-Endereço',
      quantidade: 1, operadorId: op1Id, operadorCodigo: 'OP01', operadorNome: 'Ana Operadora', operador: 'OP01 — Ana Operadora',
      enderecoId: endBId, local: 'D01-R02-P02', dataHora: '2026-06-15T09:06:00.000Z'
    });

    // 5. Ajuste manual: -5 associado especificamente a END-A (200 -> 195) pelo OP02
    const aj = await Contagem.registrarAjusteManual({
      inventarioId: invId,
      ean: '0789000000194',
      novaQuantidade: 195,
      motivo: 'Avaria física em END-A',
      operadorId: op2Id,
      enderecoId: endAId
    }, db);
    assert.equal(aj.diferenca, -5);
    assert.equal(aj.enderecoId, endAId);

    // 6. Estorno individual: -1 da bipagem em END-B (195 -> 194) pelo OP02
    const est = await Contagem.registrarEstornoIndividual({
      inventarioId: invId,
      bipagemId: bipEstornarId,
      motivo: 'Leitura duplicada em END-B',
      operadorId: op2Id
    }, db);
    assert.equal(est.diferenca, -1);
    assert.equal(est.enderecoId, endBId);

    const produtos = await db.getAll('produtos', 'inventarioId', invId);
    const bipagens = await db.getAll('bipagens', 'inventarioId', invId);
    const ajustes = await db.getAll('ajustesContagem', 'inventarioId', invId);
    const logs = await db.getAll('logs', 'inventarioId', invId);
    const operadores = await db.getAll('operadores');
    const enderecos = await db.getAll('enderecos');
    const vinculos = await db.getAll('vinculosEndereco', 'inventarioId', invId);
    const inv = await db.get('inventarios', invId);

    // --- MÓDULO 1 & 2: Contagem e Painel Produtos Contados ---
    const resumoEan = await Contagem.obterResumoContagemPorEan(invId, {}, db);
    assert.equal(resumoEan.length, 1);
    assert.equal(resumoEan[0].qtdBipadaBruta, 200);
    assert.equal(resumoEan[0].qtdEfetiva, 194);
    assert.equal(resumoEan[0].difQtd, -6);
    assert.equal(resumoEan[0].qtdAjustesManuais, 1);
    assert.equal(resumoEan[0].qtdEstornos, 1);

    const historicoEan = await Contagem.listarHistoricoEventosContagem(invId, '0789000000194', db);
    assert.equal(historicoEan.length, 5); // 3 bipagens originais + 1 ajuste + 1 estorno

    // --- MÓDULO 3, 5 & 6: Divergências, Acuracidade e Impacto Financeiro ---
    const cruzados = Analise.cruzarDados(produtos, bipagens, ajustes);
    assert.equal(cruzados[0].qtdBipadaBruta, 200);
    assert.equal(cruzados[0].qtdContada, 194);
    assert.equal(cruzados[0].difQtd, -6);
    assert.equal(cruzados[0].difValor, -60);
    assert.equal(cruzados[0].possuiAjusteManual, true);
    assert.equal(cruzados[0].possuiEstorno, true);

    const resumoAnalise = Analise.calcularResumo(cruzados);
    assert.equal(resumoAnalise.totalUnidadesBipadasBrutas, 200);
    assert.equal(resumoAnalise.totalUnidadesContadas, 194);
    assert.equal(resumoAnalise.valorTotalEstoque, 2000);
    assert.equal(resumoAnalise.valorTotalContado, 1940);
    assert.equal(resumoAnalise.totalDivergenciaAbsVal, 60);
    assert.equal(resumoAnalise.acuracidadeFinanceiraPct, '97.0');
    assert.equal(resumoAnalise.totalProdutosAjustados, 1);

    // --- MÓDULO 4: Dashboard Executivo ---
    const dash = Analise.calcularAgregacoesDashboard(cruzados);
    assert.equal(dash.resumo.totalUnidadesContadas, 194);
    assert.equal(dash.resumo.valorTotalContado, 1940);
    assert.equal(dash.impactoFinanceiro.faltaAbsVal, 60);
    assert.equal(dash.topImpacto[0].difQtd, -6);

    // --- MÓDULO 7 & 8: Relatórios PDF (HTML A4) e Exportações Excel ---
    const dadosRel = Relatorios.montarDadosRelatorioGerencial({
      inventario: inv,
      produtos,
      bipagens,
      ajustes,
      enderecos,
      vinculosEndereco: vinculos
    });
    assert.equal(dadosRel.executivo.totalUnidadesContadas, 194);
    assert.equal(dadosRel.executivo.totalUnidadesBipadasBrutas, 200);
    assert.equal(dadosRel.executivo.valorTotalContado, 1940);
    assert.equal(dadosRel.executivo.totalProdutosAjustados, 1);
    assert.equal(dadosRel.executivo.valorTotalDivergenciasAbs, 60);
    assert.equal(dadosRel.executivo.acuracidadeFinanceiraPct, 97);
    assert.ok(dadosRel.identificacao.operadoresAtuantes.some(op => op.includes('OP01')));
    assert.ok(dadosRel.identificacao.operadoresAtuantes.some(op => op.includes('OP02')));

    const htmlA4 = Relatorios.gerarHtmlRelatorioImpressao(dadosRel, { modo: 'executivo' });
    assert.ok(htmlA4.includes('97,0%') || htmlA4.includes('97%'));

    const XLSX = require('../lib/xlsx.full.min.js');
    const wb = Relatorios.construirWorkbookGerencial(dadosRel, 'analitico', XLSX);
    assert.ok(wb && Array.isArray(wb.SheetNames) && wb.SheetNames.length >= 2);
    const abaItens = wb.Sheets['Base Analítica'] || wb.Sheets[wb.SheetNames[wb.SheetNames.length - 1]];
    const linhasAba = XLSX.utils.sheet_to_json(abaItens, { header: 1 });
    assert.ok(linhasAba.some(row => row.includes(194)), 'Esperado 194 unidades efetivas na planilha Excel exportada');

    // --- MÓDULO 9: Gestão de Operadores ---
    const rastr = await Operadores.consultarRastreabilidadeProduto(invId, '0789000000194', db);
    assert.equal(rastr.qtdBipadaBruta, 200);
    assert.equal(rastr.qtdEfetiva, 194);
    assert.equal(rastr.qtdAlteracoes, 1);
    assert.equal(rastr.qtdEstornos, 1);

    const gerOp = Operadores.calcularAnaliseGerencialOperadores({
      produtos, bipagens, ajustes, operadores, logs
    });
    const mOp1 = gerOp.find(m => m.codigo === 'OP01');
    const mOp2 = gerOp.find(m => m.codigo === 'OP02');
    assert.ok(mOp1 && mOp2);
    assert.equal(mOp1.unidadesContadas, 199); // 120 + 79 (bipagem estornada excluída)
    assert.equal(mOp2.qtdAlteracoes, 1);
    assert.equal(mOp2.qtdEstornos, 1);

    // --- MÓDULO 10: Gestão de Endereços (sem perder rastreabilidade por posição) ---
    const analiseEnd = Enderecos.analisarInventarioPorEndereco({
      produtos, bipagens, ajustes, enderecos, vinculos
    });
    const endARes = analiseEnd.analiseEnderecos.find(e => e.enderecoId === endAId);
    const endBRes = analiseEnd.analiseEnderecos.find(e => e.enderecoId === endBId);
    assert.equal(endARes.unidadesContadas, 115); // 120 - 5
    assert.equal(endBRes.unidadesContadas, 79);  // 79 + 1 - 1
    assert.equal(endARes.unidadesContadas + endBRes.unidadesContadas, 194);

    // --- MÓDULO 11: Histórico Comparativo (inclusive com inventário legado v1) ---
    const snapAtual = Comparativo.prepararSnapshotInventario(
      { ...inv, status: 'encerrado', encerradoEm: '2026-06-15T18:00:00.000Z' },
      produtos,
      bipagens,
      { ajustes }
    );
    assert.equal(snapAtual.resumo.totalUnidadesContadas, 194);
    assert.equal(snapAtual.resumo.valorTotalContado, 1940);
    assert.equal(snapAtual.resumo.totalDivergenciaAbsVal, 60);

    const snapLegado = Comparativo.prepararSnapshotInventario(
      { id: 99, nome: 'Inv Legado v1', data: '2026-05-01', status: 'encerrado', encerradoEm: '2026-05-01T18:00:00.000Z' },
      produtos.map(p => ({ ...p, inventarioId: 99 })),
      [{ id: 999, inventarioId: 99, ean: '0789000000194', quantidade: 200 }]
    );
    const comp = Comparativo.compararInventariosFinalizados([snapLegado, snapAtual]);
    assert.equal(comp.possuiDadosSuficientes, true);
    assert.equal(comp.evolucaoCiclos[1].totalDivergenciaAbsVal, 60);
    assert.equal(comp.evolucaoCiclos[1].acuraciaFinanceira, 97);

    // --- MÓDULO 12: Backup e Restauração (sem duplicar ajustes ou estornos) ---
    const AppVm = carregarAppEmVm();
    const backupValido = {
      versao: 1,
      versaoSchema: 4,
      inventarios: db.tabelas.inventarios,
      produtos: db.tabelas.produtos,
      bipagens: db.tabelas.bipagens,
      ajustesContagem: db.tabelas.ajustesContagem,
      configuracoes: [],
      operadores: db.tabelas.operadores,
      enderecos: db.tabelas.enderecos,
      vinculosEndereco: db.tabelas.vinculosEndereco,
      enderecosInventario: [],
      logs: db.tabelas.logs
    };
    assert.equal(AppVm.validarBackupJson(JSON.parse(JSON.stringify(backupValido))), true);

    // Rejeita ajuste com ID duplicado no backup
    const backupIdDup = JSON.parse(JSON.stringify(backupValido));
    backupIdDup.ajustesContagem.push({ ...backupValido.ajustesContagem[0] });
    assert.throws(() => AppVm.validarBackupJson(backupIdDup), /duplicado/i);

    // Rejeita estorno duplicado para a mesma bipagem no backup
    const backupEstDup = JSON.parse(JSON.stringify(backupValido));
    backupEstDup.ajustesContagem.push({ ...backupValido.ajustesContagem[1], id: 9999 });
    assert.throws(() => AppVm.validarBackupJson(backupEstDup), /Estorno duplicado/i);
  });
});
