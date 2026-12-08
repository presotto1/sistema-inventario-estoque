/* Módulo de Endereçamento Físico de Estoque (WMS / CD / Almoxarifado). Expõe o objeto global Enderecos. */
const Enderecos = (() => {
  const _UI = typeof UI !== 'undefined' ? UI : require('./ui.js');
  const _Analise = () => (typeof Analise !== 'undefined' ? Analise : require('./analise.js'));
  const _DB = (dbRef) => dbRef || (typeof DB !== 'undefined' ? DB : null);

  const { $, $$, esc, toast, fmtNum, fmtMoeda, debounce, normalizarEan, normalizarCodigo, sanitizarCelulaExcel } = _UI;

  const CHAVE_CFG_ESTRUTURA = 'cfg_estrutura_enderecos';

  const NIVEIS_HIERARQUIA = [
    { id: 'deposito', label: 'Depósito', curto: 'Dep.', placeholder: 'Ex.: CD01', aliases: ['deposito', 'depósito', 'cd', 'armazem', 'armazém', 'filial', 'galpao', 'galpão'] },
    { id: 'setor', label: 'Setor', curto: 'Setor', placeholder: 'Ex.: MER', aliases: ['setor', 'zona', 'area', 'área', 'secao_end'] },
    { id: 'rua', label: 'Rua', curto: 'Rua', placeholder: 'Ex.: 01', aliases: ['rua', 'alameda', 'via'] },
    { id: 'corredor', label: 'Corredor', curto: 'Corr.', placeholder: 'Ex.: A', aliases: ['corredor', 'corr', 'aisle'] },
    { id: 'modulo', label: 'Módulo', curto: 'Mód.', placeholder: 'Ex.: 02', aliases: ['modulo', 'módulo', 'bloco', 'coluna', 'estante'] },
    { id: 'prateleira', label: 'Prateleira', curto: 'Prat.', placeholder: 'Ex.: P1', aliases: ['prateleira', 'gondola', 'gôndola', 'bandeja'] },
    { id: 'nivel', label: 'Nível', curto: 'Nível', placeholder: 'Ex.: 01', aliases: ['nivel', 'nível', 'andar', 'altura'] },
    { id: 'posicao', label: 'Posição', curto: 'Pos.', placeholder: 'Ex.: 01', aliases: ['posicao', 'posição', 'apto', 'apartamento', 'box', ' nicho', 'nicho'] }
  ];

  const ESTRUTURA_PADRAO = {
    niveisAtivos: ['deposito', 'setor', 'rua', 'corredor', 'modulo', 'prateleira', 'nivel', 'posicao'],
    separador: '-'
  };

  const estadoUI = {
    abaAtual: 'estrutura',
    idEnderecoEditando: null,
    buscaEnderecos: '',
    filtroDep: 'TODOS',
    filtroSetor: 'TODOS',
    filtroRua: 'TODOS',
    filtroCorredor: 'TODOS',
    filtroStatusEnd: 'TODOS',
    modoListaVinculos: 'TODOS', // TODOS | MULTIPLOS | SEM_LOCALIZACAO
    buscaVinculos: '',
    filtroAuditoria: 'DIVERGENTES', // DIVERGENTES | INCORRETOS | NAO_PREVISTOS | SEM_LOCALIZACAO | TODOS
    escopoModoForm: 'completo', // completo | parcial
    eventosLigados: false
  };

  let cacheAnaliseAtual = null;

  /* ------------------------------------------------------------------
     1. Normalizadores e Regras Puras da Estrutura Configurável
     ------------------------------------------------------------------ */

  /* Normaliza cada nível ou código de endereço preservando zeros à esquerda sempre como string */
  function normalizarParteEndereco(valor) {
    return String(valor ?? '')
      .replace(/[\u0000-\u001F\u007F-\u009F]+/g, '')
      .trim()
      .replace(/\s+/g, '')
      .toUpperCase();
  }

  function normalizarCodigoEndereco(valor) {
    return String(valor ?? '')
      .replace(/[\u0000-\u001F\u007F-\u009F]+/g, '')
      .trim()
      .replace(/^(END:|LOC:)/i, '')
      .trim()
      .replace(/\s+/g, '-')
      .toUpperCase();
  }

  function sanitizarSeparador(sep) {
    const s = String(sep ?? '-').trim();
    return ['-', '.', '/', '_'].includes(s) ? s : '-';
  }

  function normalizarConfigEstrutura(cfg = {}) {
    const idsValidos = new Set(NIVEIS_HIERARQUIA.map(n => n.id));
    const ativos = Array.isArray(cfg.niveisAtivos)
      ? cfg.niveisAtivos.filter(id => idsValidos.has(id))
      : [...ESTRUTURA_PADRAO.niveisAtivos];
    return {
      niveisAtivos: ativos.length > 0 ? ativos : [...ESTRUTURA_PADRAO.niveisAtivos],
      separador: sanitizarSeparador(cfg.separador)
    };
  }

  /* Extrai e normaliza os 8 níveis de um objeto de entrada */
  function extrairCamposHierarquia(entrada = {}) {
    const campos = {};
    for (let i = 0; i < NIVEIS_HIERARQUIA.length; i++) {
      const id = NIVEIS_HIERARQUIA[i].id;
      campos[id] = normalizarParteEndereco(entrada[id]);
    }
    return campos;
  }

  /* Verifica se ao menos um dos 8 níveis foi preenchido */
  function possuiAlgumNivelPreenchido(campos) {
    for (let i = 0; i < NIVEIS_HIERARQUIA.length; i++) {
      if (campos[NIVEIS_HIERARQUIA[i].id]) return true;
    }
    return false;
  }

  /* Gera código legível unindo apenas os níveis preenchidos na ordem hierárquica */
  function gerarCodigoEndereco(entrada = {}, separador = '-') {
    const sep = sanitizarSeparador(separador);
    const campos = extrairCamposHierarquia(entrada);
    const partes = [];
    for (let i = 0; i < NIVEIS_HIERARQUIA.length; i++) {
      const val = campos[NIVEIS_HIERARQUIA[i].id];
      if (val) partes.push(val);
    }
    if (partes.length > 0) {
      return partes.join(sep);
    }
    return normalizarCodigoEndereco(entrada.codigo);
  }

  /* Chave canônica única dos 8 níveis para impedir duplicidade estrutural */
  function montarChaveEstrutura(entrada = {}, codigoFinal = '') {
    const campos = extrairCamposHierarquia(entrada);
    if (possuiAlgumNivelPreenchido(campos)) {
      return NIVEIS_HIERARQUIA.map(n => campos[n.id] || '~').join('|');
    }
    return 'COD|' + normalizarCodigoEndereco(codigoFinal || entrada.codigo);
  }

  /* Formata descrição legível dos níveis preenchidos de um endereço */
  function formatarResumoNiveis(end = {}) {
    const partes = [];
    for (let i = 0; i < NIVEIS_HIERARQUIA.length; i++) {
      const n = NIVEIS_HIERARQUIA[i];
      const val = String(end[n.id] ?? '').trim();
      if (val) partes.push(`${n.curto}: ${val}`);
    }
    return partes.length > 0 ? partes.join(' · ') : 'Código direto';
  }

  /* Ordenação natural em rota lógica de coleta/contagem (Depósito -> Setor -> Rua -> Corredor -> ...) */
  function compararEnderecosSequencial(a, b) {
    const opcoes = { numeric: true, sensitivity: 'base' };
    for (let i = 0; i < NIVEIS_HIERARQUIA.length; i++) {
      const k = NIVEIS_HIERARQUIA[i].id;
      const va = String(a[k] ?? '');
      const vb = String(b[k] ?? '');
      if (va !== vb) {
        if (!va) return 1;
        if (!vb) return -1;
        const cmp = va.localeCompare(vb, 'pt-BR', opcoes);
        if (cmp !== 0) return cmp;
      }
    }
    return String(a.codigo ?? '').localeCompare(String(b.codigo ?? ''), 'pt-BR', opcoes);
  }

  /* Filtra endereços por critérios hierárquicos (Depósito, Setor, Rua, Corredor, Status, Busca) */
  function filtrarEnderecosPorCriterio(enderecos = [], filtros = {}) {
    const dep = normalizarParteEndereco(filtros.deposito);
    const set = normalizarParteEndereco(filtros.setor);
    const rua = normalizarParteEndereco(filtros.rua);
    const cor = normalizarParteEndereco(filtros.corredor);
    const status = filtros.status && filtros.status !== 'TODOS' ? filtros.status : '';
    const apenasAtivos = Boolean(filtros.apenasAtivos);
    const idsSet = Array.isArray(filtros.enderecoIds) && filtros.enderecoIds.length > 0
      ? new Set(filtros.enderecoIds.map(Number))
      : null;
    const busca = String(filtros.busca ?? '').trim().toLowerCase();

    return enderecos
      .filter(e => {
        if (apenasAtivos && e.status === 'inativo') return false;
        if (status && e.status !== status) return false;
        if (dep && dep !== 'TODOS' && normalizarParteEndereco(e.deposito) !== dep) return false;
        if (set && set !== 'TODOS' && normalizarParteEndereco(e.setor) !== set) return false;
        if (rua && rua !== 'TODOS' && normalizarParteEndereco(e.rua) !== rua) return false;
        if (cor && cor !== 'TODOS' && normalizarParteEndereco(e.corredor) !== cor) return false;
        if (idsSet && !idsSet.has(Number(e.id))) return false;
        if (busca) {
          const txt = `${e.codigo} ${e.deposito} ${e.setor} ${e.rua} ${e.corredor} ${e.modulo} ${e.prateleira} ${e.nivel} ${e.posicao} ${e.descricao || ''}`.toLowerCase();
          if (!txt.includes(busca)) return false;
        }
        return true;
      })
      .sort(compararEnderecosSequencial);
  }

  /* ------------------------------------------------------------------
     2. Persistência de Estrutura, Endereços e Vínculos de Produtos
     ------------------------------------------------------------------ */

  async function obterConfigEstrutura(dbRef) {
    const db = _DB(dbRef);
    if (!db) return normalizarConfigEstrutura(ESTRUTURA_PADRAO);
    const reg = await db.get('configuracoes', CHAVE_CFG_ESTRUTURA);
    return normalizarConfigEstrutura(reg ? reg.valor : ESTRUTURA_PADRAO);
  }

  async function salvarConfigEstrutura(novaCfg, dbRef) {
    const db = _DB(dbRef);
    const normalizada = normalizarConfigEstrutura(novaCfg);
    await db.put('configuracoes', { chave: CHAVE_CFG_ESTRUTURA, valor: normalizada });
    return normalizada;
  }

  async function listarEnderecos(filtros = {}, dbRef) {
    const db = _DB(dbRef);
    const todos = await db.getAll('enderecos');
    return filtrarEnderecosPorCriterio(todos, filtros);
  }

  async function salvarEndereco(dados = {}, dbRef) {
    const db = _DB(dbRef);
    const cfg = await obterConfigEstrutura(db);
    const campos = extrairCamposHierarquia(dados);
    const codigoManual = normalizarCodigoEndereco(dados.codigo);
    const codigoGerado = gerarCodigoEndereco(campos, cfg.separador);
    const codigoFinal = codigoManual || codigoGerado;

    if (!codigoFinal) {
      throw new Error('Preencha ao menos um nível de localização (ex.: Rua, Corredor ou Posição) ou informe o código do endereço.');
    }
    if (codigoFinal.length > 64) {
      throw new Error('O código do endereço não pode exceder 64 caracteres.');
    }

    const chaveEstrutura = montarChaveEstrutura(campos, codigoFinal);
    const statusNorm = dados.status === 'inativo' ? 'inativo' : 'ativo';
    const descricaoNorm = String(dados.descricao ?? '').trim().slice(0, 100);
    const idEdicao = dados.id ? Number(dados.id) : null;

    // Anti-duplicidade estrita: código único E combinação única dos 8 níveis
    const existentes = await db.getAll('enderecos');
    for (let i = 0; i < existentes.length; i++) {
      const ex = existentes[i];
      if (idEdicao && ex.id === idEdicao) continue;
      if (normalizarCodigoEndereco(ex.codigo) === codigoFinal) {
        throw new Error(`Já existe um endereço cadastrado com o código "${codigoFinal}".`);
      }
      if (ex.chaveEstrutura && ex.chaveEstrutura === chaveEstrutura) {
        throw new Error(`Esta combinação física de níveis já está cadastrada no endereço "${ex.codigo}".`);
      }
    }

    const agoraIso = new Date().toISOString();

    if (idEdicao) {
      const atual = await db.get('enderecos', idEdicao);
      if (!atual) throw new Error('Endereço não encontrado para edição.');

      const atualizado = {
        ...atual,
        ...campos,
        codigo: codigoFinal,
        chaveEstrutura,
        descricao: descricaoNorm,
        status: statusNorm,
        atualizadoEm: agoraIso
      };
      await db.put('enderecos', atualizado);

      // Mantém código exibido sincronizado nos vínculos e escopos caso o código tenha mudado (sem alterar produtos!)
      if (atual.codigo !== codigoFinal) {
        const vincs = await db.getAll('vinculosEndereco', 'enderecoId', idEdicao);
        for (let i = 0; i < vincs.length; i++) {
          await db.put('vinculosEndereco', { ...vincs[i], enderecoCodigo: codigoFinal });
        }
        const escs = await db.getAll('enderecosInventario', 'enderecoId', idEdicao);
        for (let i = 0; i < escs.length; i++) {
          await db.put('enderecosInventario', { ...escs[i], enderecoCodigo: codigoFinal });
        }
      }
      return atualizado;
    }

    const novo = {
      ...campos,
      codigo: codigoFinal,
      chaveEstrutura,
      descricao: descricaoNorm,
      status: statusNorm,
      criadoEm: agoraIso,
      atualizadoEm: agoraIso
    };
    const novoId = await db.add('enderecos', novo);
    return { ...novo, id: novoId };
  }

  /* Associa um produto (EAN/SKU) a um endereço físico em determinado inventário SEM alterar a tabela produtos */
  async function vincularProdutoEndereco({
    inventarioId,
    ean,
    enderecoId,
    qtdEsperada = null,
    atualizarSeExistir = false
  }, dbRef) {
    const db = _DB(dbRef);
    const invId = Number(inventarioId);
    const endId = Number(enderecoId);
    const eanNorm = normalizarEan(ean);

    if (!invId || !endId || !eanNorm) {
      throw new Error('Selecione o inventário, o produto (EAN) e o endereço físico para vincular.');
    }

    const endereco = await db.get('enderecos', endId);
    if (!endereco) {
      throw new Error('Endereço físico selecionado não existe.');
    }

    const produto = await db.getOne('produtos', 'inv_ean', [invId, eanNorm]);
    if (!produto) {
      throw new Error(`Produto com EAN "${eanNorm}" não pertence ao cadastro deste inventário.`);
    }

    let qtdEspNorm = null;
    if (qtdEsperada !== null && qtdEsperada !== undefined && String(qtdEsperada).trim() !== '') {
      const n = Number(String(qtdEsperada).trim().replace(',', '.'));
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
        throw new Error('A quantidade esperada no endereço deve ser um número inteiro maior ou igual a zero (ou ficar em branco).');
      }
      qtdEspNorm = n;
    }

    // Verifica vínculo existente para evitar duplicidade (mesmo SKU + mesmo Endereço no mesmo inventário)
    const vincsProd = await db.getAll('vinculosEndereco', 'inv_ean', [invId, eanNorm]);
    const duplicado = vincsProd.find(v => Number(v.enderecoId) === endId);

    const agoraIso = new Date().toISOString();
    if (duplicado) {
      if (!atualizarSeExistir) {
        throw new Error(`O produto "${produto.codigo}" já está vinculado ao endereço "${endereco.codigo}".`);
      }
      const atualizado = {
        ...duplicado,
        enderecoCodigo: endereco.codigo,
        qtdEsperada: qtdEspNorm,
        atualizadoEm: agoraIso
      };
      await db.put('vinculosEndereco', atualizado);
      return atualizado;
    }

    const registro = {
      inventarioId: invId,
      ean: produto.ean,
      codigoProduto: String(produto.codigo || ''),
      enderecoId: endId,
      enderecoCodigo: endereco.codigo,
      qtdEsperada: qtdEspNorm,
      criadoEm: agoraIso,
      atualizadoEm: agoraIso
    };
    const id = await db.add('vinculosEndereco', registro);
    return { ...registro, id };
  }

  async function atualizarVinculoProduto(vinculoId, novaQtdEsperada, dbRef) {
    const db = _DB(dbRef);
    const atual = await db.get('vinculosEndereco', Number(vinculoId));
    if (!atual) throw new Error('Vínculo de endereço não encontrado.');

    let qtdEspNorm = null;
    if (novaQtdEsperada !== null && novaQtdEsperada !== undefined && String(novaQtdEsperada).trim() !== '') {
      const n = Number(String(novaQtdEsperada).trim().replace(',', '.'));
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
        throw new Error('Informe uma quantidade inteira >= 0 ou deixe vazio.');
      }
      qtdEspNorm = n;
    }

    const atualizado = {
      ...atual,
      qtdEsperada: qtdEspNorm,
      atualizadoEm: new Date().toISOString()
    };
    await db.put('vinculosEndereco', atualizado);
    return atualizado;
  }

  async function removerVinculoProduto(vinculoId, dbRef) {
    const db = _DB(dbRef);
    await db.delete('vinculosEndereco', Number(vinculoId));
  }

  /* Identifica produtos do cadastro original sem nenhuma localização vinculada */
  function identificarProdutosSemLocalizacao(produtos = [], vinculos = []) {
    const eansComEndereco = new Set();
    for (let i = 0; i < vinculos.length; i++) {
      eansComEndereco.add(String(vinculos[i].ean ?? ''));
    }
    return produtos.filter(p => !p.cadastradoNaContagem && !eansComEndereco.has(String(p.ean ?? '')));
  }

  /* ------------------------------------------------------------------
     3. Importação de Endereços e Vínculos via Excel / CSV (Zero mutação em produtos)
     ------------------------------------------------------------------ */

  function normalizarCabecalhoImport(str) {
    return String(str ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
  }

  /* Analisa matriz de linhas de planilha (cabeçalho na linha 0) e extrai endereços e vínculos */
  function parseMatrizPlanilhaEnderecos(matriz = [], separador = '-') {
    if (!Array.isArray(matriz) || matriz.length < 2) {
      throw new Error('A planilha de endereços está vazia ou sem linhas de dados.');
    }

    const cabecalhos = matriz[0].map(c => normalizarCabecalhoImport(c));
    const acharIdx = (aliases) => {
      const normAliases = aliases.map(normalizarCabecalhoImport);
      for (let i = 0; i < cabecalhos.length; i++) {
        if (cabecalhos[i] && normAliases.includes(cabecalhos[i])) return i;
      }
      return -1;
    };

    const idxNiveis = {};
    NIVEIS_HIERARQUIA.forEach(n => {
      idxNiveis[n.id] = acharIdx([n.id, n.label, ...n.aliases]);
    });

    const idxCodEnd = acharIdx(['codigoendereco', 'endereco', 'codendereco', 'localizacao', 'local', 'codigolocalizacao']);
    const idxDescEnd = acharIdx(['descricaoendereco', 'obs', 'observacao', 'tipoendereco']);
    const idxEan = acharIdx(['ean', 'gtin', 'codigodebarras', 'codigobarras', 'codbarras', 'barcode']);
    const idxSku = acharIdx(['codigoproduto', 'sku', 'codigo', 'codigointerno', 'codinterno', 'codproduto']);
    const idxQtdEsp = acharIdx(['qtdesperada', 'quantidadeesperada', 'saldoendereco', 'qtdendereco', 'quantidade', 'qtd']);

    const temAlgumaColunaEndereco = idxCodEnd !== -1 || Object.values(idxNiveis).some(idx => idx !== -1);
    if (!temAlgumaColunaEndereco) {
      throw new Error('Nenhuma coluna de endereço reconhecida. Inclua colunas como Depósito, Setor, Rua, Corredor, Módulo, Prateleira, Nível, Posição ou Código Endereço.');
    }

    const registros = [];
    const erros = [];

    for (let r = 1; r < matriz.length; r++) {
      const linha = matriz[r];
      if (!Array.isArray(linha) || linha.every(c => String(c ?? '').trim() === '')) continue;

      const campos = {};
      NIVEIS_HIERARQUIA.forEach(n => {
        const col = idxNiveis[n.id];
        campos[n.id] = col !== -1 ? normalizarParteEndereco(linha[col]) : '';
      });

      const codigoExplicito = idxCodEnd !== -1 ? normalizarCodigoEndereco(linha[idxCodEnd]) : '';
      const codigoFinal = codigoExplicito || gerarCodigoEndereco(campos, separador);

      if (!codigoFinal) {
        erros.push({ linha: r + 1, motivo: 'Endereço sem níveis preenchidos nem código.' });
        continue;
      }

      const rawEan = idxEan !== -1 ? normalizarEan(linha[idxEan]) : '';
      const rawSku = idxSku !== -1 ? normalizarCodigo(linha[idxSku]) : '';
      const rawQtd = idxQtdEsp !== -1 ? String(linha[idxQtdEsp] ?? '').trim() : '';

      let qtdEsperada = null;
      if (rawQtd !== '') {
        const n = Number(rawQtd.replace(',', '.'));
        if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
          erros.push({ linha: r + 1, motivo: `Quantidade esperada inválida ("${rawQtd}") para o endereço "${codigoFinal}".` });
          continue;
        }
        qtdEsperada = n;
      }

      registros.push({
        linhaExcel: r + 1,
        campos,
        codigo: codigoFinal,
        chaveEstrutura: montarChaveEstrutura(campos, codigoFinal),
        descricao: idxDescEnd !== -1 ? String(linha[idxDescEnd] ?? '').trim().slice(0, 100) : '',
        ean: rawEan,
        codigoProduto: rawSku,
        qtdEsperada
      });
    }

    return { registros, erros };
  }

  /* Grava os endereços e vínculos importados evitando duplicidades e preservando os produtos originais */
  async function importarRegistrosEnderecos({ registros = [], inventarioId = null }, dbRef) {
    const db = _DB(dbRef);
    const existentes = await db.getAll('enderecos');
    const porCodigo = new Map();
    const porEstrutura = new Map();

    for (let i = 0; i < existentes.length; i++) {
      const e = existentes[i];
      porCodigo.set(normalizarCodigoEndereco(e.codigo), e);
      if (e.chaveEstrutura) porEstrutura.set(e.chaveEstrutura, e);
    }

    let prodsPorEan = new Map();
    let prodsPorSku = new Map();
    let vinculosAtuaisKey = new Set();

    if (inventarioId) {
      const prods = await db.getAll('produtos', 'inventarioId', Number(inventarioId));
      for (let i = 0; i < prods.length; i++) {
        prodsPorEan.set(String(prods[i].ean), prods[i]);
        prodsPorSku.set(normalizarCodigo(prods[i].codigo), prods[i]);
      }
      const vincs = await db.getAll('vinculosEndereco', 'inventarioId', Number(inventarioId));
      for (let i = 0; i < vincs.length; i++) {
        vinculosAtuaisKey.add(`${vincs[i].ean}|${vincs[i].enderecoId}`);
      }
    }

    let enderecosCriados = 0;
    let enderecosReaproveitados = 0;
    let vinculosCriados = 0;
    let vinculosAtualizados = 0;
    const avisos = [];

    for (let i = 0; i < registros.length; i++) {
      const reg = registros[i];
      let endObj = porCodigo.get(reg.codigo) || porEstrutura.get(reg.chaveEstrutura);

      if (!endObj) {
        endObj = await salvarEndereco({
          ...reg.campos,
          codigo: reg.codigo,
          descricao: reg.descricao,
          status: 'ativo'
        }, db);
        porCodigo.set(normalizarCodigoEndereco(endObj.codigo), endObj);
        porEstrutura.set(endObj.chaveEstrutura, endObj);
        enderecosCriados++;
      } else {
        enderecosReaproveitados++;
      }

      if (inventarioId && (reg.ean || reg.codigoProduto)) {
        const prod = (reg.ean && prodsPorEan.get(reg.ean)) ||
          (reg.codigoProduto && prodsPorSku.get(reg.codigoProduto)) ||
          null;

        if (!prod) {
          avisos.push(`Linha ${reg.linhaExcel}: Produto "${reg.ean || reg.codigoProduto}" não encontrado no inventário ativo (endereço "${endObj.codigo}" foi mantido).`);
          continue;
        }

        const chaveVinc = `${prod.ean}|${endObj.id}`;
        const jaTinha = vinculosAtuaisKey.has(chaveVinc);
        await vincularProdutoEndereco({
          inventarioId: Number(inventarioId),
          ean: prod.ean,
          enderecoId: endObj.id,
          qtdEsperada: reg.qtdEsperada,
          atualizarSeExistir: true
        }, db);

        if (jaTinha) {
          vinculosAtualizados++;
        } else {
          vinculosAtuaisKey.add(chaveVinc);
          vinculosCriados++;
        }
      }
    }

    return {
      enderecosCriados,
      enderecosReaproveitados,
      vinculosCriados,
      vinculosAtualizados,
      avisos
    };
  }

  /* ------------------------------------------------------------------
     4. Inventário por Endereço (Completo / Parcial, Navegação e Conclusão)
     ------------------------------------------------------------------ */

  async function definirEscopoInventarioPorEndereco(inventarioId, { modo = 'completo', filtros = {} } = {}, dbRef) {
    const db = _DB(dbRef);
    const invId = Number(inventarioId);
    const inv = await db.get('inventarios', invId);
    if (!inv) throw new Error('Inventário não encontrado.');
    if (inv.status !== 'aberto') {
      throw new Error('Não é possível alterar o escopo de endereços de um inventário encerrado.');
    }

    const todosAtivos = await listarEnderecos({ apenasAtivos: true }, db);
    const selecionados = modo === 'parcial'
      ? filtrarEnderecosPorCriterio(todosAtivos, { ...filtros, apenasAtivos: true })
      : todosAtivos;

    if (selecionados.length === 0) {
      throw new Error('Nenhum endereço ativo encontrado para os filtros selecionados.');
    }

    // Preserva status de conclusão dos endereços já trabalhados neste inventário
    const atuais = await db.getAll('enderecosInventario', 'inventarioId', invId);
    const mapaAtuais = new Map(atuais.map(a => [Number(a.enderecoId), a]));

    await db.deleteWhere('enderecosInventario', 'inventarioId', invId);

    const novosEscopos = selecionados.map((end, idx) => {
      const anterior = mapaAtuais.get(Number(end.id));
      return {
        inventarioId: invId,
        enderecoId: end.id,
        enderecoCodigo: end.codigo,
        ordem: idx + 1,
        statusContagem: anterior ? anterior.statusContagem : 'pendente',
        concluidoEm: anterior ? anterior.concluidoEm : null,
        concluidoPor: anterior ? anterior.concluidoPor : null
      };
    });

    await db.addMany('enderecosInventario', novosEscopos);

    inv.escopoEndereco = {
      modo: modo === 'parcial' ? 'parcial' : 'completo',
      filtros: {
        deposito: normalizarParteEndereco(filtros.deposito),
        setor: normalizarParteEndereco(filtros.setor),
        rua: normalizarParteEndereco(filtros.rua),
        corredor: normalizarParteEndereco(filtros.corredor),
        qtdEnderecos: selecionados.length
      }
    };
    await db.put('inventarios', inv);

    return { inventario: inv, enderecosEscopo: novosEscopos };
  }

  /* Cria um novo inventário (completo ou parcial por endereço) clonando opcionalmente catálogo e vínculos sem alterar originais */
  async function criarInventarioPorEndereco({
    nome,
    data,
    modo = 'completo',
    filtros = {},
    inventarioBaseId = null
  }, dbRef) {
    const db = _DB(dbRef);
    const nomeTrim = String(nome ?? '').trim();
    if (!nomeTrim || !data) {
      throw new Error('Informe o nome e a data para criar o inventário por endereço.');
    }

    const todosAtivos = await listarEnderecos({ apenasAtivos: true }, db);
    const selecionados = modo === 'parcial'
      ? filtrarEnderecosPorCriterio(todosAtivos, { ...filtros, apenasAtivos: true })
      : todosAtivos;

    if (selecionados.length === 0) {
      throw new Error('Nenhum endereço ativo corresponde ao recorte selecionado (Depósito, Setor, Rua ou Corredor).');
    }

    const escopoEndereco = {
      modo: modo === 'parcial' ? 'parcial' : 'completo',
      filtros: {
        deposito: normalizarParteEndereco(filtros.deposito),
        setor: normalizarParteEndereco(filtros.setor),
        rua: normalizarParteEndereco(filtros.rua),
        corredor: normalizarParteEndereco(filtros.corredor),
        qtdEnderecos: selecionados.length
      }
    };

    const invId = await db.add('inventarios', {
      nome: nomeTrim,
      data,
      status: 'aberto',
      escopoEndereco,
      criadoEm: new Date().toISOString(),
      encerradoEm: null
    });
    await db.put('configuracoes', { chave: 'inventarioAtivo', valor: invId });

    // Clona catálogo original e vínculos de endereço do inventário base (sem tocar nos dados originais!)
    if (inventarioBaseId) {
      const prodsBase = await db.getAll('produtos', 'inventarioId', Number(inventarioBaseId));
      const prodsCopia = prodsBase
        .filter(p => !p.cadastradoNaContagem)
        .map(p => ({
          inventarioId: invId,
          codigo: p.codigo,
          ean: p.ean,
          descricao: p.descricao,
          categoria: p.categoria,
          localizacao: p.localizacao,
          qtdEstoque: p.qtdEstoque,
          custoUnitario: p.custoUnitario
        }));
      if (prodsCopia.length > 0) {
        await db.addMany('produtos', prodsCopia);
      }

      const vincsBase = await db.getAll('vinculosEndereco', 'inventarioId', Number(inventarioBaseId));
      const agoraIso = new Date().toISOString();
      const vincsCopia = vincsBase.map(v => ({
        inventarioId: invId,
        ean: v.ean,
        codigoProduto: v.codigoProduto,
        enderecoId: v.enderecoId,
        enderecoCodigo: v.enderecoCodigo,
        qtdEsperada: v.qtdEsperada,
        criadoEm: agoraIso,
        atualizadoEm: agoraIso
      }));
      if (vincsCopia.length > 0) {
        await db.addMany('vinculosEndereco', vincsCopia);
      }
    }

    const escopos = selecionados.map((end, idx) => ({
      inventarioId: invId,
      enderecoId: end.id,
      enderecoCodigo: end.codigo,
      ordem: idx + 1,
      statusContagem: 'pendente',
      concluidoEm: null,
      concluidoPor: null
    }));
    await db.addMany('enderecosInventario', escopos);

    return { inventarioId: invId, qtdEnderecos: escopos.length };
  }

  /* Conclui um endereço individual sem encerrar todo o inventário */
  async function concluirEnderecoInventario(inventarioId, enderecoId, operadorExibicao = '', dbRef) {
    const db = _DB(dbRef);
    const invId = Number(inventarioId);
    const endId = Number(enderecoId);

    const inv = await db.get('inventarios', invId);
    if (!inv || inv.status !== 'aberto') {
      throw new Error('O inventário precisa estar aberto para concluir um endereço.');
    }

    const endereco = await db.get('enderecos', endId);
    if (!endereco) throw new Error('Endereço não encontrado.');

    let reg = await db.getOne('enderecosInventario', 'inv_endereco', [invId, endId]);
    const agoraIso = new Date().toISOString();

    if (reg) {
      reg = {
        ...reg,
        statusContagem: 'concluido',
        concluidoEm: agoraIso,
        concluidoPor: operadorExibicao || 'Operador'
      };
      await db.put('enderecosInventario', reg);
    } else {
      const todosEsc = await db.getAll('enderecosInventario', 'inventarioId', invId);
      const novo = {
        inventarioId: invId,
        enderecoId: endId,
        enderecoCodigo: endereco.codigo,
        ordem: todosEsc.length + 1,
        statusContagem: 'concluido',
        concluidoEm: agoraIso,
        concluidoPor: operadorExibicao || 'Operador'
      };
      const id = await db.add('enderecosInventario', novo);
      reg = { ...novo, id };
    }
    return reg;
  }

  /* Reabre um endereço concluído caso seja necessário recontar enquanto o inventário segue aberto */
  async function reabrirEnderecoInventario(inventarioId, enderecoId, dbRef) {
    const db = _DB(dbRef);
    const invId = Number(inventarioId);
    const endId = Number(enderecoId);
    const inv = await db.get('inventarios', invId);
    if (!inv || inv.status !== 'aberto') {
      throw new Error('O inventário está encerrado e não permite reabrir endereços.');
    }

    const reg = await db.getOne('enderecosInventario', 'inv_endereco', [invId, endId]);
    if (!reg) return null;
    const atualizado = {
      ...reg,
      statusContagem: 'em_contagem',
      concluidoEm: null,
      concluidoPor: null
    };
    await db.put('enderecosInventario', atualizado);
    return atualizado;
  }

  /* Obtém lista ordenada de endereços operacionais para o inventário (escopo explícito ou todos os ativos) */
  async function listarEnderecosOperacionaisInventario(inventarioId, dbRef) {
    const db = _DB(dbRef);
    const invId = Number(inventarioId);
    const [todosEnderecos, escopos] = await Promise.all([
      db.getAll('enderecos'),
      db.getAll('enderecosInventario', 'inventarioId', invId)
    ]);

    const mapaEnd = new Map(todosEnderecos.map(e => [Number(e.id), e]));

    if (escopos.length > 0) {
      return escopos
        .map(escReg => {
          const base = mapaEnd.get(Number(escReg.enderecoId));
          if (!base) return null;
          return {
            ...base,
            ordemEscopo: escReg.ordem || 0,
            statusContagem: escReg.statusContagem || 'pendente',
            concluidoEm: escReg.concluidoEm || null,
            concluidoPor: escReg.concluidoPor || null
          };
        })
        .filter(Boolean)
        .sort((a, b) => (a.ordemEscopo - b.ordemEscopo) || compararEnderecosSequencial(a, b));
    }

    return filtrarEnderecosPorCriterio(todosEnderecos, { apenasAtivos: true }).map((end, idx) => ({
      ...end,
      ordemEscopo: idx + 1,
      statusContagem: 'pendente',
      concluidoEm: null,
      concluidoPor: null
    }));
  }

  /* Verifica se o texto bipado corresponde a uma etiqueta de endereço físico */
  async function resolverLeituraEtiquetaEndereco(inventarioId, codigoLido, dbRef) {
    const db = _DB(dbRef);
    const bruto = String(codigoLido ?? '').trim();
    if (!bruto) return null;

    const temPrefixoExplicito = /^(END:|LOC:)/i.test(bruto);
    const codNorm = normalizarCodigoEndereco(bruto);
    if (!codNorm) return null;

    // Se não tiver prefixo END:/LOC:, nunca captura um EAN que pertença a um produto cadastrado!
    if (!temPrefixoExplicito && inventarioId) {
      const prod = await db.getOne('produtos', 'inv_ean', [Number(inventarioId), normalizarEan(bruto)]);
      if (prod) return null;
    }

    const operacionais = await listarEnderecosOperacionaisInventario(inventarioId, db);
    const noEscopo = operacionais.find(e => normalizarCodigoEndereco(e.codigo) === codNorm);
    if (noEscopo) return { endereco: noEscopo, foraDoEscopo: false };

    const todos = await db.getAll('enderecos');
    const fora = todos.find(e => e.status !== 'inativo' && normalizarCodigoEndereco(e.codigo) === codNorm);
    if (fora) return { endereco: fora, foraDoEscopo: operacionais.length > 0 };

    return null;
  }

  /* ------------------------------------------------------------------
     5. Motor Analítico Espacial: Divergências por Endereço, Movimentações e Indicadores
     ------------------------------------------------------------------ */

  function analisarInventarioPorEndereco({
    produtos = [],
    bipagens = [],
    ajustes = [],
    enderecos = [],
    vinculos = [],
    escopoRegistros = []
  } = {}) {
    const mapaEndPorId = new Map();
    const mapaEndPorCodigo = new Map();
    for (let i = 0; i < enderecos.length; i++) {
      const e = enderecos[i];
      mapaEndPorId.set(Number(e.id), e);
      mapaEndPorCodigo.set(normalizarCodigoEndereco(e.codigo), e);
    }

    const mapaProdPorEan = new Map();
    for (let i = 0; i < produtos.length; i++) {
      mapaProdPorEan.set(String(produtos[i].ean ?? ''), produtos[i]);
    }

    // Agrupa vínculos por EAN e por Endereço
    const vinculosPorEan = new Map(); // ean -> [vinculo]
    const vinculosPorEndId = new Map(); // endId -> [vinculo]
    for (let i = 0; i < vinculos.length; i++) {
      const v = vinculos[i];
      const ean = String(v.ean ?? '');
      const endId = Number(v.enderecoId);
      if (!mapaEndPorId.has(endId)) continue;

      if (!vinculosPorEan.has(ean)) vinculosPorEan.set(ean, []);
      vinculosPorEan.get(ean).push(v);

      if (!vinculosPorEndId.has(endId)) vinculosPorEndId.set(endId, []);
      vinculosPorEndId.get(endId).push(v);
    }

    // Determina endereços pertencentes ao escopo do inventário
    const mapaEscopo = new Map();
    for (let i = 0; i < escopoRegistros.length; i++) {
      mapaEscopo.set(Number(escopoRegistros[i].enderecoId), escopoRegistros[i]);
    }

    let enderecosEscopo = [];
    if (escopoRegistros.length > 0) {
      enderecosEscopo = escopoRegistros
        .map(reg => {
          const base = mapaEndPorId.get(Number(reg.enderecoId));
          if (!base) return null;
          return { ...base, _escopo: reg };
        })
        .filter(Boolean)
        .sort((a, b) => ((a._escopo.ordem || 0) - (b._escopo.ordem || 0)) || compararEnderecosSequencial(a, b));
    } else {
      enderecosEscopo = filtrarEnderecosPorCriterio(enderecos, { apenasAtivos: true })
        .map(base => ({ ...base, _escopo: null }));
    }

    const idsNoEscopo = new Set(enderecosEscopo.map(e => Number(e.id)));

    // Consolida bipagens originais + ajustes/estornos usando o cálculo centralizado
    const calcEfetivo = _Analise().calcularQuantidadesEfetivas(bipagens, ajustes);
    const contagensEndEan = new Map(); // endId -> Map(ean -> qtd efetiva)
    const contagensTotalEan = new Map(calcEfetivo.efetivoPorEan); // ean -> qtd efetiva total no inventário
    const contagensForaCadastroEnd = []; // lançamentos em código de local não cadastrado como endereço estruturado

    const aplicarLancamentoPosicional = (ean, delta, enderecoIdVal, localVal) => {
      if (!delta) return;
      let endResolvido = null;
      if (enderecoIdVal && mapaEndPorId.has(Number(enderecoIdVal))) {
        endResolvido = mapaEndPorId.get(Number(enderecoIdVal));
      } else if (localVal && localVal !== '-') {
        endResolvido = mapaEndPorCodigo.get(normalizarCodigoEndereco(localVal)) || null;
      }

      if (endResolvido) {
        const eid = Number(endResolvido.id);
        if (!contagensEndEan.has(eid)) contagensEndEan.set(eid, new Map());
        const m = contagensEndEan.get(eid);
        const novo = (m.get(ean) || 0) + delta;
        if (novo > 0) m.set(ean, novo);
        else m.delete(ean);
      } else if (localVal && localVal !== '-') {
        contagensForaCadastroEnd.push({
          ean,
          localInformado: String(localVal).trim().toUpperCase(),
          quantidade: delta
        });
      }
    };

    for (let i = 0; i < bipagens.length; i++) {
      const b = bipagens[i];
      const qtd = Number(b.quantidade);
      if (!Number.isFinite(qtd) || !Number.isInteger(qtd) || qtd <= 0) continue;
      if (calcEfetivo.idsBipagensEstornadas.has(Number(b.id))) continue;
      aplicarLancamentoPosicional(String(b.ean ?? ''), qtd, b.enderecoId, b.local);
    }

    const listaAjustes = Array.isArray(ajustes) ? ajustes : [];
    for (let i = 0; i < listaAjustes.length; i++) {
      const aj = listaAjustes[i];
      if (!aj || aj.tipoEvento !== 'AJUSTE_MANUAL') continue;
      const dif = Number(aj.diferenca);
      if (!Number.isFinite(dif) || !Number.isInteger(dif) || dif === 0) continue;
      aplicarLancamentoPosicional(String(aj.ean ?? ''), dif, aj.enderecoId, aj.local);
    }

    // 1. Produtos sem localização cadastrada e SKUs com múltiplos endereços
    const produtosSemLocalizacao = identificarProdutosSemLocalizacao(produtos, vinculos);
    const produtosMultiplosEnderecos = [];
    for (const [ean, listaV] of vinculosPorEan.entries()) {
      if (listaV.length >= 2) {
        const p = mapaProdPorEan.get(ean);
        if (p && !p.cadastradoNaContagem) {
          produtosMultiplosEnderecos.push({
            ean,
            codigo: p.codigo,
            descricao: p.descricao,
            qtdEnderecos: listaV.length,
            enderecosCodigos: listaV.map(v => mapaEndPorId.get(Number(v.enderecoId))?.codigo || v.enderecoCodigo)
          });
        }
      }
    }

    // 2. Avaliação detalhada de cada endereço do escopo
    const analiseEnderecos = [];
    const produtosEnderecoIncorreto = [];
    const enderecosComNaoPrevistos = [];
    const saldosPosicionaisPorEan = new Map(); // ean -> [{ enderecoId, enderecoCodigo, difQtd, tipo }]
    const eansMultiSemRateioContabilizados = new Set(); // evita dupla contagem financeira em SKU multi-endereço sem rateio fixo

    // Inclui também eventuais endereços fora do escopo que tenham recebido bipagens durante o inventário
    const listaEnderecosAvaliar = [...enderecosEscopo];
    for (const eid of contagensEndEan.keys()) {
      if (!idsNoEscopo.has(eid) && mapaEndPorId.has(eid)) {
        listaEnderecosAvaliar.push({ ...mapaEndPorId.get(eid), _escopo: null, _foraEscopoPlanejado: true });
      }
    }

    for (let i = 0; i < listaEnderecosAvaliar.length; i++) {
      const end = listaEnderecosAvaliar[i];
      const eid = Number(end.id);
      const pertenceEscopo = idsNoEscopo.has(eid);
      const escReg = mapaEscopo.get(eid) || null;
      const vincsEnd = vinculosPorEndId.get(eid) || [];
      const mapaBipsEnd = contagensEndEan.get(eid) || new Map();

      const itensEsperados = [];
      const itensNaoPrevistos = [];
      const eansEsperadosSet = new Set();

      let skusEsperadosConferidos = 0;
      let unidadesEsperadas = 0;
      let unidadesContadasNoEndereco = 0;
      let qtdDivergenciasEndereco = 0;
      let impactoFinanceiroAbs = 0;
      let saldoFinanceiroLiquido = 0;

      for (const [, q] of mapaBipsEnd.entries()) {
        unidadesContadasNoEndereco += q;
      }

      // Avalia itens esperados neste endereço
      for (let j = 0; j < vincsEnd.length; j++) {
        const vinc = vincsEnd[j];
        const ean = String(vinc.ean ?? '');
        eansEsperadosSet.add(ean);

        const prod = mapaProdPorEan.get(ean);
        if (!prod) continue;

        const todosVincsProd = vinculosPorEan.get(ean) || [];
        const custo = Number(prod.custoUnitario) || 0;
        const qtdContada = mapaBipsEnd.get(ean) || 0;
        if (qtdContada > 0) skusEsperadosConferidos++;

        // Determina quantidade esperada efetiva sem inventar rateio artificial em multi-endereço sem qtd definida
        let qtdEsperadaEfetiva = null;
        if (vinc.qtdEsperada !== null && vinc.qtdEsperada !== undefined) {
          qtdEsperadaEfetiva = Number(vinc.qtdEsperada);
        } else if (todosVincsProd.length === 1) {
          qtdEsperadaEfetiva = Number(prod.qtdEstoque) || 0;
        }

        let difQtd = 0;
        let difValor = 0;
        let statusItemEndereco = 'OK';

        if (qtdEsperadaEfetiva !== null) {
          unidadesEsperadas += qtdEsperadaEfetiva;
          difQtd = qtdContada - qtdEsperadaEfetiva;
          difValor = Math.round(difQtd * custo * 100) / 100;

          if (qtdContada === 0 && qtdEsperadaEfetiva > 0) {
            statusItemEndereco = 'NAO_CONTADO';
          } else if (difQtd < 0) {
            statusItemEndereco = 'FALTA';
          } else if (difQtd > 0) {
            statusItemEndereco = 'SOBRA';
          } else {
            statusItemEndereco = 'OK';
          }

          if (statusItemEndereco !== 'OK') {
            qtdDivergenciasEndereco++;
            impactoFinanceiroAbs += Math.abs(difValor);
            saldoFinanceiroLiquido += difValor;

            if (!saldosPosicionaisPorEan.has(ean)) saldosPosicionaisPorEan.set(ean, []);
            saldosPosicionaisPorEan.get(ean).push({
              enderecoId: eid,
              enderecoCodigo: end.codigo,
              difQtd,
              difValor
            });
          }
        } else {
          // Vínculo multi-endereço sem rateio numérico explícito: verifica aderência global do SKU sem duplicar impacto entre posições
          const totalContadoGlobal = contagensTotalEan.get(ean) || 0;
          const estoqueGlobal = Number(prod.qtdEstoque) || 0;
          const difGlobal = totalContadoGlobal - estoqueGlobal;
          if (totalContadoGlobal === 0 && estoqueGlobal > 0) {
            statusItemEndereco = 'NAO_CONTADO';
            if (!eansMultiSemRateioContabilizados.has(ean)) {
              eansMultiSemRateioContabilizados.add(ean);
              difQtd = difGlobal;
              difValor = Math.round(difGlobal * custo * 100) / 100;
              qtdDivergenciasEndereco++;
              impactoFinanceiroAbs += Math.abs(difValor);
              saldoFinanceiroLiquido += difValor;
            }
          } else if (difGlobal !== 0 && !eansMultiSemRateioContabilizados.has(ean)) {
            eansMultiSemRateioContabilizados.add(ean);
            statusItemEndereco = difGlobal < 0 ? 'FALTA' : 'SOBRA';
            difQtd = difGlobal;
            difValor = Math.round(difGlobal * custo * 100) / 100;
            qtdDivergenciasEndereco++;
            impactoFinanceiroAbs += Math.abs(difValor);
            saldoFinanceiroLiquido += difValor;
          } else {
            statusItemEndereco = qtdContada > 0 ? 'OK' : 'MULTI_SEM_SALDO';
          }
        }

        itensEsperados.push({
          ean,
          codigo: String(prod.codigo || '-'),
          descricao: prod.descricao || 'Sem descrição',
          custoUnitario: custo,
          qtdEsperada: qtdEsperadaEfetiva,
          multiplosEnderecos: todosVincsProd.length > 1,
          qtdContada,
          difQtd,
          difValor,
          status: statusItemEndereco
        });
      }

      // Avalia itens contados neste endereço que NÃO eram previstos aqui
      for (const [ean, qtdLida] of mapaBipsEnd.entries()) {
        if (eansEsperadosSet.has(ean)) continue;

        const prod = mapaProdPorEan.get(ean);
        const custo = prod && !prod.cadastradoNaContagem ? (Number(prod.custoUnitario) || 0) : 0;
        const valorImpacto = Math.round(qtdLida * custo * 100) / 100;
        const vincsOriginais = vinculosPorEan.get(ean) || [];
        const codigosOriginais = vincsOriginais
          .map(v => mapaEndPorId.get(Number(v.enderecoId))?.codigo || v.enderecoCodigo)
          .filter(Boolean);

        const motivo = !prod || prod.cadastradoNaContagem
          ? 'NAO_CADASTRADO'
          : (codigosOriginais.length > 0 ? 'ENDERECO_INCORRETO' : 'PRODUTO_SEM_ENDERECO');

        const registroNaoPrevisto = {
          ean,
          codigo: prod ? String(prod.codigo || 'AVULSO') : 'INEXISTENTE',
          descricao: prod ? prod.descricao : '(Item não cadastrado)',
          qtdEncontrada: qtdLida,
          custoUnitario: custo,
          valorImpacto,
          motivo,
          enderecoEncontradoId: eid,
          enderecoEncontradoCodigo: end.codigo,
          enderecosCadastradosCodigos: codigosOriginais
        };

        itensNaoPrevistos.push(registroNaoPrevisto);
        qtdDivergenciasEndereco++;
        impactoFinanceiroAbs += valorImpacto;
        saldoFinanceiroLiquido += valorImpacto;

        if (codigosOriginais.length > 0) {
          produtosEnderecoIncorreto.push(registroNaoPrevisto);
          if (!saldosPosicionaisPorEan.has(ean)) saldosPosicionaisPorEan.set(ean, []);
          saldosPosicionaisPorEan.get(ean).push({
            enderecoId: eid,
            enderecoCodigo: end.codigo,
            difQtd: qtdLida,
            difValor: valorImpacto,
            naoPrevisto: true
          });
        }
      }

      impactoFinanceiroAbs = Math.round(impactoFinanceiroAbs * 100) / 100;
      saldoFinanceiroLiquido = Math.round(saldoFinanceiroLiquido * 100) / 100;

      if (itensNaoPrevistos.length > 0) {
        enderecosComNaoPrevistos.push({
          enderecoId: eid,
          enderecoCodigo: end.codigo,
          qtdSkusNaoPrevistos: itensNaoPrevistos.length,
          itens: itensNaoPrevistos
        });
      }

      const concluido = escReg && escReg.statusContagem === 'concluido';
      const temLeitura = unidadesContadasNoEndereco > 0;
      const statusOperacional = concluido ? 'concluido' : (temLeitura ? 'em_contagem' : 'pendente');
      const inventariado = concluido || temLeitura;

      const progressoSkusPct = itensEsperados.length > 0
        ? (concluido ? 100 : Math.min(100, Math.round((skusEsperadosConferidos / itensEsperados.length) * 100)))
        : (inventariado ? 100 : 0);

      analiseEnderecos.push({
        enderecoId: eid,
        codigo: end.codigo,
        resumoNiveis: formatarResumoNiveis(end),
        deposito: end.deposito || '',
        setor: end.setor || '',
        rua: end.rua || '',
        corredor: end.corredor || '',
        pertenceEscopo,
        statusOperacional,
        concluido,
        concluidoEm: escReg ? escReg.concluidoEm : null,
        concluidoPor: escReg ? escReg.concluidoPor : null,
        inventariado,
        skusEsperados: itensEsperados.length,
        skusEsperadosConferidos,
        progressoSkusPct,
        unidadesEsperadas,
        unidadesContadas: unidadesContadasNoEndereco,
        skusNaoPrevistos: itensNaoPrevistos.length,
        qtdDivergencias: qtdDivergenciasEndereco,
        possuiDivergencia: qtdDivergenciasEndereco > 0,
        impactoFinanceiroAbs,
        saldoFinanceiroLiquido,
        itensEsperados,
        itensNaoPrevistos
      });
    }

    // 2b. Também verifica leituras feitas em código de local livre diferente do endereço vinculado do SKU
    const gruposLivre = new Map();
    for (let i = 0; i < contagensForaCadastroEnd.length; i++) {
      const c = contagensForaCadastroEnd[i];
      const ch = `${c.ean}|${c.localInformado}`;
      gruposLivre.set(ch, (gruposLivre.get(ch) || 0) + c.quantidade);
    }
    for (const [ch, qtdLida] of gruposLivre.entries()) {
      if (qtdLida <= 0) continue;
      const [ean, locLivre] = ch.split('|');
      const vincsOriginais = vinculosPorEan.get(ean) || [];
      if (vincsOriginais.length > 0) {
        const prod = mapaProdPorEan.get(ean);
        const codigosOriginais = vincsOriginais
          .map(v => mapaEndPorId.get(Number(v.enderecoId))?.codigo || v.enderecoCodigo)
          .filter(Boolean);
        if (!codigosOriginais.includes(normalizarCodigoEndereco(locLivre))) {
          const custo = prod ? (Number(prod.custoUnitario) || 0) : 0;
          produtosEnderecoIncorreto.push({
            ean,
            codigo: prod ? String(prod.codigo || '-') : '-',
            descricao: prod ? prod.descricao : ean,
            qtdEncontrada: qtdLida,
            custoUnitario: custo,
            valorImpacto: Math.round(qtdLida * custo * 100) / 100,
            motivo: 'ENDERECO_INCORRETO',
            enderecoEncontradoId: null,
            enderecoEncontradoCodigo: locLivre,
            enderecosCadastradosCodigos: codigosOriginais
          });
        }
      }
    }

    // 3. Detecta movimentações entre posições (SKU com falta em um endereço e sobra/presença em outro endereço!)
    const movimentacoesEntrePosicoes = [];
    for (const [ean, eventos] of saldosPosicionaisPorEan.entries()) {
      const faltas = eventos.filter(e => e.difQtd < 0);
      const sobras = eventos.filter(e => e.difQtd > 0);
      if (faltas.length > 0 && sobras.length > 0) {
        const prod = mapaProdPorEan.get(ean);
        const unDeslocadas = Math.min(
          faltas.reduce((acc, f) => acc + Math.abs(f.difQtd), 0),
          sobras.reduce((acc, s) => acc + s.difQtd, 0)
        );
        movimentacoesEntrePosicoes.push({
          ean,
          codigo: prod ? String(prod.codigo || '-') : '-',
          descricao: prod ? prod.descricao : ean,
          unidadesMovimentadas: unDeslocadas,
          origensComFalta: faltas.map(f => `${f.enderecoCodigo} (${f.difQtd} un)`),
          destinosComExcesso: sobras.map(s => `${s.enderecoCodigo} (+${s.difQtd} un)`)
        });
      }
    }

    // 4. Cálculo consolidado dos 5 Indicadores Executivos de Endereçamento
    const apenasEscopo = analiseEnderecos.filter(a => a.pertenceEscopo);
    const totalEnderecosEscopo = apenasEscopo.length;
    const enderecosInventariados = apenasEscopo.filter(a => a.inventariado).length;
    const enderecosConcluidos = apenasEscopo.filter(a => a.concluido).length;
    const percentualEnderecosInventariados = totalEnderecosEscopo > 0
      ? Math.round((enderecosInventariados / totalEnderecosEscopo) * 1000) / 10
      : 0;

    const enderecosComDivergenciaLista = analiseEnderecos.filter(a => a.possuiDivergencia);
    const skusDistintosEnderecoIncorreto = new Set(produtosEnderecoIncorreto.map(p => p.ean)).size;

    const impactoFinanceiroEnderecosAbs = Math.round(
      analiseEnderecos.reduce((acc, a) => acc + a.impactoFinanceiroAbs, 0) * 100
    ) / 100;

    const rankingEnderecosImpacto = [...analiseEnderecos]
      .filter(a => a.impactoFinanceiroAbs > 0 || a.possuiDivergencia)
      .sort((a, b) =>
        (b.impactoFinanceiroAbs - a.impactoFinanceiroAbs) ||
        (b.qtdDivergencias - a.qtdDivergencias) ||
        compararEnderecosSequencial(a, b)
      )
      .slice(0, 10);

    return {
      indicadores: {
        totalEnderecosEscopo,
        enderecosInventariados,
        enderecosConcluidos,
        percentualEnderecosInventariados,
        qtdEnderecosComDivergencia: enderecosComDivergenciaLista.length,
        qtdEnderecosComNaoPrevistos: enderecosComNaoPrevistos.length,
        qtdProdutosSemLocalizacao: produtosSemLocalizacao.length,
        qtdProdutosMultiplosEnderecos: produtosMultiplosEnderecos.length,
        qtdProdutosEnderecoIncorreto: skusDistintosEnderecoIncorreto,
        totalOcorrenciasEnderecoIncorreto: produtosEnderecoIncorreto.length,
        qtdMovimentacoesEntrePosicoes: movimentacoesEntrePosicoes.length,
        impactoFinanceiroEnderecosAbs
      },
      analiseEnderecos,
      rankingEnderecosImpacto,
      produtosSemLocalizacao,
      produtosMultiplosEnderecos,
      produtosEnderecoIncorreto,
      enderecosComNaoPrevistos,
      movimentacoesEntrePosicoes
    };
  }

  async function carregarAnaliseCompletaInventario(inventarioId, dbRef) {
    const db = _DB(dbRef);
    if (!inventarioId) {
      return analisarInventarioPorEndereco({});
    }
    const invId = Number(inventarioId);
    const [produtos, bipagens, ajustes, enderecos, vinculos, escopoRegistros] = await Promise.all([
      db.getAll('produtos', 'inventarioId', invId),
      db.getAll('bipagens', 'inventarioId', invId),
      Promise.resolve().then(() => db.getAll('ajustesContagem', 'inventarioId', invId)).catch(() => []),
      db.getAll('enderecos'),
      db.getAll('vinculosEndereco', 'inventarioId', invId),
      db.getAll('enderecosInventario', 'inventarioId', invId)
    ]);

    return analisarInventarioPorEndereco({
      produtos,
      bipagens,
      ajustes,
      enderecos,
      vinculos,
      escopoRegistros
    });
  }

  /* ------------------------------------------------------------------
     6. Semente Realista de Endereçamento para a Demo de 500 SKUs
     ------------------------------------------------------------------ */

  async function popularDemonstracaoEnderecos(inventarioId, dbRef) {
    const db = _DB(dbRef);
    const invId = Number(inventarioId);
    const produtos = await db.getAll('produtos', 'inventarioId', invId);
    if (!produtos.length) return;

    const mapaSetorPorCor = {
      A: 'MERCEARIA',
      B: 'BEBIDAS',
      C: 'LATICINIOS',
      D: 'LIMPEZA',
      E: 'HIGIENE',
      F: 'FRIOS',
      G: 'PADARIA',
      H: 'CONGELADOS'
    };

    const registrosImport = [];
    // Deixa propositalmente os últimos 15 produtos sem endereço cadastrado para demonstrar o indicador "Produtos sem localização"
    const limiteVinculados = Math.max(0, produtos.length - 15);

    for (let i = 0; i < limiteVinculados; i++) {
      const p = produtos[i];
      const partes = String(p.localizacao || 'A-01-1').split('-');
      const cor = partes[0] || 'A';
      const rua = partes[1] || '01';
      const nivel = partes[2] || '1';
      const setor = mapaSetorPorCor[cor] || 'GERAL';

      // Primeiros 10 produtos têm múltiplos endereços (Picking + Pulmão) sem alterar dados originais!
      if (i < 10 && p.qtdEstoque >= 4) {
        const qtdPicking = Math.floor(p.qtdEstoque / 2);
        const qtdPulmao = p.qtdEstoque - qtdPicking;
        registrosImport.push({
          linhaExcel: i + 2,
          campos: { deposito: 'CD01', setor, rua, corredor: cor, modulo: '01', prateleira: '', nivel, posicao: '01' },
          codigo: `${cor}-${rua}-${nivel}`,
          chaveEstrutura: montarChaveEstrutura({ deposito: 'CD01', setor, rua, corredor: cor, modulo: '01', prateleira: '', nivel, posicao: '01' }),
          descricao: `Picking ${setor}`,
          ean: p.ean,
          codigoProduto: p.codigo,
          qtdEsperada: qtdPicking
        });
        registrosImport.push({
          linhaExcel: i + 2,
          campos: { deposito: 'CD01', setor: 'PULMAO', rua: '99', corredor: cor, modulo: '01', prateleira: '', nivel: '5', posicao: String(i + 1).padStart(2, '0') },
          codigo: `PUL-${cor}-99-${String(i + 1).padStart(2, '0')}`,
          chaveEstrutura: montarChaveEstrutura({ deposito: 'CD01', setor: 'PULMAO', rua: '99', corredor: cor, modulo: '01', prateleira: '', nivel: '5', posicao: String(i + 1).padStart(2, '0') }),
          descricao: 'Reserva Pulmão',
          ean: p.ean,
          codigoProduto: p.codigo,
          qtdEsperada: qtdPulmao
        });
      } else {
        registrosImport.push({
          linhaExcel: i + 2,
          campos: { deposito: 'CD01', setor, rua, corredor: cor, modulo: '01', prateleira: '', nivel, posicao: '01' },
          codigo: `${cor}-${rua}-${nivel}`,
          chaveEstrutura: montarChaveEstrutura({ deposito: 'CD01', setor, rua, corredor: cor, modulo: '01', prateleira: '', nivel, posicao: '01' }),
          descricao: `Área ${setor}`,
          ean: p.ean,
          codigoProduto: p.codigo,
          qtdEsperada: p.qtdEstoque
        });
      }
    }

    // Inclui também o endereço de expedição usado nos avulsos da demo para demonstrar "Endereços com produtos não previstos"
    registrosImport.push({
      linhaExcel: 999,
      campos: { deposito: 'CD01', setor: 'EXPEDICAO', rua: '00', corredor: 'EXP', modulo: '01', prateleira: '', nivel: '1', posicao: '01' },
      codigo: 'EXP-01',
      chaveEstrutura: montarChaveEstrutura({ deposito: 'CD01', setor: 'EXPEDICAO', rua: '00', corredor: 'EXP', modulo: '01', prateleira: '', nivel: '1', posicao: '01' }),
      descricao: 'Doca de Expedição',
      ean: '',
      codigoProduto: '',
      qtdEsperada: null
    });

    await importarRegistrosEnderecos({ registros: registrosImport, inventarioId: invId }, db);
    await definirEscopoInventarioPorEndereco(invId, { modo: 'completo' }, db);
  }

  /* ------------------------------------------------------------------
     7. Controlador de Interface (Tela Endereços — 4 Sub-abas)
     ------------------------------------------------------------------ */

  function inicializar() {
    if (estadoUI.eventosLigados || typeof document === 'undefined') return;
    ligarEventosUI();
    estadoUI.eventosLigados = true;
  }

  function ligarEventosUI() {
    const sec = $('#tela-enderecos');
    if (!sec) return;

    // Navegação entre sub-abas da tela de Endereços
    $$('.end-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        alternarSubAba(btn.dataset.endTab);
      });
    });

    // 1. Configuração da estrutura de níveis
    const formCfg = $('#form-cfg-niveis-end');
    if (formCfg) {
      formCfg.addEventListener('change', salvarConfigNiveisDaUI);
    }

    // 2. Formulário de cadastro / edição de endereço
    const formEnd = $('#form-endereco');
    if (formEnd) {
      formEnd.addEventListener('input', atualizarPreviewCodigoEnderecoUI);
      formEnd.addEventListener('submit', submeterFormularioEndereco);
    }
    const btnCancEnd = $('#btn-end-cancelar');
    if (btnCancEnd) {
      btnCancEnd.addEventListener('click', limparFormularioEndereco);
    }

    // Filtros da tabela de endereços
    const inputBuscaEnd = $('#end-busca-lista');
    if (inputBuscaEnd) {
      inputBuscaEnd.addEventListener('input', debounce(() => {
        estadoUI.buscaEnderecos = inputBuscaEnd.value || '';
        renderTabelaEnderecos();
      }, 150));
    }
    ['#end-filtro-dep', '#end-filtro-setor', '#end-filtro-rua', '#end-filtro-corredor', '#end-filtro-status'].forEach(selId => {
      const el = $(selId);
      if (el) {
        el.addEventListener('change', () => {
          estadoUI.filtroDep = ($('#end-filtro-dep') || {}).value || 'TODOS';
          estadoUI.filtroSetor = ($('#end-filtro-setor') || {}).value || 'TODOS';
          estadoUI.filtroRua = ($('#end-filtro-rua') || {}).value || 'TODOS';
          estadoUI.filtroCorredor = ($('#end-filtro-corredor') || {}).value || 'TODOS';
          estadoUI.filtroStatusEnd = ($('#end-filtro-status') || {}).value || 'TODOS';
          renderTabelaEnderecos();
        });
      }
    });

    const tbodyEnd = $('#tbody-enderecos');
    if (tbodyEnd) {
      tbodyEnd.addEventListener('click', tratarCliqueTabelaEnderecos);
    }

    // Importação Excel/CSV de Endereços e Modelo
    const btnImpEnd = $('#btn-importar-enderecos-xlsx');
    const inputImpEnd = $('#input-arquivo-enderecos');
    if (btnImpEnd && inputImpEnd) {
      btnImpEnd.addEventListener('click', () => inputImpEnd.click());
      inputImpEnd.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          processarArquivoEnderecosUI(e.target.files[0]);
        }
      });
    }
    const btnModeloEnd = $('#btn-baixar-modelo-enderecos');
    if (btnModeloEnd) {
      btnModeloEnd.addEventListener('click', baixarModeloEnderecosXlsx);
    }

    // 3. Vinculação de Produtos a Endereços
    const formVinc = $('#form-vinculo-endereco');
    if (formVinc) {
      formVinc.addEventListener('submit', submeterVinculoProdutoUI);
    }
    const inputProdVinc = $('#vinc-select-produto');
    if (inputProdVinc) {
      inputProdVinc.addEventListener('input', debounce(() => {
        atualizarSugestoesProdutoVinculo(inputProdVinc.value || '');
      }, 120));
    }
    const selModoVinc = $('#vinc-filtro-modo');
    if (selModoVinc) {
      selModoVinc.addEventListener('change', () => {
        estadoUI.modoListaVinculos = selModoVinc.value || 'TODOS';
        renderPainelVinculos();
      });
    }
    const inputBuscaVinc = $('#vinc-busca-sku');
    if (inputBuscaVinc) {
      inputBuscaVinc.addEventListener('input', debounce(() => {
        estadoUI.buscaVinculos = inputBuscaVinc.value || '';
        renderPainelVinculos();
      }, 150));
    }
    const tbodyVinc = $('#tbody-vinculos-endereco');
    if (tbodyVinc) {
      tbodyVinc.addEventListener('click', tratarCliqueTabelaVinculos);
    }

    // 4. Planejamento e Inventário por Endereço
    $$('input[name="esc-modo-inv"]').forEach(r => {
      r.addEventListener('change', () => {
        estadoUI.escopoModoForm = r.value;
        const boxParcial = $('#esc-filtros-parcial-box');
        if (boxParcial) boxParcial.style.display = r.value === 'parcial' ? 'grid' : 'none';
        atualizarContagemPreviaEscopoUI();
      });
    });
    ['#esc-filtro-dep', '#esc-filtro-setor', '#esc-filtro-rua', '#esc-filtro-corredor'].forEach(selId => {
      const el = $(selId);
      if (el) el.addEventListener('change', atualizarContagemPreviaEscopoUI);
    });

    const btnAplicarAtivo = $('#btn-aplicar-escopo-ativo');
    if (btnAplicarAtivo) {
      btnAplicarAtivo.addEventListener('click', aplicarEscopoNoInventarioAtivoUI);
    }
    const formCriarInvEnd = $('#form-criar-inv-endereco');
    if (formCriarInvEnd) {
      formCriarInvEnd.addEventListener('submit', criarNovoInventarioPorEnderecoUI);
    }
    const tbodyEscopoOp = $('#tbody-escopo-operacional');
    if (tbodyEscopoOp) {
      tbodyEscopoOp.addEventListener('click', tratarCliqueTabelaEscopoOperacional);
    }

    // 5. Sub-aba Indicadores e Divergências Espaciais
    const selFiltroAud = $('#end-aud-filtro');
    if (selFiltroAud) {
      selFiltroAud.addEventListener('change', () => {
        estadoUI.filtroAuditoria = selFiltroAud.value || 'DIVERGENTES';
        renderTabelaAuditoriaEspacial();
      });
    }

    // Modal de produtos esperados do endereço
    const btnFecharEspModal = $('#btn-fechar-modal-esperados-end');
    if (btnFecharEspModal) {
      btnFecharEspModal.addEventListener('click', () => {
        $('#modal-esperados-endereco').classList.remove('aberto');
      });
    }
  }

  function alternarSubAba(aba) {
    estadoUI.abaAtual = aba;
    $$('.end-tab-btn').forEach(b => b.classList.toggle('ativo', b.dataset.endTab === aba));
    $$('.end-painel').forEach(p => p.classList.toggle('ativo', p.id === `end-painel-${aba}`));
    renderTelaEnderecos();
  }

  async function aoAbrirTela() {
    const inpData = $('#esc-novo-inv-data');
    if (inpData && !inpData.value) {
      inpData.value = new Date().toLocaleDateString('sv-SE');
    }
    await renderTelaEnderecos();
  }

  async function renderTelaEnderecos() {
    const cfg = await obterConfigEstrutura();
    renderConfiguracaoNiveisUI(cfg);
    await popularFiltrosHierarquicosUI();
    await renderTabelaEnderecos();

    const ativo = typeof App !== 'undefined' ? await App.obterAtivo() : null;
    const bannerAtivo = $('#end-banner-inv-ativo');
    if (bannerAtivo) {
      if (!ativo) {
        bannerAtivo.innerHTML = '⚠️ <strong>Nenhum inventário selecionado:</strong> Você pode cadastrar e importar a estrutura física de endereços normalmente. Selecione ou crie um inventário para vincular SKUs e apurar divergências.';
      } else {
        const escTxt = ativo.escopoEndereco
          ? (ativo.escopoEndereco.modo === 'parcial' ? 'Parcial por Localização' : 'Completo por Endereços')
          : 'Geral / Livre';
        bannerAtivo.innerHTML = `📦 <strong>Inventário em foco:</strong> ${esc(ativo.nome)} <span class="badge badge-${esc(ativo.status)}">${ativo.status === 'aberto' ? 'Aberto' : 'Encerrado'}</span> · Escopo: <strong>${esc(escTxt)}</strong>`;
      }
    }

    if (ativo) {
      cacheAnaliseAtual = await carregarAnaliseCompletaInventario(ativo.id);
    } else {
      cacheAnaliseAtual = analisarInventarioPorEndereco({});
    }

    if (estadoUI.abaAtual === 'vinculos') {
      await renderPainelVinculos(ativo);
    } else if (estadoUI.abaAtual === 'inventario') {
      await renderPainelInventarioPorEndereco(ativo);
    } else if (estadoUI.abaAtual === 'indicadores') {
      renderPainelIndicadoresEspaciais(ativo);
    }
  }

  function renderConfiguracaoNiveisUI(cfg) {
    const wrapChecks = $('#cfg-niveis-checks');
    const selSep = $('#cfg-niveis-separador');
    const gridInputs = $('#grid-campos-nivel-end');
    if (!wrapChecks || !gridInputs) return;

    const setAtivos = new Set(cfg.niveisAtivos);

    wrapChecks.innerHTML = NIVEIS_HIERARQUIA.map(n => `
      <label class="op-switch-label" style="font-size:13px; padding:4px 8px; border:1px solid #262626; background:#111;">
        <input type="checkbox" data-nivel-cfg="${esc(n.id)}" ${setAtivos.has(n.id) ? 'checked' : ''}>
        <span>${esc(n.label)}</span>
      </label>
    `).join('');

    if (selSep) selSep.value = cfg.separador;

    // Preserva valores atuais se estiver editando
    const valoresAtuais = {};
    NIVEIS_HIERARQUIA.forEach(n => {
      const inp = $(`#end-campo-${n.id}`);
      if (inp) valoresAtuais[n.id] = inp.value;
    });

    gridInputs.innerHTML = NIVEIS_HIERARQUIA
      .filter(n => setAtivos.has(n.id))
      .map(n => `
        <label style="flex: 1 1 130px;">${esc(n.label)}
          <input type="text" id="end-campo-${esc(n.id)}" data-nivel-input="${esc(n.id)}" maxlength="20" placeholder="${esc(n.placeholder)}" value="${esc(valoresAtuais[n.id] || '')}">
        </label>
      `).join('');

    atualizarPreviewCodigoEnderecoUI();
  }

  async function salvarConfigNiveisDaUI() {
    const marcados = $$('input[data-nivel-cfg]:checked').map(c => c.dataset.nivelCfg);
    if (marcados.length === 0) {
      toast('Mantenha ao menos um nível ativo na estrutura de endereçamento.', true);
      const cfgAtual = await obterConfigEstrutura();
      renderConfiguracaoNiveisUI(cfgAtual);
      return;
    }
    const sep = ($('#cfg-niveis-separador') || {}).value || '-';
    const salvo = await salvarConfigEstrutura({ niveisAtivos: marcados, separador: sep });
    renderConfiguracaoNiveisUI(salvo);
    toast('Estrutura de níveis atualizada.');
  }

  function lerCamposFormularioEndereco() {
    const campos = {};
    NIVEIS_HIERARQUIA.forEach(n => {
      const el = $(`#end-campo-${n.id}`);
      campos[n.id] = el ? el.value : '';
    });
    return campos;
  }

  function atualizarPreviewCodigoEnderecoUI() {
    const elPrev = $('#end-preview-codigo');
    if (!elPrev) return;
    const sep = ($('#cfg-niveis-separador') || {}).value || '-';
    const campos = lerCamposFormularioEndereco();
    const codManual = ($('#end-codigo-manual') || {}).value || '';
    const gerado = normalizarCodigoEndereco(codManual) || gerarCodigoEndereco(campos, sep);
    elPrev.textContent = gerado || '(Preencha qualquer nível acima)';
  }

  function limparFormularioEndereco() {
    estadoUI.idEnderecoEditando = null;
    NIVEIS_HIERARQUIA.forEach(n => {
      const el = $(`#end-campo-${n.id}`);
      if (el) el.value = '';
    });
    if ($('#end-codigo-manual')) $('#end-codigo-manual').value = '';
    if ($('#end-descricao')) $('#end-descricao').value = '';
    if ($('#end-status')) $('#end-status').value = 'ativo';
    if ($('#end-form-titulo')) $('#end-form-titulo').textContent = 'Cadastrar Novo Endereço Físico';
    if ($('#btn-end-salvar')) $('#btn-end-salvar').textContent = 'Salvar Endereço';
    if ($('#btn-end-cancelar')) $('#btn-end-cancelar').style.display = 'none';
    atualizarPreviewCodigoEnderecoUI();
  }

  async function submeterFormularioEndereco(e) {
    e.preventDefault();
    try {
      const campos = lerCamposFormularioEndereco();
      const codigo = ($('#end-codigo-manual') || {}).value || '';
      const descricao = ($('#end-descricao') || {}).value || '';
      const status = ($('#end-status') || {}).value || 'ativo';

      const salvo = await salvarEndereco({
        id: estadoUI.idEnderecoEditando,
        ...campos,
        codigo,
        descricao,
        status
      });

      toast(`Endereço "${salvo.codigo}" salvo com sucesso.`);
      limparFormularioEndereco();
      await renderTelaEnderecos();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function popularFiltrosHierarquicosUI() {
    const todos = await listarEnderecos();
    const preencherSelect = (idsSelect, campo, rotuloTodos) => {
      const vals = [...new Set(todos.map(e => e[campo]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
      idsSelect.forEach(selId => {
        const sel = $(selId);
        if (!sel) return;
        const atual = sel.value || 'TODOS';
        sel.innerHTML = `<option value="TODOS">${esc(rotuloTodos)}</option>` +
          vals.map(v => `<option value="${esc(v)}" ${atual === v ? 'selected' : ''}>${esc(v)}</option>`).join('');
      });
    };

    preencherSelect(['#end-filtro-dep', '#esc-filtro-dep'], 'deposito', 'Todos os depósitos');
    preencherSelect(['#end-filtro-setor', '#esc-filtro-setor'], 'setor', 'Todos os setores');
    preencherSelect(['#end-filtro-rua', '#esc-filtro-rua'], 'rua', 'Todas as ruas');
    preencherSelect(['#end-filtro-corredor', '#esc-filtro-corredor'], 'corredor', 'Todos os corredores');
  }

  async function renderTabelaEnderecos() {
    const tbody = $('#tbody-enderecos');
    const info = $('#end-contador-cadastro');
    if (!tbody) return;

    const filtrados = await listarEnderecos({
      deposito: estadoUI.filtroDep,
      setor: estadoUI.filtroSetor,
      rua: estadoUI.filtroRua,
      corredor: estadoUI.filtroCorredor,
      status: estadoUI.filtroStatusEnd,
      busca: estadoUI.buscaEnderecos
    });

    if (info) info.textContent = `${fmtNum(filtrados.length)} endereço(s) exibido(s)`;

    if (filtrados.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;">Nenhum endereço físico encontrado. Cadastre acima ou importe via Excel/CSV.</td></tr>';
      return;
    }

    const ativo = typeof App !== 'undefined' ? await App.obterAtivo() : null;
    const vincs = ativo ? await DB.getAll('vinculosEndereco', 'inventarioId', ativo.id) : [];
    const qtdSkusPorEnd = new Map();
    for (let i = 0; i < vincs.length; i++) {
      const eid = Number(vincs[i].enderecoId);
      qtdSkusPorEnd.set(eid, (qtdSkusPorEnd.get(eid) || 0) + 1);
    }

    tbody.innerHTML = filtrados.slice(0, 300).map(end => {
      const badge = end.status === 'inativo'
        ? '<span class="badge badge-encerrado">Inativo</span>'
        : '<span class="badge badge-aberto" style="border-color:var(--ok); color:var(--ok);">Ativo</span>';
      const qtdSkus = qtdSkusPorEnd.get(end.id) || 0;
      return `
        <tr>
          <td><code><strong>${esc(end.codigo)}</strong></code></td>
          <td>
            <div>${esc(formatarResumoNiveis(end))}</div>
            ${end.descricao ? `<small class="muted">${esc(end.descricao)}</small>` : ''}
          </td>
          <td style="text-align:right">${ativo ? `${fmtNum(qtdSkus)} SKU(s)` : '-'}</td>
          <td style="text-align:center">${badge}</td>
          <td style="text-align:center; white-space:nowrap;">
            <button type="button" class="btn btn-sm" data-end-acao="editar" data-id="${Number(end.id)}">✏️ Editar</button>
            <button type="button" class="btn btn-sm" data-end-acao="ver-esperados" data-id="${Number(end.id)}">📋 Itens</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  async function tratarCliqueTabelaEnderecos(e) {
    const btn = e.target.closest('button[data-end-acao]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const acao = btn.dataset.endAcao;

    if (acao === 'editar') {
      const end = await DB.get('enderecos', id);
      if (!end) return;
      // Garante que eventuais níveis preenchidos neste endereço fiquem visíveis para edição
      const cfg = await obterConfigEstrutura();
      const setAtivos = new Set(cfg.niveisAtivos);
      NIVEIS_HIERARQUIA.forEach(n => { if (end[n.id]) setAtivos.add(n.id); });
      renderConfiguracaoNiveisUI({ ...cfg, niveisAtivos: [...setAtivos] });

      estadoUI.idEnderecoEditando = end.id;
      NIVEIS_HIERARQUIA.forEach(n => {
        const inp = $(`#end-campo-${n.id}`);
        if (inp) inp.value = end[n.id] || '';
      });
      if ($('#end-codigo-manual')) $('#end-codigo-manual').value = end.codigo || '';
      if ($('#end-descricao')) $('#end-descricao').value = end.descricao || '';
      if ($('#end-status')) $('#end-status').value = end.status || 'ativo';
      if ($('#end-form-titulo')) $('#end-form-titulo').textContent = `Editando Endereço: ${end.codigo}`;
      if ($('#btn-end-salvar')) $('#btn-end-salvar').textContent = 'Atualizar Endereço';
      if ($('#btn-end-cancelar')) $('#btn-end-cancelar').style.display = 'inline-block';
      atualizarPreviewCodigoEnderecoUI();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (acao === 'ver-esperados') {
      abrirModalEsperadosEndereco(id);
    }
  }

  /* Importação Excel/CSV via SheetJS */
  async function processarArquivoEnderecosUI(file) {
    const inputImpEnd = $('#input-arquivo-enderecos');
    try {
      const buffer = await file.arrayBuffer();
      if (!buffer || buffer.byteLength === 0) {
        throw new Error('O arquivo selecionado está vazio.');
      }
      const wb = XLSX.read(buffer, { type: 'array', raw: false, cellText: true, codepage: 65001 });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const matriz = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });

      const cfg = await obterConfigEstrutura();
      const { registros, erros } = parseMatrizPlanilhaEnderecos(matriz, cfg.separador);
      if (registros.length === 0) {
        throw new Error(erros.length > 0 ? erros[0].motivo : 'Nenhum endereço válido encontrado na planilha.');
      }

      const ativo = await App.obterAtivo();
      const invId = ativo && ativo.status === 'aberto' ? ativo.id : null;
      const res = await importarRegistrosEnderecos({ registros, inventarioId: invId });

      toast(
        `Importação concluída: ${fmtNum(res.enderecosCriados)} novos endereços (${fmtNum(res.enderecosReaproveitados)} existentes) e ${fmtNum(res.vinculosCriados + res.vinculosAtualizados)} vínculos processados.`
      );
      await renderTelaEnderecos();
    } catch (err) {
      toast('Erro ao importar endereços: ' + err.message, true);
    } finally {
      if (inputImpEnd) inputImpEnd.value = '';
    }
  }

  function baixarModeloEnderecosXlsx() {
    if (typeof XLSX === 'undefined') return;
    const linhas = [
      ['Deposito', 'Setor', 'Rua', 'Corredor', 'Modulo', 'Prateleira', 'Nivel', 'Posicao', 'Codigo_Endereco', 'Descricao_Endereco', 'EAN', 'Codigo_Produto', 'Qtd_Esperada'],
      ['CD01', 'MERCEARIA', '01', 'A', '01', 'P1', '01', '01', '', 'Picking Mercearia', '0789123456789', 'P000001', '20'],
      ['CD01', 'PULMAO', '10', 'B', '04', 'P3', '04', '02', '', 'Pulmão Reserva (2º endereço do mesmo SKU)', '0789123456789', 'P000001', '30'],
      ['CD01', 'BEBIDAS', '02', 'C', '01', 'P1', '01', '01', '', 'Endereço sem produto pré-vinculado', '', '', '']
    ];
    const ws = XLSX.utils.aoa_to_sheet(linhas);
    const range = XLSX.utils.decode_range(ws['!ref']);
    for (let r = range.s.r; r <= range.e.r; r++) {
      for (let c = range.s.c; c <= range.e.c; c++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (ws[ref]) {
          ws[ref].v = sanitizarCelulaExcel(ws[ref].v);
          ws[ref].t = 's';
          ws[ref].z = '@';
        }
      }
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Enderecos_WMS');
    XLSX.writeFile(wb, 'modelo_enderecamento_estoque.xlsx');
  }

  /* Sub-aba 2: Vinculação de Produtos */
  let cacheCatalogadosVinculo = [];

  function linhaAvisoTruncamento(limite, total, colunas) {
    if (total <= limite) return '';
    return `<tr><td colspan="${colunas}" class="muted" style="text-align:center; font-style:italic;">Mostrando ${fmtNum(limite)} de ${fmtNum(total)} registros. Utilize a busca ou filtros para refinar.</td></tr>`;
  }

  function atualizarSugestoesProdutoVinculo(termoBruto = '') {
    const datalist = $('#vinc-produtos-datalist');
    if (!datalist) return;
    const termo = String(termoBruto || '').trim().toLowerCase();
    const LIMITE_SUGESTOES = 50;
    const encontrados = [];
    for (let i = 0; i < cacheCatalogadosVinculo.length; i++) {
      const p = cacheCatalogadosVinculo[i];
      if (!termo || `${p.ean} ${p.codigo} ${p.descricao}`.toLowerCase().includes(termo)) {
        encontrados.push(p);
        if (encontrados.length >= LIMITE_SUGESTOES) break;
      }
    }
    datalist.innerHTML = encontrados.map(p =>
      `<option value="${esc(p.ean)}">${esc(p.codigo)} — ${esc(p.descricao)} (EAN: ${esc(p.ean)} | Est.: ${fmtNum(p.qtdEstoque)})</option>`
    ).join('');
  }

  function resolverEanProdutoVinculo(valorBruto) {
    const texto = String(valorBruto || '').trim();
    if (!texto) return '';
    const eanNorm = normalizarEan(texto);
    const codNorm = normalizarCodigo(texto);
    const termoLower = texto.toLowerCase();

    const porEan = cacheCatalogadosVinculo.find(p => p.ean === eanNorm);
    if (porEan) return porEan.ean;
    const porCod = cacheCatalogadosVinculo.find(p => normalizarCodigo(p.codigo) === codNorm);
    if (porCod) return porCod.ean;
    const parciais = cacheCatalogadosVinculo.filter(p => `${p.ean} ${p.codigo} ${p.descricao}`.toLowerCase().includes(termoLower));
    if (parciais.length === 1) return parciais[0].ean;
    return eanNorm;
  }

  async function renderPainelVinculos(ativoParam) {
    const ativo = ativoParam !== undefined ? ativoParam : (await App.obterAtivo());
    const inpProd = $('#vinc-select-produto');
    const datalistProd = $('#vinc-produtos-datalist');
    const selEnd = $('#vinc-select-endereco');
    const tbody = $('#tbody-vinculos-endereco');
    const kpiSemLoc = $('#vinc-badge-sem-loc');
    const kpiMulti = $('#vinc-badge-multi');
    if (!tbody) return;

    const enderecosAtivos = await listarEnderecos({ apenasAtivos: true });
    if (selEnd) {
      const valAtual = selEnd.value;
      selEnd.innerHTML = '<option value="">-- Selecione o endereço físico --</option>' +
        enderecosAtivos.map(e => `<option value="${Number(e.id)}" ${String(e.id) === valAtual ? 'selected' : ''}>${esc(e.codigo)} (${esc(formatarResumoNiveis(e))})</option>`).join('');
    }

    if (!ativo) {
      cacheCatalogadosVinculo = [];
      if (inpProd) inpProd.value = '';
      if (datalistProd) datalistProd.innerHTML = '';
      tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;">Selecione ou crie um inventário na tela Início para vincular produtos aos endereços.</td></tr>';
      return;
    }

    const [produtos, vinculos] = await Promise.all([
      DB.getAll('produtos', 'inventarioId', ativo.id),
      DB.getAll('vinculosEndereco', 'inventarioId', ativo.id)
    ]);

    const catalogados = produtos.filter(p => !p.cadastradoNaContagem);
    cacheCatalogadosVinculo = catalogados;
    atualizarSugestoesProdutoVinculo(inpProd ? inpProd.value : '');

    const semLoc = identificarProdutosSemLocalizacao(catalogados, vinculos);
    const contagemPorEan = new Map();
    for (let i = 0; i < vinculos.length; i++) {
      contagemPorEan.set(vinculos[i].ean, (contagemPorEan.get(vinculos[i].ean) || 0) + 1);
    }
    const qtdMulti = [...contagemPorEan.values()].filter(q => q >= 2).length;

    if (kpiSemLoc) kpiSemLoc.textContent = `${fmtNum(semLoc.length)} sem localização`;
    if (kpiMulti) kpiMulti.textContent = `${fmtNum(qtdMulti)} em múltiplos endereços`;

    const termo = estadoUI.buscaVinculos.trim().toLowerCase();
    const mapaProd = new Map(catalogados.map(p => [p.ean, p]));
    const aberto = ativo.status === 'aberto';

    if (estadoUI.modoListaVinculos === 'SEM_LOCALIZACAO') {
      const filtradosSem = semLoc.filter(p => !termo || `${p.codigo} ${p.ean} ${p.descricao}`.toLowerCase().includes(termo));
      if (filtradosSem.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;">🎉 Todos os produtos filtrados possuem localização cadastrada!</td></tr>';
        return;
      }
      tbody.innerHTML = filtradosSem.slice(0, 250).map(p => `
        <tr>
          <td><code>${esc(p.codigo)}</code> <span class="muted">(${esc(p.ean)})</span><br><strong>${esc(p.descricao)}</strong></td>
          <td><span class="badge-status FALTA">Sem localização</span> <small class="muted">Orig.: ${esc(p.localizacao || '-')}</small></td>
          <td style="text-align:right">${fmtNum(p.qtdEstoque)} un</td>
          <td style="text-align:right">-</td>
          <td style="text-align:center">
            ${aberto ? `<button type="button" class="btn btn-sm btn-primary" data-vinc-acao="preencher-sku" data-ean="${esc(p.ean)}">🔗 Vincular</button>` : '<span class="muted">Somente leitura</span>'}
          </td>
        </tr>
      `).join('') + linhaAvisoTruncamento(250, filtradosSem.length, 5);
      return;
    }

    const listaVinc = vinculos.filter(v => {
      if (estadoUI.modoListaVinculos === 'MULTIPLOS' && (contagemPorEan.get(v.ean) || 0) < 2) return false;
      const p = mapaProd.get(v.ean);
      if (termo) {
        const txt = `${v.ean} ${v.codigoProduto} ${v.enderecoCodigo} ${p ? p.descricao : ''}`.toLowerCase();
        if (!txt.includes(termo)) return false;
      }
      return true;
    });

    if (listaVinc.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;">Nenhum vínculo encontrado para este filtro.</td></tr>';
      return;
    }

    tbody.innerHTML = listaVinc.slice(0, 300).map(v => {
      const p = mapaProd.get(v.ean);
      const qtdEnds = contagemPorEan.get(v.ean) || 1;
      const tagMulti = qtdEnds >= 2 ? `<span class="badge-abc B" style="font-size:10px; margin-left:6px;">${qtdEnds} endereços</span>` : '';
      return `
        <tr>
          <td>
            <code>${esc(p ? p.codigo : v.codigoProduto)}</code> <span class="muted">(${esc(v.ean)})</span> ${tagMulti}<br>
            <strong>${esc(p ? p.descricao : v.ean)}</strong>
          </td>
          <td><code><strong>${esc(v.enderecoCodigo)}</strong></code></td>
          <td style="text-align:right">${p ? `${fmtNum(p.qtdEstoque)} un` : '-'}</td>
          <td style="text-align:right">${v.qtdEsperada !== null && v.qtdEsperada !== undefined ? `<strong>${fmtNum(v.qtdEsperada)} un</strong>` : '<span class="muted">Presença / Total</span>'}</td>
          <td style="text-align:center; white-space:nowrap;">
            ${aberto ? `
              <button type="button" class="btn btn-sm" data-vinc-acao="editar-qtd" data-id="${Number(v.id)}" data-qtd="${v.qtdEsperada ?? ''}">✏️ Qtd</button>
              <button type="button" class="btn btn-sm btn-danger" data-vinc-acao="remover" data-id="${Number(v.id)}">✕</button>
            ` : '<span class="muted">Encerrado</span>'}
          </td>
        </tr>
      `;
    }).join('') + linhaAvisoTruncamento(300, listaVinc.length, 5);
  }

  async function submeterVinculoProdutoUI(e) {
    e.preventDefault();
    try {
      const ativo = await App.obterAtivo();
      if (!ativo || ativo.status !== 'aberto') {
        throw new Error('Selecione um inventário aberto para vincular produtos a endereços.');
      }
      const ean = resolverEanProdutoVinculo(($('#vinc-select-produto') || {}).value) || normalizarEan(($('#vinc-ean-direto') || {}).value);
      const enderecoId = Number(($('#vinc-select-endereco') || {}).value);
      const qtdEsp = ($('#vinc-qtd-esperada') || {}).value;

      await vincularProdutoEndereco({
        inventarioId: ativo.id,
        ean,
        enderecoId,
        qtdEsperada: qtdEsp,
        atualizarSeExistir: false
      });

      if ($('#vinc-ean-direto')) $('#vinc-ean-direto').value = '';
      if ($('#vinc-qtd-esperada')) $('#vinc-qtd-esperada').value = '';
      toast('Produto vinculado ao endereço com sucesso (dados originais preservados).');
      await renderTelaEnderecos();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function tratarCliqueTabelaVinculos(e) {
    const btn = e.target.closest('button[data-vinc-acao]');
    if (!btn) return;
    const acao = btn.dataset.vincAcao;

    if (acao === 'preencher-sku') {
      const sel = $('#vinc-select-produto');
      const inp = $('#vinc-ean-direto');
      if (sel) sel.value = btn.dataset.ean;
      if (inp) inp.value = btn.dataset.ean;
      if ($('#vinc-select-endereco')) $('#vinc-select-endereco').focus();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (acao === 'editar-qtd') {
      const nova = prompt('Informe a quantidade esperada neste endereço (inteiro >= 0, ou deixe vazio para vínculo sem rateio fixo):', btn.dataset.qtd || '');
      if (nova === null) return;
      try {
        await atualizarVinculoProduto(Number(btn.dataset.id), nova);
        toast('Quantidade esperada no endereço atualizada.');
        await renderTelaEnderecos();
      } catch (err) {
        toast(err.message, true);
      }
    } else if (acao === 'remover') {
      if (!confirm('Remover o vínculo deste produto com este endereço físico? (O cadastro original do produto não será alterado.)')) return;
      await removerVinculoProduto(Number(btn.dataset.id));
      toast('Vínculo removido.');
      await renderTelaEnderecos();
    }
  }

  /* Sub-aba 3: Inventário por Endereço (Escopo Completo ou Parcial + Operação) */
  function lerFiltrosEscopoFormUI() {
    return {
      deposito: ($('#esc-filtro-dep') || {}).value || 'TODOS',
      setor: ($('#esc-filtro-setor') || {}).value || 'TODOS',
      rua: ($('#esc-filtro-rua') || {}).value || 'TODOS',
      corredor: ($('#esc-filtro-corredor') || {}).value || 'TODOS'
    };
  }

  async function atualizarContagemPreviaEscopoUI() {
    const elInfo = $('#esc-previa-contagem');
    if (!elInfo) return;
    const ativos = await listarEnderecos({ apenasAtivos: true });
    const selecionados = estadoUI.escopoModoForm === 'parcial'
      ? filtrarEnderecosPorCriterio(ativos, { ...lerFiltrosEscopoFormUI(), apenasAtivos: true })
      : ativos;
    elInfo.textContent = `${fmtNum(selecionados.length)} endereço(s) ativo(s) selecionado(s) neste escopo.`;
  }

  async function renderPainelInventarioPorEndereco(ativoParam) {
    const ativo = ativoParam !== undefined ? ativoParam : (await App.obterAtivo());
    await atualizarContagemPreviaEscopoUI();

    const selBase = $('#esc-select-inv-base');
    if (selBase) {
      const todosInvs = (await DB.getAll('inventarios')).sort((a, b) => b.id - a.id);
      selBase.innerHTML = '<option value="">-- Criar sem clonar catálogo (importar depois) --</option>' +
        todosInvs.map(i => `<option value="${Number(i.id)}" ${ativo && ativo.id === i.id ? 'selected' : ''}>Clonar catálogo e vínculos de: ${esc(i.nome)}</option>`).join('');
    }

    const tbody = $('#tbody-escopo-operacional');
    if (!tbody) return;

    if (!ativo) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center;">Crie um novo inventário por endereço acima ou selecione um inventário na tela Início.</td></tr>';
      return;
    }

    const lista = (cacheAnaliseAtual ? cacheAnaliseAtual.analiseEnderecos : []).filter(a => a.pertenceEscopo);
    if (lista.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center;">Nenhum endereço cadastrado para este inventário. Cadastre endereços na primeira aba.</td></tr>';
      return;
    }

    const invAberto = ativo.status === 'aberto';
    tbody.innerHTML = lista.slice(0, 300).map(a => {
      const badgeStatus = a.concluido
        ? '<span class="badge-status OK">Concluído ✓</span>'
        : (a.statusOperacional === 'em_contagem'
          ? '<span class="badge-status SOBRA">Em contagem</span>'
          : '<span class="badge-status NAO_CONTADO">Pendente</span>');

      return `
        <tr>
          <td>
            <code><strong>${esc(a.codigo)}</strong></code><br>
            <small class="muted">${esc(a.resumoNiveis)}</small>
          </td>
          <td style="text-align:center">${badgeStatus}</td>
          <td style="text-align:right">${fmtNum(a.skusEsperadosConferidos)} / ${fmtNum(a.skusEsperados)} SKUs (${a.progressoSkusPct}%)</td>
          <td style="text-align:right">${fmtNum(a.unidadesContadas)} un</td>
          <td style="text-align:right">${a.skusNaoPrevistos > 0 ? `<span style="color:var(--warn); font-weight:700;">${fmtNum(a.skusNaoPrevistos)} não previsto(s)</span>` : '<span class="muted">0</span>'}</td>
          <td style="text-align:center; white-space:nowrap;">
            <button type="button" class="btn btn-sm" data-esc-acao="ver-esperados" data-id="${Number(a.enderecoId)}">📋 Esperados</button>
            ${invAberto ? `
              <button type="button" class="btn btn-sm btn-primary" data-esc-acao="contar" data-id="${Number(a.enderecoId)}">🔫 Contar</button>
              ${a.concluido
                ? `<button type="button" class="btn btn-sm" data-esc-acao="reabrir" data-id="${Number(a.enderecoId)}">↩ Reabrir</button>`
                : `<button type="button" class="btn btn-sm" data-esc-acao="concluir" data-id="${Number(a.enderecoId)}">✅ Concluir</button>`}
            ` : ''}
          </td>
        </tr>
      `;
    }).join('') + linhaAvisoTruncamento(300, lista.length, 6);
  }

  async function aplicarEscopoNoInventarioAtivoUI() {
    try {
      const ativo = await App.obterAtivo();
      if (!ativo || ativo.status !== 'aberto') {
        throw new Error('Selecione um inventário aberto para definir seu escopo de endereços.');
      }
      const res = await definirEscopoInventarioPorEndereco(ativo.id, {
        modo: estadoUI.escopoModoForm,
        filtros: lerFiltrosEscopoFormUI()
      });
      toast(`Escopo aplicado ao inventário "${ativo.nome}" (${fmtNum(res.enderecosEscopo.length)} endereços).`);
      await renderTelaEnderecos();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function criarNovoInventarioPorEnderecoUI(e) {
    e.preventDefault();
    try {
      const nome = ($('#esc-novo-inv-nome') || {}).value || '';
      const data = ($('#esc-novo-inv-data') || {}).value || '';
      const baseId = Number(($('#esc-select-inv-base') || {}).value) || null;

      const res = await criarInventarioPorEndereco({
        nome,
        data,
        modo: estadoUI.escopoModoForm,
        filtros: lerFiltrosEscopoFormUI(),
        inventarioBaseId: baseId
      });

      if ($('#esc-novo-inv-nome')) $('#esc-novo-inv-nome').value = '';
      toast(`Inventário criado com ${fmtNum(res.qtdEnderecos)} endereço(s) em escopo!`);
      await App.renderInicio();
      await renderTelaEnderecos();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function tratarCliqueTabelaEscopoOperacional(e) {
    const btn = e.target.closest('button[data-esc-acao]');
    if (!btn) return;
    const acao = btn.dataset.escAcao;
    const endId = Number(btn.dataset.id);
    const ativo = await App.obterAtivo();
    if (!ativo) return;

    try {
      if (acao === 'ver-esperados') {
        abrirModalEsperadosEndereco(endId);
      } else if (acao === 'contar') {
        await DB.put('configuracoes', { chave: `pref_end_atual_${ativo.id}`, valor: endId });
        UI.mostrar('contagem');
      } else if (acao === 'concluir') {
        await concluirEnderecoInventario(ativo.id, endId, 'Gestão de Endereços');
        toast('Endereço marcado como concluído (o inventário permanece aberto).');
        await renderTelaEnderecos();
      } else if (acao === 'reabrir') {
        await reabrirEnderecoInventario(ativo.id, endId);
        toast('Endereço reaberto para contagem.');
        await renderTelaEnderecos();
      }
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function abrirModalEsperadosEndereco(enderecoId) {
    const modal = $('#modal-esperados-endereco');
    const titulo = $('#esp-end-titulo');
    const meta = $('#esp-end-meta');
    const tbody = $('#tbody-esp-endereco');
    if (!modal || !tbody) return;

    const end = await DB.get('enderecos', Number(enderecoId));
    if (!end) return;

    titulo.textContent = `Endereço: ${end.codigo}`;
    meta.textContent = formatarResumoNiveis(end) + (end.descricao ? ` — ${end.descricao}` : '');

    const registroAnalise = cacheAnaliseAtual
      ? cacheAnaliseAtual.analiseEnderecos.find(a => a.enderecoId === Number(enderecoId))
      : null;

    if (!registroAnalise || (registroAnalise.itensEsperados.length === 0 && registroAnalise.itensNaoPrevistos.length === 0)) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;">Nenhum produto esperado ou contado neste endereço no inventário atual.</td></tr>';
    } else {
      const linhasEsp = registroAnalise.itensEsperados.map(it => `
        <tr>
          <td><code>${esc(it.codigo)}</code> <span class="muted">(${esc(it.ean)})</span><br><strong>${esc(it.descricao)}</strong></td>
          <td style="text-align:right">${it.qtdEsperada !== null ? fmtNum(it.qtdEsperada) : '<span class="muted">Multi</span>'}</td>
          <td style="text-align:right"><strong>${fmtNum(it.qtdContada)}</strong></td>
          <td style="text-align:right">${it.qtdEsperada !== null ? (it.difQtd > 0 ? `+${fmtNum(it.difQtd)}` : fmtNum(it.difQtd)) : '-'}</td>
          <td style="text-align:center"><span class="badge-status ${esc(it.status === 'MULTI_SEM_SALDO' ? 'NAO_CONTADO' : it.status)}">${esc(it.status)}</span></td>
        </tr>
      `);
      const linhasNP = registroAnalise.itensNaoPrevistos.map(np => `
        <tr>
          <td><code>${esc(np.codigo)}</code> <span class="muted">(${esc(np.ean)})</span><br><strong>${esc(np.descricao)}</strong></td>
          <td style="text-align:right">0 (Não previsto)</td>
          <td style="text-align:right"><strong>+${fmtNum(np.qtdEncontrada)}</strong></td>
          <td style="text-align:right">+${fmtNum(np.qtdEncontrada)}</td>
          <td style="text-align:center"><span class="badge-status FALTA">${np.motivo === 'ENDERECO_INCORRETO' ? `Local Incorreto (Orig.: ${esc(np.enderecosCadastradosCodigos.join(', '))})` : 'Não Previsto'}</span></td>
        </tr>
      `);
      tbody.innerHTML = [...linhasEsp, ...linhasNP].join('');
    }

    modal.classList.add('aberto');
  }

  /* Sub-aba 4: Indicadores e Ranking de Impacto por Endereço */
  function renderPainelIndicadoresEspaciais() {
    if (!cacheAnaliseAtual) return;
    const ind = cacheAnaliseAtual.indicadores;

    const setTxt = (sel, txt) => { const el = $(sel); if (el) el.textContent = txt; };

    setTxt('#end-kpi-pct', `${ind.percentualEnderecosInventariados.toFixed(1).replace('.', ',')}%`);
    setTxt('#end-kpi-pct-sub', `${fmtNum(ind.enderecosInventariados)} inventariados (${fmtNum(ind.enderecosConcluidos)} concluídos) de ${fmtNum(ind.totalEnderecosEscopo)}`);

    setTxt('#end-kpi-div', fmtNum(ind.qtdEnderecosComDivergencia));
    setTxt('#end-kpi-div-sub', `${fmtNum(ind.qtdEnderecosComNaoPrevistos)} endereço(s) c/ itens não previstos`);

    setTxt('#end-kpi-semloc', fmtNum(ind.qtdProdutosSemLocalizacao));
    setTxt('#end-kpi-semloc-sub', `${fmtNum(ind.qtdProdutosMultiplosEnderecos)} SKU(s) em múltiplos endereços`);

    setTxt('#end-kpi-incorretos', fmtNum(ind.qtdProdutosEnderecoIncorreto));
    setTxt('#end-kpi-incorretos-sub', `${fmtNum(ind.qtdMovimentacoesEntrePosicoes)} movimentação(ões) entre posições`);

    setTxt('#end-kpi-impacto', fmtMoeda(ind.impactoFinanceiroEnderecosAbs));

    renderGraficoRankingEnderecos(cacheAnaliseAtual.rankingEnderecosImpacto);
    renderTabelaAuditoriaEspacial();
  }

  function renderGraficoRankingEnderecos(ranking = []) {
    const el = $('#end-chart-ranking-impacto');
    if (!el) return;

    if (!ranking || ranking.length === 0) {
      el.innerHTML = '<div class="dash-chart-empty">Nenhuma divergência financeira registrada nos endereços do inventário atual.</div>';
      return;
    }

    const maxVal = Math.max(...ranking.map(r => r.impactoFinanceiroAbs), 1);
    el.innerHTML = `<div class="dash-rank-lista">${ranking.map((r, idx) => {
      const pct = r.impactoFinanceiroAbs > 0 ? Math.max(4, (r.impactoFinanceiroAbs / maxVal) * 100) : 8;
      const cls = r.saldoFinanceiroLiquido < 0 ? 'dash-rank-bar-falta' : 'dash-rank-bar-sobra';
      return `
        <div class="dash-rank-item" title="${esc(r.codigo)} — ${esc(r.resumoNiveis)} (${fmtNum(r.qtdDivergencias)} divergências)">
          <div class="dash-rank-info">
            <span class="dash-rank-cod">${idx + 1}.</span>
            <code><strong>${esc(r.codigo)}</strong></code>
            <span class="muted" style="margin-left:6px; font-size:11px;">(${fmtNum(r.qtdDivergencias)} div.)</span>
          </div>
          <div class="dash-rank-track">
            <div class="${cls}" style="width:${pct.toFixed(1)}%"></div>
          </div>
          <div class="dash-rank-val">${fmtMoeda(r.impactoFinanceiroAbs)}</div>
        </div>
      `;
    }).join('')}</div>`;
  }

  function renderTabelaAuditoriaEspacial() {
    const thead = $('#thead-end-auditoria');
    const tbody = $('#tbody-end-auditoria');
    if (!thead || !tbody || !cacheAnaliseAtual) return;

    const modo = estadoUI.filtroAuditoria;

    if (modo === 'INCORRETOS') {
      thead.innerHTML = `
        <tr>
          <th>Produto (SKU / EAN)</th>
          <th>Endereço Encontrado</th>
          <th>Endereço(s) Cadastrado(s)</th>
          <th style="text-align:right">Qtd Encontrada</th>
          <th style="text-align:right">Valor Movimentado</th>
          <th>Diagnóstico Posicional</th>
        </tr>
      `;
      const lista = cacheAnaliseAtual.produtosEnderecoIncorreto;
      const mapaMov = new Map(cacheAnaliseAtual.movimentacoesEntrePosicoes.map(m => [m.ean, m]));
      if (lista.length === 0 && cacheAnaliseAtual.movimentacoesEntrePosicoes.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center;">Nenhum produto encontrado em endereço incorreto ou movimentado entre posições.</td></tr>';
        return;
      }

      const linhasIncorretos = lista.map(it => {
        const mov = mapaMov.get(it.ean);
        return `
          <tr>
            <td><code>${esc(it.codigo)}</code> <span class="muted">(${esc(it.ean)})</span><br><strong>${esc(it.descricao)}</strong></td>
            <td><code><strong style="color:var(--err);">${esc(it.enderecoEncontradoCodigo)}</strong></code></td>
            <td><code>${esc(it.enderecosCadastradosCodigos.join(', '))}</code></td>
            <td style="text-align:right">+${fmtNum(it.qtdEncontrada)} un</td>
            <td style="text-align:right">${fmtMoeda(it.valorImpacto)}</td>
            <td>${mov ? `<span class="badge-status FALTA">Movimentado de ${esc(mov.origensComFalta.join(', '))}</span>` : '<span class="badge-status SOBRA">Fora do endereço cadastrado</span>'}</td>
          </tr>
        `;
      });

      // Inclui também movimentações internas entre dois endereços válidos do mesmo SKU
      const eansJaListados = new Set(lista.map(i => i.ean));
      const linhasMovInterna = cacheAnaliseAtual.movimentacoesEntrePosicoes
        .filter(m => !eansJaListados.has(m.ean))
        .map(m => `
          <tr>
            <td><code>${esc(m.codigo)}</code> <span class="muted">(${esc(m.ean)})</span><br><strong>${esc(m.descricao)}</strong></td>
            <td><code>${esc(m.destinosComExcesso.join(', '))}</code></td>
            <td><code>${esc(m.origensComFalta.join(', '))}</code></td>
            <td style="text-align:right">${fmtNum(m.unidadesMovimentadas)} un</td>
            <td style="text-align:right">-</td>
            <td><span class="badge-status SOBRA">Transferência entre posições do SKU</span></td>
          </tr>
        `);

      tbody.innerHTML = [...linhasIncorretos, ...linhasMovInterna].join('');
      return;
    }

    if (modo === 'SEM_LOCALIZACAO') {
      thead.innerHTML = `
        <tr>
          <th>Código</th>
          <th>EAN</th>
          <th>Descrição</th>
          <th style="text-align:right">Estoque Cadastro</th>
          <th>Localização Legada</th>
        </tr>
      `;
      const lista = cacheAnaliseAtual.produtosSemLocalizacao;
      if (lista.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;">Nenhum produto sem localização cadastrada.</td></tr>';
        return;
      }
      tbody.innerHTML = lista.slice(0, 200).map(p => `
        <tr>
          <td><code>${esc(p.codigo)}</code></td>
          <td><code>${esc(p.ean)}</code></td>
          <td><strong>${esc(p.descricao)}</strong></td>
          <td style="text-align:right">${fmtNum(p.qtdEstoque)} un</td>
          <td>${esc(p.localizacao || '-')}</td>
        </tr>
      `).join('') + linhaAvisoTruncamento(200, lista.length, 5);
      return;
    }

    // Visão por Endereço (DIVERGENTES | NAO_PREVISTOS | TODOS)
    thead.innerHTML = `
      <tr>
        <th>Endereço</th>
        <th>Hierarquia</th>
        <th style="text-align:center">Situação</th>
        <th style="text-align:right">SKUs Esperados</th>
        <th style="text-align:right">Não Previstos</th>
        <th style="text-align:right">Divergências</th>
        <th style="text-align:right">Impacto |R$|</th>
      </tr>
    `;

    const listaEnd = cacheAnaliseAtual.analiseEnderecos.filter(a => {
      if (modo === 'DIVERGENTES') return a.possuiDivergencia;
      if (modo === 'NAO_PREVISTOS') return a.skusNaoPrevistos > 0;
      return true;
    });

    if (listaEnd.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center;">Nenhum endereço encontrado para este critério de auditoria.</td></tr>';
      return;
    }

    tbody.innerHTML = listaEnd.slice(0, 250).map(a => `
      <tr>
        <td><code><strong>${esc(a.codigo)}</strong></code></td>
        <td><small>${esc(a.resumoNiveis)}</small></td>
        <td style="text-align:center">${a.concluido ? '<span class="badge-status OK">Concluído</span>' : (a.inventariado ? '<span class="badge-status SOBRA">Em contagem</span>' : '<span class="badge-status NAO_CONTADO">Pendente</span>')}</td>
        <td style="text-align:right">${fmtNum(a.skusEsperadosConferidos)} / ${fmtNum(a.skusEsperados)}</td>
        <td style="text-align:right">${a.skusNaoPrevistos > 0 ? `<strong style="color:var(--warn)">${fmtNum(a.skusNaoPrevistos)}</strong>` : '0'}</td>
        <td style="text-align:right">${a.qtdDivergencias > 0 ? `<strong style="color:var(--err)">${fmtNum(a.qtdDivergencias)}</strong>` : '0'}</td>
        <td style="text-align:right"><strong>${fmtMoeda(a.impactoFinanceiroAbs)}</strong></td>
      </tr>
    `).join('') + linhaAvisoTruncamento(250, listaEnd.length, 7);
  }

  return {
    NIVEIS_HIERARQUIA,
    inicializar,
    aoAbrirTela,
    normalizarParteEndereco,
    normalizarCodigoEndereco,
    normalizarConfigEstrutura,
    gerarCodigoEndereco,
    montarChaveEstrutura,
    formatarResumoNiveis,
    compararEnderecosSequencial,
    filtrarEnderecosPorCriterio,
    obterConfigEstrutura,
    salvarConfigEstrutura,
    listarEnderecos,
    salvarEndereco,
    vincularProdutoEndereco,
    atualizarVinculoProduto,
    removerVinculoProduto,
    identificarProdutosSemLocalizacao,
    parseMatrizPlanilhaEnderecos,
    importarRegistrosEnderecos,
    definirEscopoInventarioPorEndereco,
    criarInventarioPorEndereco,
    concluirEnderecoInventario,
    reabrirEnderecoInventario,
    listarEnderecosOperacionaisInventario,
    resolverLeituraEtiquetaEndereco,
    analisarInventarioPorEndereco,
    carregarAnaliseCompletaInventario,
    popularDemonstracaoEnderecos
  };
})();

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    Enderecos.inicializar();
    UI.aoMudarTela((tela) => {
      if (tela === 'enderecos') {
        Enderecos.aoAbrirTela();
      }
    });
  });
}

if (typeof module !== 'undefined') {
  module.exports = Enderecos;
}
