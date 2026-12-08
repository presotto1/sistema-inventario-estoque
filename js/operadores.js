/* Módulo de Operadores, Rastreabilidade de Contagens e Análise Gerencial. Expõe o objeto global Operadores. */
const Operadores = (() => {
  const _UI = typeof UI !== 'undefined' ? UI : require('./ui.js');
  const _Analise = () => (typeof Analise !== 'undefined' ? Analise : require('./analise.js'));
  const _DB = (dbRef) => dbRef || (typeof DB !== 'undefined' ? DB : null);

  const { $, $$, esc, toast, fmtNum, fmtMoeda, formatarData, debounce, arredondarCentavos } = _UI;

  const CHAVE_CFG_CONTROLE = 'cfg_exigir_operador';
  const CHAVE_PREF_OPERADOR_ID = 'pref_operador_id';
  const ITENS_PAG_HISTORICO = 50;

  let abaAtual = 'cadastro';
  let idEditando = null;
  let paginaHistorico = 1;
  let cacheHistoricoFiltrado = [];
  let eventosLigados = false;

  /* ------------------------------------------------------------------
     1. Normalizadores e Validações de Domínio
     ------------------------------------------------------------------ */
  function normalizarCodigoOperador(valor) {
    return String(valor ?? '')
      .replace(/[\u0000-\u001F\u007F-\u009F]+/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .toUpperCase();
  }

  function normalizarNomeOperador(valor) {
    return String(valor ?? '')
      .replace(/[\u0000-\u001F\u007F-\u009F]+/g, '')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function formatarIdentificacaoOperador(op) {
    if (!op) return '(Sem identificação)';
    const cod = String(op.codigo || op.operadorCodigo || '').trim();
    const nome = String(op.nome || op.operadorNome || '').trim();
    if (cod && nome) return `${cod} — ${nome}`;
    return nome || cod || '(Sem identificação)';
  }

  /* Verifica se o controle obrigatório de operadores está habilitado (padrão: true) */
  async function obterControleOperadoresAtivo(dbRef) {
    const db = _DB(dbRef);
    if (!db) return true;
    const cfg = await db.get('configuracoes', CHAVE_CFG_CONTROLE);
    if (!cfg || cfg.valor === undefined) return true;
    return Boolean(cfg.valor);
  }

  async function definirControleOperadoresAtivo(ativo, dbRef) {
    const db = _DB(dbRef);
    const bool = Boolean(ativo);
    await db.put('configuracoes', { chave: CHAVE_CFG_CONTROLE, valor: bool });
    return bool;
  }

  async function obterOperadorPreferidoId(dbRef) {
    const db = _DB(dbRef);
    if (!db) return null;
    const cfg = await db.get('configuracoes', CHAVE_PREF_OPERADOR_ID);
    if (!cfg || !cfg.valor) return null;
    const op = await db.get('operadores', Number(cfg.valor));
    if (!op || op.status !== 'ativo') return null;
    return op.id;
  }

  async function definirOperadorPreferidoId(id, dbRef) {
    const db = _DB(dbRef);
    if (!db) return;
    if (!id) {
      await db.delete('configuracoes', CHAVE_PREF_OPERADOR_ID);
    } else {
      await db.put('configuracoes', { chave: CHAVE_PREF_OPERADOR_ID, valor: Number(id) });
    }
  }

  /* ------------------------------------------------------------------
     2. CRUD de Operadores (Sem Exclusão Destrutiva — Preserva Histórico)
     ------------------------------------------------------------------ */
  async function listarOperadores({ apenasAtivos = false, busca = '' } = {}, dbRef) {
    const db = _DB(dbRef);
    const todos = await db.getAll('operadores');
    const termo = String(busca ?? '').trim().toLowerCase();

    return todos
      .filter(op => {
        if (apenasAtivos && op.status !== 'ativo') return false;
        if (termo) {
          const alvo = `${op.codigo} ${op.nome}`.toLowerCase();
          if (!alvo.includes(termo)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'ativo' ? -1 : 1;
        return String(a.nome).localeCompare(String(b.nome));
      });
  }

  async function salvarOperador({ id = null, codigo, nome, status = 'ativo' }, dbRef) {
    const db = _DB(dbRef);
    const codNorm = normalizarCodigoOperador(codigo);
    const nomeNorm = normalizarNomeOperador(nome);
    const statusNorm = status === 'inativo' ? 'inativo' : 'ativo';

    if (!codNorm) {
      throw new Error('Informe o código ou matrícula de identificação do operador.');
    }
    if (codNorm.length > 24) {
      throw new Error('O código do operador deve ter no máximo 24 caracteres.');
    }
    if (!nomeNorm) {
      throw new Error('Informe o nome completo ou identificação do operador.');
    }
    if (nomeNorm.length > 60) {
      throw new Error('O nome do operador deve ter no máximo 60 caracteres.');
    }

    const existentes = await db.getAll('operadores');
    const idNum = id !== null && id !== undefined && id !== '' ? Number(id) : null;

    for (let i = 0; i < existentes.length; i++) {
      const outro = existentes[i];
      if (idNum !== null && outro.id === idNum) continue;
      if (normalizarCodigoOperador(outro.codigo) === codNorm) {
        throw new Error(`Já existe um operador cadastrado com o código "${codNorm}" (${outro.nome}).`);
      }
    }

    const agora = new Date().toISOString();

    if (idNum !== null) {
      const atual = await db.get('operadores', idNum);
      if (!atual) {
        throw new Error('Operador não encontrado para edição.');
      }
      const atualizado = {
        ...atual,
        codigo: codNorm,
        nome: nomeNorm,
        status: statusNorm,
        atualizadoEm: agora
      };
      await db.put('operadores', atualizado);

      // Se desativado, remove da preferência ativa de contagem (preservando todo o histórico passado)
      if (statusNorm === 'inativo') {
        const prefId = await obterOperadorPreferidoId(db);
        if (prefId === idNum) {
          await definirOperadorPreferidoId(null, db);
        }
      }
      return atualizado;
    }

    const novo = {
      codigo: codNorm,
      nome: nomeNorm,
      status: statusNorm,
      criadoEm: agora,
      atualizadoEm: agora
    };
    const novoId = await db.add('operadores', novo);
    return { ...novo, id: novoId };
  }

  async function alterarSituacaoOperador(id, novoStatus, dbRef) {
    const db = _DB(dbRef);
    const idNum = Number(id);
    const atual = await db.get('operadores', idNum);
    if (!atual) {
      throw new Error('Operador não encontrado.');
    }
    return salvarOperador({
      id: idNum,
      codigo: atual.codigo,
      nome: atual.nome,
      status: novoStatus === 'inativo' ? 'inativo' : 'ativo'
    }, db);
  }

  /* Valida e resolve o operador responsável antes de qualquer registro de contagem */
  async function resolverOperadorParaLancamento({ operadorId = null, identificacaoLivre = '' } = {}, dbRef) {
    const db = _DB(dbRef);
    const controleAtivo = await obterControleOperadoresAtivo(db);

    if (operadorId !== null && operadorId !== undefined && operadorId !== '') {
      const op = await db.get('operadores', Number(operadorId));
      if (!op) {
        throw new Error('O operador selecionado não existe no cadastro.');
      }
      if (op.status !== 'ativo') {
        throw new Error(`O operador "${op.codigo} — ${op.nome}" está INATIVO e não pode registrar novas contagens.`);
      }
      return {
        operadorId: op.id,
        operadorCodigo: op.codigo,
        operadorNome: op.nome,
        operadorExibicao: formatarIdentificacaoOperador(op),
        legadoSemVinculo: false
      };
    }

    if (controleAtivo) {
      throw new Error('Controle de operadores habilitado: selecione um operador ativo antes de registrar a contagem.');
    }

    // Controle estrito desabilitado: permite lançamento com identificação informada sem vincular a operador inexistente
    const txt = normalizarNomeOperador(identificacaoLivre) || '(Sem identificação)';
    return {
      operadorId: null,
      operadorCodigo: '',
      operadorNome: txt,
      operadorExibicao: txt,
      legadoSemVinculo: true
    };
  }

  /* ------------------------------------------------------------------
     3. Rastreabilidade e Trilha de Auditoria Imutável (Store logs)
     ------------------------------------------------------------------ */
  function montarEventoAuditoria(dados) {
    return {
      inventarioId: Number(dados.inventarioId),
      inventarioNome: String(dados.inventarioNome || ''),
      tipoEvento: String(dados.tipoEvento || 'CONTAGEM_INICIAL'),
      bipagemId: dados.bipagemId ?? null,
      ean: String(dados.ean || ''),
      codigo: String(dados.codigo || '-'),
      descricao: String(dados.descricao || ''),
      local: String(dados.local || '-'),
      operadorId: dados.operadorId ?? null,
      operadorCodigo: String(dados.operadorCodigo || ''),
      operadorNome: String(dados.operadorNome || ''),
      operadorExibicao: String(dados.operadorExibicao || '(Sem identificação)'),
      qtdLancamentoAnterior: dados.qtdLancamentoAnterior !== undefined ? dados.qtdLancamentoAnterior : null,
      qtdLancamentoNovo: Number(dados.qtdLancamentoNovo ?? 0),
      saldoProdutoAnterior: Number(dados.saldoProdutoAnterior ?? 0),
      saldoProdutoNovo: Number(dados.saldoProdutoNovo ?? 0),
      observacao: String(dados.observacao || ''),
      dataHora: dados.dataHora || new Date().toISOString()
    };
  }

  async function registrarEventoAuditoria(dados, dbRef) {
    const db = _DB(dbRef);
    const registro = montarEventoAuditoria(dados);
    const id = await db.add('logs', registro);
    return { ...registro, id };
  }

  /* Consolida logs auditados + bipagens legadas (sem logs) sem atribuir a operadores inexistentes */
  function consolidarHistoricoOperacoes(logs = [], bipagens = [], mapaInventarios = new Map()) {
    const logsReais = logs.filter(l => !l.teste && l.tipoEvento);
    const bipagensComLog = new Set();
    const inventariosComLoteLog = new Set();

    for (let i = 0; i < logsReais.length; i++) {
      const l = logsReais[i];
      if (l.bipagemId !== null && l.bipagemId !== undefined) {
        bipagensComLog.add(l.bipagemId);
      }
      if (l.tipoEvento === 'SIMULACAO_LOTE') {
        inventariosComLoteLog.add(l.inventarioId);
      }
    }

    const historico = logsReais.map(l => ({
      ...l,
      inventarioNome: l.inventarioNome || (mapaInventarios.get(l.inventarioId)?.nome || `Inventário #${l.inventarioId}`)
    }));

    // Compatibilidade com inventários já criados (v1) que possuíam apenas registros em bipagens
    for (let i = 0; i < bipagens.length; i++) {
      const b = bipagens[i];
      if (bipagensComLog.has(b.id)) continue;
      if (inventariosComLoteLog.has(b.inventarioId) && !b.operadorCodigo) continue;

      const invMeta = mapaInventarios.get(b.inventarioId);
      const opExib = b.operadorCodigo
        ? formatarIdentificacaoOperador({ codigo: b.operadorCodigo, nome: b.operadorNome || b.operador })
        : String(b.operador || '(Sem identificação)');

      historico.push({
        id: `leg_${b.id}`,
        inventarioId: b.inventarioId,
        inventarioNome: invMeta?.nome || `Inventário #${b.inventarioId}`,
        inventarioData: invMeta?.data || '',
        tipoEvento: b.tipoLancamento === 'RECONTAGEM' ? 'RECONTAGEM' : 'REGISTRO_LEGADO',
        bipagemId: b.id,
        ean: String(b.ean || ''),
        codigo: String(b.codigo || '-'),
        descricao: String(b.descricao || ''),
        local: String(b.local || '-'),
        operadorId: b.operadorId ?? null,
        operadorCodigo: String(b.operadorCodigo || ''),
        operadorNome: String(b.operadorNome || b.operador || '(Sem identificação)'),
        operadorExibicao: opExib,
        qtdLancamentoAnterior: b.qtdAcumuladaAntes !== undefined ? null : null,
        qtdLancamentoNovo: Number(b.quantidade) || 0,
        saldoProdutoAnterior: b.qtdAcumuladaAntes !== undefined ? Number(b.qtdAcumuladaAntes) : 0,
        saldoProdutoNovo: b.qtdAcumuladaDepois !== undefined ? Number(b.qtdAcumuladaDepois) : (Number(b.quantidade) || 0),
        observacao: b.operadorCodigo ? '' : 'Registro anterior sem vínculo cadastral de operador',
        dataHora: b.dataHora || ''
      });
    }

    historico.sort((a, b) => String(b.dataHora || '').localeCompare(String(a.dataHora || '')) || String(b.id).localeCompare(String(a.id)));
    return historico;
  }

  /* Filtra histórico consolidado por inventário, operador, período, tipo e produto */
  function filtrarHistorico(historico, {
    inventarioId = 'TODOS',
    chaveOperador = 'TODOS',
    dataDe = '',
    dataAte = '',
    tipoEvento = 'TODOS',
    termoProduto = ''
  } = {}) {
    const AnaliseMod = _Analise();
    const termo = String(termoProduto ?? '').trim().toLowerCase();

    return historico.filter(h => {
      if (inventarioId !== 'TODOS' && String(h.inventarioId) !== String(inventarioId)) {
        return false;
      }

      if (chaveOperador !== 'TODOS') {
        const chaveItem = obterChaveOperadorRegistro(h);
        if (chaveItem !== chaveOperador) return false;
      }

      if (tipoEvento !== 'TODOS') {
        if (tipoEvento === 'CONTAGENS') {
          if (!['CONTAGEM_INICIAL', 'CADASTRO_AVULSO', 'REGISTRO_LEGADO'].includes(h.tipoEvento)) return false;
        } else if (h.tipoEvento !== tipoEvento) {
          return false;
        }
      }

      if (dataDe || dataAte) {
        const dt = AnaliseMod.extrairDataIso(h.dataHora) || AnaliseMod.extrairDataIso(h.inventarioData);
        if (!dt) return false;
        if (dataDe && dt < dataDe) return false;
        if (dataAte && dt > dataAte) return false;
      }

      if (termo) {
        const alvo = `${h.ean} ${h.codigo} ${h.descricao} ${h.local}`.toLowerCase();
        if (!alvo.includes(termo)) return false;
      }

      return true;
    });
  }

  function obterChaveOperadorRegistro(reg) {
    const cod = String(reg.operadorCodigo || '').trim().toUpperCase();
    if (cod) return `OP:${cod}`;
    if (reg.operadorId !== null && reg.operadorId !== undefined) return `ID:${reg.operadorId}`;
    const legado = String(reg.operadorExibicao || reg.operador || reg.operadorNome || '(Sem identificação)').trim();
    return `LEGADO:${legado}`;
  }

  /* Consulta completa de quem contou, recontou, alterou ou estornou determinado produto (EAN) */
  async function consultarRastreabilidadeProduto(inventarioId, ean, dbRef) {
    const db = _DB(dbRef);
    const invIdNum = Number(inventarioId);
    const eanStr = String(ean ?? '');

    const inv = await db.get('inventarios', invIdNum);
    const mapaInv = new Map();
    if (inv) mapaInv.set(invIdNum, inv);

    const [logsProduto, bipsProduto, ajustesProduto] = await Promise.all([
      db.getAll('logs', 'inv_ean', [invIdNum, eanStr]),
      db.getAll('bipagens', 'inv_ean', [invIdNum, eanStr]),
      Promise.resolve().then(() => db.getAll('ajustesContagem', 'inv_ean', [invIdNum, eanStr])).catch(() => [])
    ]);

    const calcEfetivo = _Analise().calcularQuantidadesEfetivas(bipsProduto, ajustesProduto);
    const eventos = consolidarHistoricoOperacoes(logsProduto, bipsProduto, mapaInv);

    // Resumo de quem participou das leituras efetivas e ajustes deste SKU
    const resumoPorOperador = new Map();
    const obterResumoOp = (reg) => {
      const chave = obterChaveOperadorRegistro(reg);
      if (resumoPorOperador.has(chave)) return resumoPorOperador.get(chave);
      const exibicao = reg.operadorCodigo
        ? formatarIdentificacaoOperador({ codigo: reg.operadorCodigo, nome: reg.operadorNome || reg.operador })
        : String(reg.operadorExibicao || reg.operador || '(Sem identificação)');
      const novo = {
        chave,
        operadorExibicao: exibicao,
        lancamentos: 0,
        unidadesAtivas: 0,
        unidadesAjustadas: 0
      };
      resumoPorOperador.set(chave, novo);
      return novo;
    };

    for (let i = 0; i < bipsProduto.length; i++) {
      const b = bipsProduto[i];
      const qtd = Number(b.quantidade) || 0;
      if (!Number.isInteger(qtd) || qtd <= 0) continue;
      if (calcEfetivo.idsBipagensEstornadas.has(Number(b.id))) continue;
      const atual = obterResumoOp(b);
      atual.lancamentos += 1;
      atual.unidadesAtivas += qtd;
    }

    for (let i = 0; i < ajustesProduto.length; i++) {
      const aj = ajustesProduto[i];
      if (!aj || aj.tipoEvento !== 'AJUSTE_MANUAL') continue;
      const dif = Number(aj.diferenca) || 0;
      if (!Number.isInteger(dif) || dif === 0) continue;
      const atual = obterResumoOp(aj);
      atual.unidadesAjustadas += dif;
      atual.unidadesAtivas = Math.max(0, atual.unidadesAtivas + dif);
    }

    const qtdRecontagens = eventos.filter(e => e.tipoEvento === 'RECONTAGEM').length;
    const qtdAlteracoes = eventos.filter(e => e.tipoEvento === 'EDICAO_QUANTIDADE' || e.tipoEvento === 'AJUSTE_MANUAL_QUANTIDADE').length;
    const qtdEstornos = eventos.filter(e => e.tipoEvento === 'ESTORNO_LEITURA').length;

    return {
      inventarioId: invIdNum,
      ean: eanStr,
      qtdBipadaBruta: calcEfetivo.brutoPorEan.get(eanStr) || 0,
      qtdEfetiva: calcEfetivo.efetivoPorEan.get(eanStr) || 0,
      eventos,
      operadoresAtivosNoItem: [...resumoPorOperador.values()],
      qtdRecontagens,
      qtdAlteracoes,
      qtdEstornos
    };
  }

  /* ------------------------------------------------------------------
     4. Análise Gerencial por Operador (Itens, Divergências e Valor R$)
     ------------------------------------------------------------------ */
  function calcularAnaliseGerencialOperadores({
    produtos = [],
    bipagens = [],
    ajustes = [],
    operadores = [],
    logs = [],
    dataDe = '',
    dataAte = '',
    dataFallbackInv = '',
    chaveOperadorFiltro = 'TODOS'
  } = {}) {
    const AnaliseMod = _Analise();
    const bipsPeriodo = AnaliseMod.filtrarBipagensPorPeriodo(bipagens, dataDe, dataAte, dataFallbackInv);
    const ajustesPeriodo = AnaliseMod.filtrarBipagensPorPeriodo(ajustes, dataDe, dataAte, dataFallbackInv);
    const calcEfetivo = AnaliseMod.calcularQuantidadesEfetivas(bipsPeriodo, ajustesPeriodo);
    const cruzados = AnaliseMod.cruzarDados(produtos, bipsPeriodo, ajustesPeriodo);

    const itemPorEan = new Map();
    for (let i = 0; i < cruzados.length; i++) {
      itemPorEan.set(cruzados[i].ean, cruzados[i]);
    }

    const opPorCodigo = new Map();
    const opPorId = new Map();
    for (let i = 0; i < operadores.length; i++) {
      const op = operadores[i];
      opPorCodigo.set(normalizarCodigoOperador(op.codigo), op);
      opPorId.set(op.id, op);
    }

    const grupos = new Map();

    function obterOuCriarGrupo(reg) {
      const chave = obterChaveOperadorRegistro(reg);
      if (grupos.has(chave)) return grupos.get(chave);

      let codigo = String(reg.operadorCodigo || '').trim().toUpperCase();
      let nome = String(reg.operadorNome || reg.operador || '').trim();
      let situacao = 'legado';

      const opCad = (codigo && opPorCodigo.get(codigo)) || (reg.operadorId && opPorId.get(reg.operadorId));
      if (opCad) {
        codigo = opCad.codigo;
        nome = opCad.nome;
        situacao = opCad.status === 'inativo' ? 'inativo' : 'ativo';
      } else if (codigo) {
        situacao = 'historico';
      }

      const grupo = {
        chave,
        codigo: codigo || '-',
        nome: nome || '(Sem identificação)',
        exibicao: codigo ? `${codigo} — ${nome}` : (nome || '(Sem identificação)'),
        situacao, // 'ativo' | 'inativo' | 'legado' | 'historico'
        totalLancamentos: 0,
        qtdRecontagens: 0,
        qtdAlteracoes: 0,
        qtdEstornos: 0,
        unidadesContadas: 0,
        eansContados: new Set()
      };
      grupos.set(chave, grupo);
      return grupo;
    }

    // Contabiliza bipagens válidas do período
    const eansVistosNoInventario = new Set();
    const bipsOrdenadas = [...bipsPeriodo].sort((a, b) => String(a.dataHora || '').localeCompare(String(b.dataHora || '')));

    for (let i = 0; i < bipsOrdenadas.length; i++) {
      const b = bipsOrdenadas[i];
      const qtd = Number(b.quantidade);
      if (!Number.isFinite(qtd) || !Number.isInteger(qtd) || qtd <= 0) continue;
      if (calcEfetivo.idsBipagensEstornadas.has(Number(b.id))) continue;

      const g = obterOuCriarGrupo(b);
      g.totalLancamentos += 1;
      g.unidadesContadas += qtd;
      if (b.tipoLancamento === 'RECONTAGEM' || eansVistosNoInventario.has(b.ean)) {
        g.qtdRecontagens += 1;
      }
      eansVistosNoInventario.add(b.ean);
      g.eansContados.add(String(b.ean || ''));
    }

    // Aplica ajustes manuais do período às métricas de unidades/SKUs por operador
    for (let i = 0; i < ajustesPeriodo.length; i++) {
      const aj = ajustesPeriodo[i];
      if (!aj || aj.tipoEvento !== 'AJUSTE_MANUAL') continue;
      const dif = Number(aj.diferenca);
      if (!Number.isFinite(dif) || !Number.isInteger(dif) || dif === 0) continue;
      const g = obterOuCriarGrupo(aj);
      g.unidadesContadas = Math.max(0, g.unidadesContadas + dif);
      g.eansContados.add(String(aj.ean || ''));
    }

    // Contabiliza edições, ajustes manuais e estornos auditados em logs no mesmo período
    const logsPeriodo = AnaliseMod.filtrarBipagensPorPeriodo(
      logs.filter(l => !l.teste && (l.tipoEvento === 'EDICAO_QUANTIDADE' || l.tipoEvento === 'AJUSTE_MANUAL_QUANTIDADE' || l.tipoEvento === 'ESTORNO_LEITURA')),
      dataDe,
      dataAte,
      dataFallbackInv
    );
    for (let i = 0; i < logsPeriodo.length; i++) {
      const l = logsPeriodo[i];
      const g = obterOuCriarGrupo(l);
      if (l.tipoEvento === 'EDICAO_QUANTIDADE' || l.tipoEvento === 'AJUSTE_MANUAL_QUANTIDADE') g.qtdAlteracoes += 1;
      if (l.tipoEvento === 'ESTORNO_LEITURA') g.qtdEstornos += 1;
    }

    // Calcula métricas de SKUs contados e divergências associadas para cada operador
    const lista = [];
    for (const g of grupos.values()) {
      if (chaveOperadorFiltro !== 'TODOS' && g.chave !== chaveOperadorFiltro) continue;

      let qtdDivergencias = 0;
      let valorDivergenciasAbs = 0;
      let saldoDivergenciasVal = 0;

      for (const ean of g.eansContados) {
        const item = itemPorEan.get(ean);
        if (item && item.status !== 'OK') {
          qtdDivergencias += 1;
          valorDivergenciasAbs += Math.abs(item.difValor);
          saldoDivergenciasVal += item.difValor;
        }
      }

      lista.push({
        chave: g.chave,
        codigo: g.codigo,
        nome: g.nome,
        exibicao: g.exibicao,
        situacao: g.situacao,
        skusContados: g.eansContados.size,
        unidadesContadas: g.unidadesContadas,
        totalLancamentos: g.totalLancamentos,
        qtdRecontagens: g.qtdRecontagens,
        qtdAlteracoes: g.qtdAlteracoes,
        qtdEstornos: g.qtdEstornos,
        qtdDivergencias,
        valorDivergenciasAbs: arredondarCentavos(valorDivergenciasAbs),
        saldoDivergenciasVal: arredondarCentavos(saldoDivergenciasVal)
      });
    }

    lista.sort((a, b) => (b.unidadesContadas - a.unidadesContadas) || (b.skusContados - a.skusContados) || a.exibicao.localeCompare(b.exibicao));
    return lista;
  }

  /* ------------------------------------------------------------------
     5. Controlador de Interface (Tela Operadores & Modais de Auditoria)
     ------------------------------------------------------------------ */
  function inicializar() {
    if (eventosLigados || typeof document === 'undefined') return;
    ligarEventosUI();
    eventosLigados = true;
  }

  function alternarSubAba(aba) {
    abaAtual = aba;
    $$('.op-tab-btn').forEach(b => b.classList.toggle('ativo', b.dataset.opTab === aba));
    $$('.op-painel').forEach(p => p.classList.toggle('ativo', p.id === `op-painel-${aba}`));
    if (aba === 'cadastro') renderTabelaOperadores();
    else if (aba === 'gerencial') renderAnaliseGerencial();
    else if (aba === 'historico') renderPainelHistorico();
  }

  function ligarEventosUI() {
    const sec = $('#tela-operadores');
    if (!sec) return;

    // Navegação entre as 3 sub-abas (Cadastro | Análise Gerencial | Histórico de Rastreabilidade)
    $$('.op-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => alternarSubAba(btn.dataset.opTab));
    });

    // Toggle de controle obrigatório de operadores
    const chkControle = $('#chk-exigir-operador');
    if (chkControle) {
      chkControle.addEventListener('change', async () => {
        await definirControleOperadoresAtivo(chkControle.checked);
        toast(chkControle.checked
          ? 'Controle habilitado: contagens exigem operador ativo selecionado.'
          : 'Controle flexibilizado: contagens permitem registro sem operador cadastrado.');
      });
    }

    // Formulário de Cadastro / Edição de Operador
    const formOp = $('#form-operador');
    if (formOp) {
      formOp.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const salvo = await salvarOperador({
            id: idEditando,
            codigo: $('#op-codigo').value,
            nome: $('#op-nome').value,
            status: $('#op-status').value
          });
          const eraEdicao = idEditando !== null;
          limparFormularioOperador();
          toast(eraEdicao
            ? `Operador "${salvo.codigo} — ${salvo.nome}" atualizado.`
            : `Operador "${salvo.codigo} — ${salvo.nome}" cadastrado com sucesso.`);
          await renderTabelaOperadores();
        } catch (err) {
          toast(err.message, true);
        }
      });
    }

    const btnCancelarEdicao = $('#btn-op-cancelar');
    if (btnCancelarEdicao) {
      btnCancelarEdicao.addEventListener('click', limparFormularioOperador);
    }

    const inputBuscaOp = $('#op-busca-cadastro');
    if (inputBuscaOp) {
      inputBuscaOp.addEventListener('input', debounce(renderTabelaOperadores, 150));
    }

    // Ações na tabela de operadores (Editar / Ativar / Desativar)
    const tbodyOp = $('#tbody-operadores');
    if (tbodyOp) {
      tbodyOp.addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-op-acao]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        const acao = btn.dataset.opAcao;
        if (acao === 'editar') {
          const op = await DB.get('operadores', id);
          if (!op) return;
          idEditando = op.id;
          $('#op-codigo').value = op.codigo;
          $('#op-nome').value = op.nome;
          $('#op-status').value = op.status;
          $('#op-form-titulo').textContent = `Editando Operador: ${op.codigo}`;
          $('#btn-op-salvar').textContent = 'Salvar Alterações';
          $('#btn-op-cancelar').style.display = 'inline-block';
          $('#op-nome').focus();
        } else if (acao === 'alternar-status') {
          const op = await DB.get('operadores', id);
          if (!op) return;
          const novoSt = op.status === 'ativo' ? 'inativo' : 'ativo';
          await alterarSituacaoOperador(id, novoSt);
          toast(novoSt === 'inativo'
            ? `Operador "${op.codigo}" desativado. Todo o histórico de contagens foi preservado.`
            : `Operador "${op.codigo}" reativado para novas contagens.`);
          await renderTabelaOperadores();
        }
      });
    }

    // Filtros da Análise Gerencial
    ['#ger-filtro-inv', '#ger-filtro-op', '#ger-filtro-de', '#ger-filtro-ate'].forEach(sel => {
      const el = $(sel);
      if (el) el.addEventListener('change', () => renderAnaliseGerencial());
    });

    // Filtros do Histórico de Rastreabilidade
    ['#hist-filtro-inv', '#hist-filtro-op', '#hist-filtro-tipo', '#hist-filtro-de', '#hist-filtro-ate'].forEach(sel => {
      const el = $(sel);
      if (el) el.addEventListener('change', () => { paginaHistorico = 1; renderPainelHistorico(); });
    });
    const histBusca = $('#hist-filtro-produto');
    if (histBusca) {
      histBusca.addEventListener('input', debounce(() => { paginaHistorico = 1; renderPainelHistorico(); }, 160));
    }

    const btnHistAnt = $('#btn-hist-ant');
    const btnHistProx = $('#btn-hist-prox');
    if (btnHistAnt) {
      btnHistAnt.addEventListener('click', () => {
        if (paginaHistorico > 1) {
          paginaHistorico--;
          renderTabelaHistoricoPaginada();
        }
      });
    }
    if (btnHistProx) {
      btnHistProx.addEventListener('click', () => {
        const totalPag = Math.ceil(cacheHistoricoFiltrado.length / ITENS_PAG_HISTORICO) || 1;
        if (paginaHistorico < totalPag) {
          paginaHistorico++;
          renderTabelaHistoricoPaginada();
        }
      });
    }

    // Modal rápido de cadastro de operador (a partir da tela de Contagem)
    const formRapido = $('#form-rapido-operador');
    if (formRapido) {
      formRapido.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const novo = await salvarOperador({
            codigo: $('#rapido-op-codigo').value,
            nome: $('#rapido-op-nome').value,
            status: 'ativo'
          });
          await definirOperadorPreferidoId(novo.id);
          fecharModalRapidoOperador();
          toast(`Operador "${novo.codigo} — ${novo.nome}" cadastrado e selecionado!`);
          if (typeof Contagem !== 'undefined' && Contagem.atualizarSeletorOperadores) {
            await Contagem.atualizarSeletorOperadores(novo.id);
          }
        } catch (err) {
          const elErro = $('#rapido-op-erro');
          if (elErro) {
            elErro.textContent = err.message;
            elErro.style.display = 'block';
          } else {
            toast(err.message, true);
          }
        }
      });
    }

    const btnFecharRapido = $('#btn-fechar-rapido-operador');
    if (btnFecharRapido) {
      btnFecharRapido.addEventListener('click', fecharModalRapidoOperador);
    }

    // Modal de histórico por produto (aberto na tela Divergências)
    const btnFecharHistProd = $('#btn-fechar-historico-produto');
    if (btnFecharHistProd) {
      btnFecharHistProd.addEventListener('click', () => {
        $('#modal-historico-produto').classList.remove('aberto');
      });
    }
  }

  function limparFormularioOperador() {
    idEditando = null;
    if ($('#op-codigo')) $('#op-codigo').value = '';
    if ($('#op-nome')) $('#op-nome').value = '';
    if ($('#op-status')) $('#op-status').value = 'ativo';
    if ($('#op-form-titulo')) $('#op-form-titulo').textContent = 'Novo Operador';
    if ($('#btn-op-salvar')) $('#btn-op-salvar').textContent = 'Cadastrar Operador';
    if ($('#btn-op-cancelar')) $('#btn-op-cancelar').style.display = 'none';
  }

  function abrirModalRapidoOperador() {
    if ($('#rapido-op-codigo')) $('#rapido-op-codigo').value = '';
    if ($('#rapido-op-nome')) $('#rapido-op-nome').value = '';
    if ($('#rapido-op-erro')) {
      $('#rapido-op-erro').textContent = '';
      $('#rapido-op-erro').style.display = 'none';
    }
    $('#modal-rapido-operador').classList.add('aberto');
    setTimeout(() => {
      if ($('#rapido-op-codigo')) $('#rapido-op-codigo').focus();
    }, 50);
  }

  function fecharModalRapidoOperador() {
    $('#modal-rapido-operador').classList.remove('aberto');
  }

  async function aoAbrirTela() {
    const chk = $('#chk-exigir-operador');
    if (chk) {
      chk.checked = await obterControleOperadoresAtivo();
    }
    await popularFiltrosCompartilhados();
    alternarSubAba(abaAtual);
  }

  async function popularFiltrosCompartilhados() {
    const inventarios = (await DB.getAll('inventarios')).sort((a, b) => b.id - a.id);
    const ativo = await App.obterAtivo();
    const operadores = await listarOperadores();
    const invAlvoId = ativo ? ativo.id : (inventarios[0] ? inventarios[0].id : null);
    const [bips, logs, ajustes] = invAlvoId
      ? await Promise.all([
          DB.getAll('bipagens', 'inventarioId', invAlvoId),
          DB.getAll('logs', 'inventarioId', invAlvoId),
          Promise.resolve().then(() => DB.getAll('ajustesContagem', 'inventarioId', invAlvoId)).catch(() => [])
        ])
      : [[], [], []];

    // Select de inventários na Análise Gerencial (precisa de um inventário específico ou todos)
    const selGerInv = $('#ger-filtro-inv');
    if (selGerInv) {
      const valorAnt = selGerInv.value;
      let html = '';
      if (inventarios.length === 0) {
        html = '<option value="">Nenhum inventário cadastrado</option>';
      } else {
        const padraoId = valorAnt && inventarios.some(i => String(i.id) === valorAnt)
          ? valorAnt
          : String((ativo || inventarios[0]).id);
        html = inventarios.map(i =>
          `<option value="${Number(i.id)}" ${String(i.id) === padraoId ? 'selected' : ''}>${esc(i.nome)} (${formatarData(i.data)})</option>`
        ).join('');
      }
      selGerInv.innerHTML = html;
    }

    // Select de inventários no Histórico
    const selHistInv = $('#hist-filtro-inv');
    if (selHistInv) {
      const valorAnt = selHistInv.value;
      const padrao = valorAnt || (ativo ? String(ativo.id) : 'TODOS');
      let html = '<option value="TODOS">Todos os inventários</option>';
      html += inventarios.map(i =>
        `<option value="${Number(i.id)}" ${String(i.id) === padrao ? 'selected' : ''}>${esc(i.nome)} (${formatarData(i.data)})</option>`
      ).join('');
      selHistInv.innerHTML = html;
    }

    // Opções unificadas de operadores (cadastrados ativos/inativos + eventuais chaves legadas no histórico)
    const opcoesMap = new Map();
    for (let i = 0; i < operadores.length; i++) {
      const op = operadores[i];
      const sufixo = op.status === 'inativo' ? ' [Inativo]' : '';
      opcoesMap.set(`OP:${op.codigo}`, `${op.codigo} — ${op.nome}${sufixo}`);
    }
    for (let i = 0; i < bips.length; i++) {
      const chave = obterChaveOperadorRegistro(bips[i]);
      if (!opcoesMap.has(chave)) {
        const label = bips[i].operadorCodigo
          ? `${bips[i].operadorCodigo} — ${bips[i].operadorNome || bips[i].operador} [Histórico]`
          : `${bips[i].operador || '(Sem identificação)'} [Registro sem vínculo]`;
        opcoesMap.set(chave, label);
      }
    }
    for (let i = 0; i < logs.length; i++) {
      if (logs[i].teste || !logs[i].tipoEvento) continue;
      const chave = obterChaveOperadorRegistro(logs[i]);
      if (!opcoesMap.has(chave)) {
        opcoesMap.set(chave, `${logs[i].operadorExibicao || '(Sem identificação)'} [Histórico]`);
      }
    }
    for (let i = 0; i < ajustes.length; i++) {
      const chave = obterChaveOperadorRegistro(ajustes[i]);
      if (!opcoesMap.has(chave)) {
        opcoesMap.set(chave, `${ajustes[i].operadorExibicao || '(Sem identificação)'} [Histórico]`);
      }
    }

    ['#ger-filtro-op', '#hist-filtro-op'].forEach(selId => {
      const el = $(selId);
      if (!el) return;
      const ant = el.value || 'TODOS';
      let html = '<option value="TODOS">Todos os operadores</option>';
      for (const [k, label] of opcoesMap.entries()) {
        html += `<option value="${esc(k)}" ${k === ant ? 'selected' : ''}>${esc(label)}</option>`;
      }
      el.innerHTML = html;
    });
  }

  async function renderTabelaOperadores() {
    const tbody = $('#tbody-operadores');
    if (!tbody) return;
    const busca = $('#op-busca-cadastro') ? $('#op-busca-cadastro').value : '';
    const lista = await listarOperadores({ busca });

    const elCont = $('#op-contador-cadastro');
    if (elCont) {
      const ativos = lista.filter(o => o.status === 'ativo').length;
      elCont.textContent = `${fmtNum(lista.length)} operador(es) encontrado(s) (${fmtNum(ativos)} ativo(s))`;
    }

    if (lista.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;">Nenhum operador cadastrado ainda. Utilize o formulário acima para incluir.</td></tr>';
      return;
    }

    tbody.innerHTML = lista.map(op => {
      const ativo = op.status === 'ativo';
      const badge = ativo
        ? '<span class="badge badge-aberto">Ativo</span>'
        : '<span class="badge badge-encerrado">Inativo</span>';
      const dtCriado = op.criadoEm ? new Date(op.criadoEm).toLocaleDateString('pt-BR') : '-';

      return `
        <tr>
          <td><code>${esc(op.codigo)}</code></td>
          <td><strong>${esc(op.nome)}</strong></td>
          <td style="text-align:center">${badge}</td>
          <td>${esc(dtCriado)}</td>
          <td style="text-align:center">
            <button type="button" class="btn btn-sm" data-op-acao="editar" data-id="${Number(op.id)}" style="padding:4px 10px;">✏️ Editar</button>
            <button type="button" class="btn btn-sm ${ativo ? 'btn-danger' : ''}" data-op-acao="alternar-status" data-id="${Number(op.id)}" style="padding:4px 10px;">
              ${ativo ? '⏸ Desativar' : '▶ Reativar'}
            </button>
          </td>
        </tr>
      `;
    }).join('');
  }

  async function renderAnaliseGerencial() {
    const tbody = $('#tbody-gerencial-op');
    if (!tbody) return;

    const invIdVal = $('#ger-filtro-inv') ? $('#ger-filtro-inv').value : '';
    if (!invIdVal) {
      tbody.innerHTML = '<tr><td colspan="8" class="muted" style="text-align:center;">Crie ou selecione um inventário para analisar os indicadores por operador.</td></tr>';
      return;
    }

    const invId = Number(invIdVal);
    const chaveOp = $('#ger-filtro-op') ? $('#ger-filtro-op').value : 'TODOS';
    const dataDe = $('#ger-filtro-de') ? $('#ger-filtro-de').value : '';
    const dataAte = $('#ger-filtro-ate') ? $('#ger-filtro-ate').value : '';

    const [invObj, produtos, bipagens, ajustes, operadores, logs] = await Promise.all([
      DB.get('inventarios', invId),
      DB.getAll('produtos', 'inventarioId', invId),
      DB.getAll('bipagens', 'inventarioId', invId),
      DB.getAll('ajustesContagem', 'inventarioId', invId),
      DB.getAll('operadores'),
      DB.getAll('logs', 'inventarioId', invId)
    ]);

    const metricas = calcularAnaliseGerencialOperadores({
      produtos,
      bipagens,
      ajustes,
      operadores,
      logs,
      dataDe,
      dataAte,
      dataFallbackInv: invObj ? invObj.data : '',
      chaveOperadorFiltro: chaveOp
    });

    // Atualiza cards sintéticos do topo da aba gerencial (usando total efetivo centralizado quando sem filtro de operador)
    let totUnidades = metricas.reduce((acc, m) => acc + m.unidadesContadas, 0);
    if (chaveOp === 'TODOS') {
      const AnaliseMod = _Analise();
      const bipsPer = AnaliseMod.filtrarBipagensPorPeriodo(bipagens, dataDe, dataAte, invObj ? invObj.data : '');
      const ajustesPer = AnaliseMod.filtrarBipagensPorPeriodo(ajustes, dataDe, dataAte, invObj ? invObj.data : '');
      totUnidades = AnaliseMod.calcularQuantidadesEfetivas(bipsPer, ajustesPer).totalUnidadesEfetivas;
    }
    const totLanc = metricas.reduce((acc, m) => acc + m.totalLancamentos, 0);
    const totRecont = metricas.reduce((acc, m) => acc + m.qtdRecontagens, 0);

    if ($('#ger-card-ops')) $('#ger-card-ops').textContent = fmtNum(metricas.length);
    if ($('#ger-card-un')) $('#ger-card-un').textContent = fmtNum(totUnidades);
    if ($('#ger-card-lanc')) $('#ger-card-lanc').textContent = `${fmtNum(totLanc)} (${fmtNum(totRecont)} recont.)`;

    if (metricas.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="muted" style="text-align:center;">Nenhuma contagem registrada para os filtros selecionados.</td></tr>';
      return;
    }

    const labelSit = {
      ativo: '<span class="badge badge-aberto">Ativo</span>',
      inativo: '<span class="badge badge-encerrado">Inativo</span>',
      legado: '<span class="badge badge-encerrado" title="Contagem antiga ou livre sem vínculo com cadastro">Sem vínculo</span>',
      historico: '<span class="badge badge-encerrado">Histórico</span>'
    };

    tbody.innerHTML = metricas.map(m => {
      const corSaldo = m.saldoDivergenciasVal < 0 ? 'color:var(--err)' : (m.saldoDivergenciasVal > 0 ? 'color:var(--warn)' : 'color:var(--ok)');
      const sinal = m.saldoDivergenciasVal > 0 ? '+' : '';
      return `
        <tr>
          <td><strong>${esc(m.exibicao)}</strong></td>
          <td style="text-align:center">${labelSit[m.situacao] || ''}</td>
          <td style="text-align:right"><strong>${fmtNum(m.skusContados)}</strong></td>
          <td style="text-align:right">${fmtNum(m.unidadesContadas)}</td>
          <td style="text-align:right">${fmtNum(m.totalLancamentos)} <span class="muted">(${fmtNum(m.qtdRecontagens)} rec.)</span></td>
          <td style="text-align:right">${fmtNum(m.qtdAlteracoes)} ed. / ${fmtNum(m.qtdEstornos)} est.</td>
          <td style="text-align:right; font-weight:700; ${m.qtdDivergencias > 0 ? 'color:var(--warn)' : 'color:var(--ok)'}">${fmtNum(m.qtdDivergencias)} SKUs</td>
          <td style="text-align:right; font-weight:700;">
            ${fmtMoeda(m.valorDivergenciasAbs)}
            <div style="font-size:11px; ${corSaldo}">Líq.: ${sinal}${fmtMoeda(m.saldoDivergenciasVal)}</div>
          </td>
        </tr>
      `;
    }).join('');
  }

  async function renderPainelHistorico() {
    const invFiltro = $('#hist-filtro-inv') ? $('#hist-filtro-inv').value : 'TODOS';
    const chaveOp = $('#hist-filtro-op') ? $('#hist-filtro-op').value : 'TODOS';
    const tipoEvento = $('#hist-filtro-tipo') ? $('#hist-filtro-tipo').value : 'TODOS';
    const dataDe = $('#hist-filtro-de') ? $('#hist-filtro-de').value : '';
    const dataAte = $('#hist-filtro-ate') ? $('#hist-filtro-ate').value : '';
    const termoProduto = $('#hist-filtro-produto') ? $('#hist-filtro-produto').value : '';

    const inventarios = await DB.getAll('inventarios');
    const mapaInv = new Map(inventarios.map(i => [i.id, i]));

    let logs = [];
    let bipagens = [];
    if (invFiltro !== 'TODOS') {
      const idNum = Number(invFiltro);
      logs = await DB.getAll('logs', 'inventarioId', idNum);
      bipagens = await DB.getAll('bipagens', 'inventarioId', idNum);
    } else {
      logs = await DB.getAll('logs');
      bipagens = await DB.getAll('bipagens');
    }

    const consolidado = consolidarHistoricoOperacoes(logs, bipagens, mapaInv);
    cacheHistoricoFiltrado = filtrarHistorico(consolidado, {
      inventarioId: invFiltro,
      chaveOperador: chaveOp,
      dataDe,
      dataAte,
      tipoEvento,
      termoProduto
    });

    renderTabelaHistoricoPaginada();
  }

  function formatarBadgeEvento(tipo) {
    const mapa = {
      CONTAGEM_INICIAL: { txt: 'Contagem', cls: 'OK' },
      RECONTAGEM: { txt: 'Recontagem', cls: 'SOBRA' },
      CADASTRO_AVULSO: { txt: 'Item Avulso', cls: 'NAO_CADASTRADO' },
      EDICAO_QUANTIDADE: { txt: 'Alteração Qtd', cls: 'SOBRA' },
      AJUSTE_MANUAL_QUANTIDADE: { txt: 'Ajuste Manual', cls: 'SOBRA' },
      ESTORNO_LEITURA: { txt: 'Estorno / Exclusão', cls: 'FALTA' },
      SIMULACAO_LOTE: { txt: 'Carga Simulada', cls: 'NAO_CONTADO' },
      REGISTRO_LEGADO: { txt: 'Contagem (Legado)', cls: 'NAO_CONTADO' }
    };
    const info = mapa[tipo] || { txt: tipo, cls: 'NAO_CONTADO' };
    return `<span class="badge-status ${info.cls}">${esc(info.txt)}</span>`;
  }

  function formatarTransicaoValores(ev) {
    if (ev.tipoEvento === 'EDICAO_QUANTIDADE' || ev.tipoEvento === 'AJUSTE_MANUAL_QUANTIDADE') {
      return `<span class="muted">${fmtNum(ev.qtdLancamentoAnterior)}</span> → <strong>${fmtNum(ev.qtdLancamentoNovo)}</strong>`;
    }
    if (ev.tipoEvento === 'ESTORNO_LEITURA') {
      return `<span style="color:var(--err)">${fmtNum(ev.qtdLancamentoAnterior)} → 0 (removido)</span>`;
    }
    if (ev.tipoEvento === 'SIMULACAO_LOTE') {
      return `<strong>+${fmtNum(ev.qtdLancamentoNovo)} leituras</strong>`;
    }
    return `<strong>+${fmtNum(ev.qtdLancamentoNovo)}</strong>`;
  }

  function renderTabelaHistoricoPaginada() {
    const tbody = $('#tbody-historico-op');
    if (!tbody) return;

    const total = cacheHistoricoFiltrado.length;
    const totalPag = Math.ceil(total / ITENS_PAG_HISTORICO) || 1;
    paginaHistorico = Math.min(Math.max(1, paginaHistorico), totalPag);

    const ini = (paginaHistorico - 1) * ITENS_PAG_HISTORICO;
    const fatia = cacheHistoricoFiltrado.slice(ini, ini + ITENS_PAG_HISTORICO);

    if ($('#hist-info-registros')) {
      $('#hist-info-registros').textContent = `Exibindo ${fmtNum(fatia.length)} de ${fmtNum(total)} evento(s) auditado(s)`;
    }
    if ($('#hist-pag-info')) {
      $('#hist-pag-info').textContent = `Página ${paginaHistorico} de ${totalPag}`;
    }
    if ($('#btn-hist-ant')) $('#btn-hist-ant').disabled = paginaHistorico <= 1;
    if ($('#btn-hist-prox')) $('#btn-hist-prox').disabled = paginaHistorico >= totalPag;

    if (fatia.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center;">Nenhum evento de contagem encontrado para os filtros informados.</td></tr>';
      return;
    }

    tbody.innerHTML = fatia.map(ev => {
      const dtHora = ev.dataHora ? new Date(ev.dataHora).toLocaleString('pt-BR') : '-';
      const saldoTxt = ev.tipoEvento === 'SIMULACAO_LOTE' || ev.tipoEvento === 'REGISTRO_LEGADO'
        ? `${fmtNum(ev.saldoProdutoNovo)}`
        : `<span class="muted">${fmtNum(ev.saldoProdutoAnterior)}</span> → <strong>${fmtNum(ev.saldoProdutoNovo)}</strong>`;

      return `
        <tr>
          <td>${esc(dtHora)}</td>
          <td>${esc(ev.inventarioNome)}</td>
          <td><strong>${esc(ev.operadorExibicao)}</strong></td>
          <td style="text-align:center">${formatarBadgeEvento(ev.tipoEvento)}</td>
          <td>
            <code>${esc(ev.ean)}</code> <span class="muted">(${esc(ev.codigo)})</span><br>
            <small>${esc(ev.descricao)}</small>
          </td>
          <td style="text-align:right">${formatarTransicaoValores(ev)}</td>
          <td style="text-align:right">${saldoTxt}</td>
        </tr>
      `;
    }).join('');
  }

  /* Abre modal exibindo quem contou determinado produto (chamado a partir da tela Divergências) */
  async function abrirModalHistoricoProduto(inventarioId, ean, descricao = '', codigo = '') {
    const modal = $('#modal-historico-produto');
    if (!modal) return;

    const dados = await consultarRastreabilidadeProduto(inventarioId, ean);

    $('#hist-prod-titulo').textContent = `${codigo ? codigo + ' — ' : ''}${descricao || ean}`;
    $('#hist-prod-meta').textContent =
      `EAN: ${ean} | Recontagens: ${fmtNum(dados.qtdRecontagens)} | Alterações: ${fmtNum(dados.qtdAlteracoes)} | Estornos: ${fmtNum(dados.qtdEstornos)}`;

    const boxOps = $('#hist-prod-operadores');
    if (dados.operadoresAtivosNoItem.length === 0) {
      boxOps.innerHTML = '<span class="muted">Nenhuma leitura ativa registrada para este produto.</span>';
    } else {
      boxOps.innerHTML = dados.operadoresAtivosNoItem.map(o =>
        `<span class="badge badge-aberto" style="margin-right:8px; margin-bottom:4px;">👤 ${esc(o.operadorExibicao)}: ${fmtNum(o.unidadesAtivas)} un (${fmtNum(o.lancamentos)} leit.)</span>`
      ).join('');
    }

    const tbody = $('#tbody-hist-produto');
    if (dados.eventos.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;">Nenhum histórico de contagem registrado para este SKU.</td></tr>';
    } else {
      tbody.innerHTML = dados.eventos.map(ev => {
        const dt = ev.dataHora ? new Date(ev.dataHora).toLocaleString('pt-BR') : '-';
        const saldoTxt = ev.tipoEvento === 'REGISTRO_LEGADO'
          ? fmtNum(ev.saldoProdutoNovo)
          : `${fmtNum(ev.saldoProdutoAnterior)} → ${fmtNum(ev.saldoProdutoNovo)}`;
        return `
          <tr>
            <td>${esc(dt)}</td>
            <td><strong>${esc(ev.operadorExibicao)}</strong></td>
            <td style="text-align:center">${formatarBadgeEvento(ev.tipoEvento)}</td>
            <td style="text-align:right">${formatarTransicaoValores(ev)}</td>
            <td style="text-align:right"><strong>${esc(saldoTxt)}</strong></td>
          </tr>
        `;
      }).join('');
    }

    modal.classList.add('aberto');
  }

  return {
    inicializar,
    aoAbrirTela,
    normalizarCodigoOperador,
    normalizarNomeOperador,
    formatarIdentificacaoOperador,
    obterControleOperadoresAtivo,
    definirControleOperadoresAtivo,
    obterOperadorPreferidoId,
    definirOperadorPreferidoId,
    listarOperadores,
    salvarOperador,
    alterarSituacaoOperador,
    resolverOperadorParaLancamento,
    montarEventoAuditoria,
    registrarEventoAuditoria,
    consolidarHistoricoOperacoes,
    filtrarHistorico,
    consultarRastreabilidadeProduto,
    calcularAnaliseGerencialOperadores,
    abrirModalRapidoOperador,
    abrirModalHistoricoProduto
  };
})();

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    Operadores.inicializar();
    UI.aoMudarTela((tela) => {
      if (tela === 'operadores') {
        Operadores.aoAbrirTela();
      }
    });
  });
}

if (typeof module !== 'undefined') {
  module.exports = Operadores;
}
