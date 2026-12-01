const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const XLSX = require('../lib/xlsx.full.min.js');
const { normalizarEan, normalizarCodigo } = require('../js/ui.js');
const { parseQuantidade, parseCusto } = require('../js/importar.js');
const { cruzarProdutosContagens, calcularResumo } = require('../js/analise.js');

const DIR_DADOS = path.join(__dirname, '..', 'dados_teste');

function carregarEstoque500() {
  const buf = fs.readFileSync(path.join(DIR_DADOS, 'estoque_teste_500.xlsx'));
  const wb = XLSX.read(buf, { type: 'buffer', raw: false, cellText: true, codepage: 65001 });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const matriz = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });

  const produtos = [];
  for (let i = 1; i < matriz.length; i++) {
    const l = matriz[i];
    if (l.every(c => String(c ?? '').trim() === '')) continue;
    produtos.push({
      id: i,
      inventarioId: 1,
      codigo: normalizarCodigo(l[0]),
      ean: normalizarEan(l[1]),
      descricao: String(l[2] ?? '').trim(),
      categoria: String(l[3] ?? '').trim(),
      localizacao: String(l[4] ?? '').trim().toUpperCase(),
      qtdEstoque: parseQuantidade(l[5]).valor,
      custoUnitario: parseCusto(l[6]).valor
    });
  }
  return produtos;
}

function carregarBipagensTeste() {
  const conteudo = fs.readFileSync(path.join(DIR_DADOS, 'bipagens_teste.txt'), 'utf8');
  return conteudo
    .split(/\r?\n/)
    .map(l => normalizarEan(l))
    .filter(Boolean)
    .map((ean, idx) => ({
      id: idx + 1,
      inventarioId: 1,
      ean,
      quantidade: 1
    }));
}

function parseGabaritoTxt() {
  const linhas = fs.readFileSync(path.join(DIR_DADOS, 'gabarito.txt'), 'utf8').split(/\r?\n/);
  let secao = null;
  const esperado = {
    falta: [],
    sobra: [],
    nunca: [],
    inexistentes: []
  };

  for (const bruta of linhas) {
    const linha = bruta.trim();
    if (!linha) continue;
    if (linha.startsWith('=== FALTANDO UNIDADES')) { secao = 'falta'; continue; }
    if (linha.startsWith('=== SOBRANDO UNIDADES')) { secao = 'sobra'; continue; }
    if (linha.startsWith('=== NUNCA BIPADOS')) { secao = 'nunca'; continue; }
    if (linha.startsWith('=== EANs INEXISTENTES')) { secao = 'inexistentes'; continue; }
    if (linha.startsWith('GABARITO -') || linha.startsWith('Corretos:')) continue;

    if (secao === 'inexistentes') {
      const m = linha.match(/^EAN\s+(\S+)\s+\|\s+bipado\s+(\d+)x$/);
      assert.ok(m, `Linha inesperada em inexistentes: ${linha}`);
      esperado.inexistentes.push({ ean: m[1], contado: Number(m[2]) });
    } else if (secao) {
      const m = linha.match(/^(\S+)\s+\|\s+EAN\s+(\S+)\s+\|\s+(.+?)\s+\|\s+estoque\s+(\d+)\s+\|\s+bipado\s+(\d+)\s+\|\s+diferença\s+([+-]?\d+)$/);
      assert.ok(m, `Linha inesperada em ${secao}: ${linha}`);
      esperado[secao].push({
        codigo: m[1],
        ean: m[2],
        descricao: m[3],
        estoque: Number(m[4]),
        contado: Number(m[5]),
        difQtd: Number(m[6])
      });
    }
  }

  return esperado;
}

