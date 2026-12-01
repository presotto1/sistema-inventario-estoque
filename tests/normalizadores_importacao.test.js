const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizarEan,
  normalizarCodigo,
  sanitizarCelulaExcel
} = require('../js/ui.js');

const {
  parseQuantidade,
  parseCusto,
  isNotacaoCientifica,
  detectarColunaExata,
  detectarColunaParcial,
  autoDetectarColuna
} = require('../js/importar.js');

describe('Normalizadores de EAN e Código Interno (js/ui.js)', () => {
  it('preserva zeros à esquerda sempre como string em EAN e Código', () => {
    assert.equal(normalizarEan('0789123456789'), '0789123456789');
    assert.equal(typeof normalizarEan('0789123456789'), 'string');
    assert.equal(normalizarEan('0000000000123'), '0000000000123');
    assert.equal(normalizarCodigo('00045'), '00045');
    assert.equal(typeof normalizarCodigo('00045'), 'string');
  });

  it('remove espaços, quebras de linha e caracteres de controle e converte para maiúsculas', () => {
    assert.equal(normalizarEan('  0789 1234\t56789\r\n '), '0789123456789');
    assert.equal(normalizarEan('ean-abc\u0007 01'), 'EAN-ABC01');
    assert.equal(normalizarCodigo('  p00 0018 \n'), 'P000018');
  });

  it('trata null, undefined e vazio como string vazia', () => {
    assert.equal(normalizarEan(null), '');
    assert.equal(normalizarEan(undefined), '');
    assert.equal(normalizarEan('   '), '');
    assert.equal(normalizarCodigo(null), '');
    assert.equal(normalizarCodigo(undefined), '');
  });
});

describe('Detecção de Notação Científica (isNotacaoCientifica)', () => {
  it('detecta EANs corrompidos em notação exponencial com ponto, vírgula e sinais', () => {
    assert.equal(isNotacaoCientifica('7.89E+12'), true);
    assert.equal(isNotacaoCientifica('7,89E+12'), true);
    assert.equal(isNotacaoCientifica('7.89491E+12'), true);
    assert.equal(isNotacaoCientifica('7.89e-5'), true);
    assert.equal(isNotacaoCientifica('1E12'), true);
  });

  it('não acusa falso positivo em EANs numéricos com zeros à esquerda ou códigos alfanuméricos comuns', () => {
    assert.equal(isNotacaoCientifica('0789123456789'), false);
    assert.equal(isNotacaoCientifica('7891000315507'), false);
    assert.equal(isNotacaoCientifica('P00001'), false);
    assert.equal(isNotacaoCientifica('EAN-123E+ABC'), false);
    assert.equal(isNotacaoCientifica('SETOR-E12'), false);
  });
});

describe('Validação de Quantidade (parseQuantidade)', () => {
  it('aceita inteiros >= 0 como string ou número', () => {
    assert.deepEqual(parseQuantidade('0'), { valido: true, valor: 0 });
    assert.deepEqual(parseQuantidade(0), { valido: true, valor: 0 });
    assert.deepEqual(parseQuantidade('45'), { valido: true, valor: 45 });
    assert.deepEqual(parseQuantidade('  120  '), { valido: true, valor: 120 });
  });

  it('rejeita quantidades fracionárias com vírgula ou ponto sem arredondar', () => {
    const rVirgula = parseQuantidade('5,5');
    assert.equal(rVirgula.valido, false);
    assert.equal(rVirgula.tipo, 'Quantidade Fracionária');

    const rPonto = parseQuantidade('5.5');
    assert.equal(rPonto.valido, false);
    assert.equal(rPonto.tipo, 'Quantidade Fracionária');

    const rNum = parseQuantidade(12.34);
    assert.equal(rNum.valido, false);
    assert.equal(rNum.tipo, 'Quantidade Fracionária');
  });

  it('rejeita quantidades vazias, negativas e textos não numéricos', () => {
    assert.equal(parseQuantidade('').valido, false);
    assert.equal(parseQuantidade('   ').valido, false);

    const rNeg = parseQuantidade('-5');
    assert.equal(rNeg.valido, false);
    assert.equal(rNeg.tipo, 'Quantidade Inválida');

    for (const invalido of ['dez', '12 un', 'N/D', '--', '5,5x', NaN, Infinity]) {
      const res = parseQuantidade(invalido);
      assert.equal(res.valido, false, `Deveria rejeitar: ${invalido}`);
      assert.equal(res.tipo, 'Quantidade Inválida');
    }
  });
});

describe('Validação de Custo Unitário (parseCusto)', () => {
  it('interpreta formato brasileiro com milhar, vírgula e símbolo R$', () => {
    assert.deepEqual(parseCusto('1.234,56'), { valido: true, valor: 1234.56 });
    assert.deepEqual(parseCusto('R$ 1.234,56'), { valido: true, valor: 1234.56 });
    assert.deepEqual(parseCusto('r$ 12.345.678,90'), { valido: true, valor: 12345678.9 });
    assert.deepEqual(parseCusto('8,90'), { valido: true, valor: 8.9 });
    assert.deepEqual(parseCusto('0,05'), { valido: true, valor: 0.05 });
  });

  it('interpreta formato numérico com ponto decimal e campo vazio como zero', () => {
    assert.deepEqual(parseCusto('1234.56'), { valido: true, valor: 1234.56 });
    assert.deepEqual(parseCusto(23.5), { valido: true, valor: 23.5 });
    assert.deepEqual(parseCusto(''), { valido: true, valor: 0 });
    assert.deepEqual(parseCusto(null), { valido: true, valor: 0 });
  });

  it('rejeita custos negativos e valores não numéricos', () => {
    const rNegPonto = parseCusto('-9.01');
    assert.equal(rNegPonto.valido, false);
    assert.equal(rNegPonto.tipo, 'Custo Negativo');

    const rNegBr = parseCusto('R$ -1.234,56');
    assert.equal(rNegBr.valido, false);
    assert.equal(rNegBr.tipo, 'Custo Negativo');

    const rTxt = parseCusto('sem custo');
    assert.equal(rTxt.valido, false);
    assert.equal(rTxt.tipo, 'Custo Inválido');
  });
});

describe('Auto-detecção de Colunas e Sanitização Excel', () => {
  it('prioriza match exato sobre parcial e não reutiliza coluna já usada', () => {
    const campoEan = { id: 'ean', aliases: ['ean', 'codigo de barras'] };
    const cabecalhos = ['Código EAN Interno', 'EAN'];
    assert.equal(detectarColunaExata(campoEan, cabecalhos), 'EAN');
    assert.equal(autoDetectarColuna(campoEan, cabecalhos), 'EAN');

    const usadas = new Set(['EAN']);
    assert.equal(detectarColunaExata(campoEan, cabecalhos, usadas), '');
    assert.equal(detectarColunaParcial(campoEan, ['Coluna Código de Barras Principal'], usadas), 'Coluna Código de Barras Principal');
  });

  it('sanitiza Formula Injection preservando EANs com zero à esquerda e placeholder "-"', () => {
    assert.equal(sanitizarCelulaExcel('0789123456789'), '0789123456789');
    assert.equal(sanitizarCelulaExcel('-'), '-');
    assert.equal(sanitizarCelulaExcel(''), '');
    assert.equal(sanitizarCelulaExcel('=CMD|\' /C calc\'!A0'), '\'=CMD|\' /C calc\'!A0');
    assert.equal(sanitizarCelulaExcel('+SUM(A1:A2)'), '\'+SUM(A1:A2)');
    assert.equal(sanitizarCelulaExcel('-10+5'), '\'-10+5');
    assert.equal(sanitizarCelulaExcel('@SUM(1,2)'), '\'@SUM(1,2)');
  });
});