describe('Integração Oficial: estoque_teste_500.xlsx x bipagens_teste.txt vs gabarito.txt', () => {
  const produtos = carregarEstoque500();
  const bipagens = carregarBipagensTeste();
  const gabarito = parseGabaritoTxt();

  it('carrega exatamente 500 produtos (incluindo EANs com zero à esquerda) e 13.999 bipagens', () => {
    assert.equal(produtos.length, 500);
    assert.equal(bipagens.length, 13999);

    const comZeroEsquerda = produtos.filter(p => p.ean.startsWith('0'));
    assert.ok(comZeroEsquerda.length > 0, 'Deve conter EANs iniciados com zero preservados como string');
    assert.ok(produtos.every(p => typeof p.ean === 'string' && p.ean.length === 13));
  });

  it('bate 100% os totais executivos e acuracidade de 75,0% com o gabarito oficial', async () => {
    const resultado = await cruzarProdutosContagens(produtos, bipagens);
    const resumo = calcularResumo(resultado);

    assert.equal(resumo.totalCadastrados, 500);
    assert.equal(resumo.corretos, 375);
    assert.equal(resumo.acuraciaPct, '75.0');

    assert.equal(resumo.qtdFaltaParcial, 50);
    assert.equal(resumo.qtdNaoContado, 25);
    assert.equal(resumo.qtdFaltasTotal, 75);

    assert.equal(resumo.qtdSobraCadastro, 50);
    assert.equal(resumo.qtdNaoCadastrado, 25);
    assert.equal(resumo.qtdSobrasTotal, 75);

    assert.equal(resumo.totalDivergentes, 150);

    // Todos os 125 divergentes cadastrados possuem custo > 0 e entram em A/B/C; os 25 avulsos ficam com '-'
    assert.equal(resumo.qtdA + resumo.qtdB + resumo.qtdC, 125);
  });

  it('bate item por item todas as 150 divergências listadas em dados_teste/gabarito.txt', async () => {
    const resultado = await cruzarProdutosContagens(produtos, bipagens);
    const porEan = new Map(resultado.map(r => [r.ean, r]));

    assert.equal(gabarito.falta.length, 50);
    for (const esp of gabarito.falta) {
      const item = porEan.get(esp.ean);
      assert.ok(item, `EAN de falta não encontrado: ${esp.ean}`);
      assert.equal(item.codigo, esp.codigo);
      assert.equal(item.status, 'FALTA');
      assert.equal(item.qtdEstoque, esp.estoque);
      assert.equal(item.qtdContada, esp.contado);
      assert.equal(item.difQtd, esp.difQtd);
    }

    assert.equal(gabarito.sobra.length, 50);
    for (const esp of gabarito.sobra) {
      const item = porEan.get(esp.ean);
      assert.ok(item, `EAN de sobra não encontrado: ${esp.ean}`);
      assert.equal(item.codigo, esp.codigo);
      assert.equal(item.status, 'SOBRA');
      assert.equal(item.qtdEstoque, esp.estoque);
      assert.equal(item.qtdContada, esp.contado);
      assert.equal(item.difQtd, esp.difQtd);
    }

    assert.equal(gabarito.nunca.length, 25);
    for (const esp of gabarito.nunca) {
      const item = porEan.get(esp.ean);
      assert.ok(item, `EAN nunca bipado não encontrado: ${esp.ean}`);
      assert.equal(item.codigo, esp.codigo);
      assert.equal(item.status, 'NAO_CONTADO');
      assert.equal(item.qtdEstoque, esp.estoque);
      assert.equal(item.qtdContada, 0);
      assert.equal(item.difQtd, esp.difQtd);
    }

    assert.equal(gabarito.inexistentes.length, 25);
    for (const esp of gabarito.inexistentes) {
      const item = porEan.get(esp.ean);
      assert.ok(item, `EAN inexistente não encontrado no resultado: ${esp.ean}`);
      assert.equal(item.status, 'NAO_CADASTRADO');
      assert.equal(item.qtdEstoque, 0);
      assert.equal(item.qtdContada, esp.contado);
      assert.equal(item.difQtd, esp.contado);
      assert.equal(item.curvaAbc, '-');
    }
  });
});
