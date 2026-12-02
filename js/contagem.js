/* Módulo de Contagem / Bipagem de Estoque. Expõe o objeto global Contagem. */
const Contagem = (() => {
  const { $, $$, toast, esc, fmtNum, normalizarEan, definirOperacaoEmAndamento } = UI;

  let audioCtx = null;
  let ultimoEan = '';
  let ultimoTimestamp = 0;
  let inventarioAtivo = null;
  let eanPendenteManual = '';
  let idUltimaBipagem = null;
  let idBipagemEditando = null;

  // Fila assíncrona para leitores ópticos ultra-rápidos (evita race condition)
  const filaLeitura = [];
  let processandoFila = false;

  // Cache incremental em memória (evita DB.getAll(100.000) a cada bipagem)
  let cacheInvId = null;
  let cacheTotalProdsCadastro = 0;
  let cacheTotalRegistrosBip = 0;
  let cacheTotalPecas = 0;
  let cachePorEan = new Map(); // ean -> qtd acumulada
  let cacheEansOriginais = new Set(); // EANs dos produtos originais do cadastro
  let cacheTotalProdsLidos = 0; // Quantidade de produtos originais com pelo menos 1 leitura

  // Estado operacional de Endereçamento Físico (WMS)
  let enderecosOperacionais = [];
  let enderecoAtualId = null;
  let mostrarEsperadosEndereco = false;
  let cacheProdutosMapa = new Map(); // ean -> produto
  let cacheVinculosPorEan = new Map(); // ean -> [vinculo]
  let cacheVinculosPorEndId = new Map(); // enderecoId -> [vinculo]
  let cacheBipsPorEndEan = new Map(); // enderecoId -> Map(ean -> qtd)

  /* Inicialização da Web Audio API (sem arquivos externos de áudio) */
  function obterAudioContext() {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        audioCtx = new AudioContextClass();
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    return audioCtx;
  }

  function beep(frequencias, duracao, tipo = 'sine') {
    try {
      const ctx = obterAudioContext();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = tipo;
      osc.connect(gain);
      gain.connect(ctx.destination);

      const agora = ctx.currentTime;
      if (Array.isArray(frequencias)) {
        osc.frequency.setValueAtTime(frequencias[0], agora);
        frequencias.forEach((freq, idx) => {
          osc.frequency.setValueAtTime(freq, agora + (duracao / frequencias.length) * idx);
        });
      } else {
        osc.frequency.setValueAtTime(frequencias, agora);
      }

      gain.gain.setValueAtTime(0.2, agora);
      gain.gain.exponentialRampToValueAtTime(0.001, agora + duracao);

      osc.start(agora);
      osc.stop(agora + duracao);
    } catch (e) {
      // Ignora se áudio for bloqueado pelo navegador
    }
  }

  function somSucesso() {
    beep([880, 1320], 0.1, 'sine');
  }

  function somErro() {
    beep([220, 160, 130], 0.35, 'sawtooth');
  }

  function somRepetido() {
    beep([440, 440], 0.15, 'triangle');
  }

  /* Inicialização e escuta de eventos */
  function inicializar() {
    ligarEventos();
  }

  async function carregarPreferenciasOperador() {
    try {
      const regOp = await DB.get('configuracoes', 'pref_operador');
      const regLoc = await DB.get('configuracoes', 'pref_local');
      const campoOp = $('#campo-operador');
      const campoLoc = $('#campo-local');
      if (campoOp && regOp && regOp.valor !== undefined) {
        campoOp.value = regOp.valor;
      }
      if (campoLoc && regLoc && regLoc.valor !== undefined) {
        campoLoc.value = regLoc.valor;
      }
      await atualizarSeletorOperadores();
    } catch (err) {
      console.error('Erro ao carregar preferências de operador:', err);
    }
  }

  async function atualizarSeletorOperadores(idSelecionarForcado = null) {
    if (typeof Operadores === 'undefined') return;
    const selOp = $('#select-operador-contagem');
    const wrapLivre = $('#wrap-operador-livre');
    const avisoSemOp = $('#aviso-sem-operadores-contagem');
    if (!selOp) return;

    const controleAtivo = await Operadores.obterControleOperadoresAtivo();
    const ativos = await Operadores.listarOperadores({ apenasAtivos: true });
    const prefId = idSelecionarForcado || (await Operadores.obterOperadorPreferidoId());

    let html = '';
    if (controleAtivo) {
      html += `<option value="">${ativos.length ? '-- Selecione o operador responsável --' : '-- Cadastre um operador ativo (➕) --'}</option>`;
    } else {
      html += '<option value="LIVRE">-- Identificação livre (sem vínculo cadastral) --</option>';
    }

    for (let i = 0; i < ativos.length; i++) {
      const op = ativos[i];
      const selected = prefId && Number(prefId) === op.id ? 'selected' : '';
      html += `<option value="${Number(op.id)}" ${selected}>${esc(op.codigo)} — ${esc(op.nome)}</option>`;
    }
    selOp.innerHTML = html;

    if (!controleAtivo && !prefId) {
      selOp.value = 'LIVRE';
    }

    if (wrapLivre) {
      wrapLivre.style.display = (!controleAtivo && selOp.value === 'LIVRE') ? 'flex' : 'none';
    }
    if (avisoSemOp) {
      avisoSemOp.style.display = (controleAtivo && ativos.length === 0) ? 'flex' : 'none';
    }
  }

  async function obterOperadorValidadoDaTela() {
    if (typeof Operadores === 'undefined') {
      const txt = ($('#campo-operador') ? $('#campo-operador').value.trim() : '') || 'Padrão';
      return { operadorId: null, operadorCodigo: '', operadorNome: txt, operadorExibicao: txt, legadoSemVinculo: true };
    }

    const selOp = $('#select-operador-contagem');
    const campoLivre = $('#campo-operador');
    const valSel = selOp ? selOp.value : '';
    const operadorId = (valSel && valSel !== 'LIVRE') ? Number(valSel) : null;
    const identificacaoLivre = campoLivre ? campoLivre.value.trim() : '';

    try {
      return await Operadores.resolverOperadorParaLancamento({ operadorId, identificacaoLivre });
    } catch (err) {
      somErro();
      toast(err.message, true);
      if (selOp) {
        selOp.focus();
      }
      return null;
    }
  }

  async function salvarPreferenciasOperador() {
    try {
      const selOp = $('#select-operador-contagem');
      const campoOp = $('#campo-operador');
      const campoLoc = $('#campo-local');
      const operador = campoOp ? campoOp.value.trim() : '';
      const local = campoLoc ? campoLoc.value.trim().toUpperCase() : '';
      await DB.put('configuracoes', { chave: 'pref_operador', valor: operador });
      await DB.put('configuracoes', { chave: 'pref_local', valor: local });

      if (typeof Operadores !== 'undefined' && selOp) {
        const valSel = selOp.value;
        if (valSel && valSel !== 'LIVRE') {
          await Operadores.definirOperadorPreferidoId(Number(valSel));
        } else {
          await Operadores.definirOperadorPreferidoId(null);
        }
        const wrapLivre = $('#wrap-operador-livre');
        const controleAtivo = await Operadores.obterControleOperadoresAtivo();
        if (wrapLivre) {
          wrapLivre.style.display = (!controleAtivo && valSel === 'LIVRE') ? 'flex' : 'none';
        }
      }
    } catch (err) {
      console.error('Erro ao salvar preferências de operador:', err);
    }
  }

  function ligarEventos() {
    const inputEan = $('#input-ean');

    // Foco automático e persistente no campo de bipagem
    document.addEventListener('click', (e) => {
      if (UI.telaAtual !== 'contagem') return;
      const clicouEmInputOuBtn = e.target.closest('input, button, select, textarea, .modal-overlay');
      if (!clicouEmInputOuBtn) {
        manterFoco();
      }
    });

    // Captura síncrona imediata e fila para suportar leitores em rajada
    inputEan.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const ean = normalizarEan(inputEan.value);
        inputEan.value = '';
        if (ean) {
          enfileirarBipagem(ean);
        }
      }
    });

    // Salva operador e local ao alterar
    const selOp = $('#select-operador-contagem');
    if (selOp) {
      selOp.addEventListener('change', async () => {
        await salvarPreferenciasOperador();
        manterFoco();
      });
    }
    const btnNovoOpRapido = $('#btn-novo-operador-contagem');
    if (btnNovoOpRapido) {
      btnNovoOpRapido.addEventListener('click', () => {
        if (typeof Operadores !== 'undefined') Operadores.abrirModalRapidoOperador();
      });
    }
    const btnAvisoCadOp = $('#btn-aviso-cadastrar-op');
    if (btnAvisoCadOp) {
      btnAvisoCadOp.addEventListener('click', () => {
        if (typeof Operadores !== 'undefined') Operadores.abrirModalRapidoOperador();
      });
    }
    if ($('#campo-operador')) {
      $('#campo-operador').addEventListener('change', salvarPreferenciasOperador);
    }
    $('#campo-local').addEventListener('change', async () => {
      await sincronizarEnderecoPeloCampoLocal();
      await salvarPreferenciasOperador();
    });

    // Controles de Operação Sequencial por Endereço (WMS)
    const selEndContagem = $('#select-endereco-contagem');
    if (selEndContagem) {
      selEndContagem.addEventListener('change', async () => {
        const val = selEndContagem.value ? Number(selEndContagem.value) : null;
        await selecionarEnderecoContagem(val);
        manterFoco();
      });
    }
    const btnEndAnt = $('#btn-end-anterior');
    if (btnEndAnt) btnEndAnt.addEventListener('click', () => navegarEnderecoSequencial(-1));
    const btnEndProx = $('#btn-end-proximo');
    if (btnEndProx) btnEndProx.addEventListener('click', () => navegarEnderecoSequencial(1));
    const btnEndPendente = $('#btn-end-proximo-pendente');
    if (btnEndPendente) btnEndPendente.addEventListener('click', () => navegarEnderecoSequencial('proximo_pendente'));
    const btnConcluirEnd = $('#btn-concluir-endereco-atual');
    if (btnConcluirEnd) btnConcluirEnd.addEventListener('click', alternarConclusaoEnderecoAtual);
    const btnToggleEsp = $('#btn-toggle-esperados-contagem');
    if (btnToggleEsp) {
      btnToggleEsp.addEventListener('click', () => {
        mostrarEsperadosEndereco = !mostrarEsperadosEndereco;
        renderizarPainelEnderecoContagem();
        manterFoco();
      });
    }

    // Multiplicador / Quantidade
    const campoMulti = $('#campo-multiplicador');
    $$('.btn-multi').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('.btn-multi').forEach(b => b.classList.remove('ativo'));
        btn.classList.add('ativo');
        campoMulti.value = btn.dataset.qtd;
        manterFoco();
      });
    });

    campoMulti.addEventListener('input', () => {
      let valNum = parseInt(campoMulti.value, 10);
      if (valNum > 9999) {
        campoMulti.value = '9999';
      }
      const val = campoMulti.value;
      $$('.btn-multi').forEach(b => b.classList.toggle('ativo', b.dataset.qtd === val));
    });

    // Botão Desfazer última bipagem
    $('#btn-desfazer').addEventListener('click', desfazerUltimaBipagem);

    // Delegação de eventos para editar/excluir na tabela das últimas 20 bipagens
    $('#tbody-bipagens').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-acao]');
      if (!btn) return;
      const id = Number(btn.dataset.id);
      if (!id) return;
      if (btn.dataset.acao === 'editar') editarBipagem(id);
      else if (btn.dataset.acao === 'excluir') excluirBipagem(id);
    });

    // Botão voltar ao início quando sem inventário
    const btnIrInicio = $('#btn-ir-inicio-contagem');
    if (btnIrInicio) {
      btnIrInicio.addEventListener('click', () => UI.mostrar('inicio'));
    }

    // Modal de Item Não Cadastrado
    $('#btn-cadastrar-manual').addEventListener('click', abrirModalManual);
    $('#btn-fechar-modal').addEventListener('click', fecharModalManual);
    $('#form-manual').addEventListener('submit', salvarItemManual);

    // Modal de Edição de Quantidade de Bipagem
    $('#btn-fechar-editar-bipagem').addEventListener('click', fecharModalEditarBipagem);
    $('#form-editar-bipagem').addEventListener('submit', salvarEdicaoBipagem);

    // Simulação de Contagem (.txt)
    $('#btn-simular-contagem').addEventListener('click', () => {
      $('#modal-simular').classList.add('aberto');
    });
    $('#btn-fechar-simulacao').addEventListener('click', () => {
      $('#modal-simular').classList.remove('aberto');
      manterFoco();
    });
    $('#btn-iniciar-simulacao').addEventListener('click', () => {
      $('#input-simular-txt').click();
    });
    $('#input-simular-txt').addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        simularContagemArquivo(e.target.files[0]);
      }
    });
  }

  function manterFoco() {
    setTimeout(() => {
      const modalAberto = $('.modal-overlay.aberto');
      if (!modalAberto && UI.telaAtual === 'contagem') {
        const inputEan = $('#input-ean');
        if (inputEan) inputEan.focus();
      }
    }, 15);
  }

  /* Reconstrói o cache em memória para o inventário ativo */
  async function sincronizarCacheMetricas() {
    if (!inventarioAtivo) return;
    const invId = inventarioAtivo.id;

    const prods = await DB.getAll('produtos', 'inventarioId', invId);
    // Set com os EANs dos produtos originais do estoque (excluindo os avulsos criados na contagem)
    cacheEansOriginais = new Set();
    cacheProdutosMapa = new Map();
    for (let i = 0; i < prods.length; i++) {
      cacheProdutosMapa.set(prods[i].ean, prods[i]);
      if (!prods[i].cadastradoNaContagem) {
        cacheEansOriginais.add(prods[i].ean);
      }
    }
    cacheTotalProdsCadastro = cacheEansOriginais.size;

    // Carrega endereços operacionais e vínculos (quando módulo Enderecos disponível)
    cacheVinculosPorEan = new Map();
    cacheVinculosPorEndId = new Map();
    cacheBipsPorEndEan = new Map();
    const mapaCodigoParaEndId = new Map();

    if (typeof Enderecos !== 'undefined') {
      enderecosOperacionais = await Enderecos.listarEnderecosOperacionaisInventario(invId);
      for (let i = 0; i < enderecosOperacionais.length; i++) {
        const e = enderecosOperacionais[i];
        mapaCodigoParaEndId.set(Enderecos.normalizarCodigoEndereco(e.codigo), Number(e.id));
      }
      const vincs = await DB.getAll('vinculosEndereco', 'inventarioId', invId);
      for (let i = 0; i < vincs.length; i++) {
        const v = vincs[i];
        if (!cacheVinculosPorEan.has(v.ean)) cacheVinculosPorEan.set(v.ean, []);
        cacheVinculosPorEan.get(v.ean).push(v);

        const eid = Number(v.enderecoId);
        if (!cacheVinculosPorEndId.has(eid)) cacheVinculosPorEndId.set(eid, []);
        cacheVinculosPorEndId.get(eid).push(v);
      }

      // Restaura endereço atual salvo para este inventário (se existir e pertencer à lista)
      const prefEnd = await DB.get('configuracoes', `pref_end_atual_${invId}`);
      const idsValidos = new Set(enderecosOperacionais.map(e => Number(e.id)));
      if (prefEnd && prefEnd.valor && idsValidos.has(Number(prefEnd.valor))) {
        enderecoAtualId = Number(prefEnd.valor);
      } else if (enderecoAtualId && !idsValidos.has(Number(enderecoAtualId))) {
        enderecoAtualId = null;
      } else if (!enderecoAtualId && inventarioAtivo.escopoEndereco && enderecosOperacionais.length > 0) {
        const primeiroPendente = enderecosOperacionais.find(e => e.statusContagem !== 'concluido') || enderecosOperacionais[0];
        enderecoAtualId = Number(primeiroPendente.id);
      }
    } else {
      enderecosOperacionais = [];
      enderecoAtualId = null;
    }

    const todasBips = await DB.getAll('bipagens', 'inventarioId', invId);
    cacheTotalRegistrosBip = todasBips.length;
    cacheTotalPecas = 0;
    cachePorEan = new Map();
    cacheTotalProdsLidos = 0;

    for (let i = 0; i < todasBips.length; i++) {
      const b = todasBips[i];
      const q = Number(b.quantidade) || 0;
      cacheTotalPecas += q;
      if (!cachePorEan.has(b.ean)) {
        if (cacheEansOriginais.has(b.ean)) {
          cacheTotalProdsLidos++;
        }
      }
      cachePorEan.set(b.ean, (cachePorEan.get(b.ean) || 0) + q);

      if (typeof Enderecos !== 'undefined' && q > 0) {
        const eid = b.enderecoId
          ? Number(b.enderecoId)
          : (b.local && b.local !== '-' ? mapaCodigoParaEndId.get(Enderecos.normalizarCodigoEndereco(b.local)) : null);
        if (eid) {
          if (!cacheBipsPorEndEan.has(eid)) cacheBipsPorEndEan.set(eid, new Map());
          const m = cacheBipsPorEndEan.get(eid);
          m.set(b.ean, (m.get(b.ean) || 0) + q);
        }
      }
    }
    cacheInvId = invId;
    sincronizarCampoLocalComEnderecoAtual();
    renderizarMetricasDoCache();
    renderizarPainelEnderecoContagem();
  }

  function obterEnderecoAtualObj() {
    if (!enderecoAtualId) return null;
    return enderecosOperacionais.find(e => Number(e.id) === Number(enderecoAtualId)) || null;
  }

  function sincronizarCampoLocalComEnderecoAtual() {
    const endAtual = obterEnderecoAtualObj();
    const campoLoc = $('#campo-local');
    if (!campoLoc) return;
    if (endAtual) {
      campoLoc.value = endAtual.codigo;
    }
  }

  async function sincronizarEnderecoPeloCampoLocal() {
    if (typeof Enderecos === 'undefined' || !inventarioAtivo) return;
    const campoLoc = $('#campo-local');
    if (!campoLoc) return;
    const cod = Enderecos.normalizarCodigoEndereco(campoLoc.value);
    const achado = enderecosOperacionais.find(e => Enderecos.normalizarCodigoEndereco(e.codigo) === cod);
    if (achado) {
      await selecionarEnderecoContagem(achado.id);
    } else if (enderecoAtualId) {
      enderecoAtualId = null;
      await DB.delete('configuracoes', `pref_end_atual_${inventarioAtivo.id}`);
      renderizarPainelEnderecoContagem();
    }
  }

  async function selecionarEnderecoContagem(novoEndId, { exibirAviso = false } = {}) {
    if (!inventarioAtivo) return;
    enderecoAtualId = novoEndId ? Number(novoEndId) : null;
    if (enderecoAtualId) {
      await DB.put('configuracoes', { chave: `pref_end_atual_${inventarioAtivo.id}`, valor: enderecoAtualId });
      sincronizarCampoLocalComEnderecoAtual();
      await salvarPreferenciasOperador();
      const obj = obterEnderecoAtualObj();
      if (exibirAviso && obj) {
        toast(`📍 Endereço ativo: ${obj.codigo}`);
      }
    } else {
      await DB.delete('configuracoes', `pref_end_atual_${inventarioAtivo.id}`);
    }
    const alertaPos = $('#alerta-posicao-contagem');
    if (alertaPos) alertaPos.style.display = 'none';
    renderizarPainelEnderecoContagem();
  }

  async function navegarEnderecoSequencial(direcao) {
    if (!enderecosOperacionais.length) return;
    const idxAtual = enderecoAtualId
      ? enderecosOperacionais.findIndex(e => Number(e.id) === Number(enderecoAtualId))
      : -1;

    let novoIdx = 0;
    if (direcao === 'proximo_pendente') {
      const inicio = idxAtual >= 0 ? idxAtual + 1 : 0;
      let achou = -1;
      for (let k = 0; k < enderecosOperacionais.length; k++) {
        const cand = (inicio + k) % enderecosOperacionais.length;
        if (enderecosOperacionais[cand].statusContagem !== 'concluido') {
          achou = cand;
          break;
        }
      }
      if (achou === -1) {
        toast('Todos os endereços do escopo já estão concluídos!');
        manterFoco();
        return;
      }
      novoIdx = achou;
    } else if (idxAtual === -1) {
      novoIdx = direcao > 0 ? 0 : enderecosOperacionais.length - 1;
    } else {
      novoIdx = (idxAtual + direcao + enderecosOperacionais.length) % enderecosOperacionais.length;
    }

    await selecionarEnderecoContagem(enderecosOperacionais[novoIdx].id, { exibirAviso: true });
    manterFoco();
  }

  async function alternarConclusaoEnderecoAtual() {
    if (!inventarioAtivo || inventarioAtivo.status !== 'aberto' || typeof Enderecos === 'undefined') return;
    const endAtual = obterEnderecoAtualObj();
    if (!endAtual) {
      toast('Selecione um endereço estruturado para concluir.', true);
      return;
    }

    try {
      if (endAtual.statusContagem === 'concluido') {
        await Enderecos.reabrirEnderecoInventario(inventarioAtivo.id, endAtual.id);
        toast(`Endereço "${endAtual.codigo}" reaberto para contagem.`);
        await sincronizarCacheMetricas();
      } else {
        const opRes = await obterOperadorValidadoDaTela();
        const nomeOp = opRes ? opRes.operadorExibicao : 'Operador';
        await Enderecos.concluirEnderecoInventario(inventarioAtivo.id, endAtual.id, nomeOp);
        await sincronizarCacheMetricas();

        // Verifica se há próximo pendente para avançar automaticamente na rota
        const pendentesRestantes = enderecosOperacionais.filter(e => e.statusContagem !== 'concluido');
        if (pendentesRestantes.length > 0) {
          toast(`✅ Endereço "${endAtual.codigo}" concluído! Avançando para o próximo pendente...`);
          await navegarEnderecoSequencial('proximo_pendente');
        } else {
          toast(`🎉 Endereço "${endAtual.codigo}" concluído! Todos os endereços do escopo foram conferidos (o inventário segue aberto).`);
        }
      }
    } catch (err) {
      toast(err.message, true);
    }
    manterFoco();
  }

  function renderizarPainelEnderecoContagem() {
    const cardWms = $('#card-wms-contagem');
    if (!cardWms) return;

    if (typeof Enderecos === 'undefined' || enderecosOperacionais.length === 0) {
      cardWms.style.display = 'none';
      return;
    }
    cardWms.style.display = 'block';

    const sel = $('#select-endereco-contagem');
    if (sel) {
      let html = '<option value="">-- Contagem livre (sem endereço estruturado fixo) --</option>';
      for (let i = 0; i < enderecosOperacionais.length; i++) {
        const e = enderecosOperacionais[i];
        const bipsMap = cacheBipsPorEndEan.get(Number(e.id));
        const temBip = bipsMap && bipsMap.size > 0;
        const icone = e.statusContagem === 'concluido' ? '✓ ' : (temBip ? '● ' : '○ ');
        const selected = enderecoAtualId && Number(enderecoAtualId) === Number(e.id) ? 'selected' : '';
        html += `<option value="${Number(e.id)}" ${selected}>${icone}[${i + 1}/${enderecosOperacionais.length}] ${esc(e.codigo)} — ${esc(Enderecos.formatarResumoNiveis(e))}</option>`;
      }
      sel.innerHTML = html;
    }

    const qtdInventariados = enderecosOperacionais.filter(e => {
      const m = cacheBipsPorEndEan.get(Number(e.id));
      return e.statusContagem === 'concluido' || (m && m.size > 0);
    }).length;
    const qtdConcluidos = enderecosOperacionais.filter(e => e.statusContagem === 'concluido').length;
    const elResumoEscopo = $('#wms-resumo-escopo-contagem');
    if (elResumoEscopo) {
      elResumoEscopo.textContent = `Endereços: ${fmtNum(qtdInventariados)}/${fmtNum(enderecosOperacionais.length)} inventariados (${fmtNum(qtdConcluidos)} concluídos)`;
    }

    const endAtual = obterEnderecoAtualObj();
    const boxDetalhe = $('#wms-detalhe-endereco-atual');
    const btnConcluir = $('#btn-concluir-endereco-atual');
    const boxEsperados = $('#wms-lista-esperados-contagem');

    if (!endAtual) {
      if (boxDetalhe) {
        boxDetalhe.innerHTML = '<span class="muted">Nenhum endereço estruturado fixado. Selecione um endereço acima ou bipe a etiqueta da prateleira (ex.: <code>LOC:CODIGO</code> ou código do endereço).</span>';
      }
      if (btnConcluir) btnConcluir.style.display = 'none';
      if (boxEsperados) boxEsperados.style.display = 'none';
      return;
    }

    const idxPos = enderecosOperacionais.findIndex(e => Number(e.id) === Number(endAtual.id)) + 1;
    const vincsEnd = cacheVinculosPorEndId.get(Number(endAtual.id)) || [];
    const mapaBips = cacheBipsPorEndEan.get(Number(endAtual.id)) || new Map();

    let skusEsperadosLidos = 0;
    for (let i = 0; i < vincsEnd.length; i++) {
      if ((mapaBips.get(vincsEnd[i].ean) || 0) > 0) skusEsperadosLidos++;
    }
    let unidadesNoEnd = 0;
    let naoPrevistosNoEnd = 0;
    const setEsp = new Set(vincsEnd.map(v => v.ean));
    for (const [ean, q] of mapaBips.entries()) {
      unidadesNoEnd += q;
      if (!setEsp.has(ean)) naoPrevistosNoEnd++;
    }

    const pctEnd = vincsEnd.length > 0
      ? (endAtual.statusContagem === 'concluido' ? 100 : Math.min(100, Math.round((skusEsperadosLidos / vincsEnd.length) * 100)))
      : (endAtual.statusContagem === 'concluido' || unidadesNoEnd > 0 ? 100 : 0);

    const badgeSt = endAtual.statusContagem === 'concluido'
      ? '<span class="badge-status OK">Concluído ✓</span>'
      : (unidadesNoEnd > 0 ? '<span class="badge-status SOBRA">Em contagem</span>' : '<span class="badge-status NAO_CONTADO">Pendente</span>');

    if (boxDetalhe) {
      boxDetalhe.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px;">
          <div>
            <span class="muted" style="font-size:12px;">Posição ${idxPos} de ${enderecosOperacionais.length}:</span>
            <code style="font-size:17px; color:#fff; margin:0 8px;"><strong>${esc(endAtual.codigo)}</strong></code>
            ${badgeSt}
            <div class="muted" style="font-size:12px; margin-top:2px;">${esc(Enderecos.formatarResumoNiveis(endAtual))}</div>
          </div>
          <div style="text-align:right; font-size:13px;">
            SKUs esperados lidos: <strong>${fmtNum(skusEsperadosLidos)} / ${fmtNum(vincsEnd.length)}</strong> |
            Unidades no endereço: <strong>${fmtNum(unidadesNoEnd)}</strong>
            ${naoPrevistosNoEnd > 0 ? ` | <span style="color:var(--warn); font-weight:700;">${fmtNum(naoPrevistosNoEnd)} não previsto(s)</span>` : ''}
          </div>
        </div>
        <div class="progresso-barra" style="height:8px;">
          <div class="progresso-fill" style="width:${pctEnd}%;"></div>
        </div>
      `;
    }

    if (btnConcluir) {
      btnConcluir.style.display = 'inline-flex';
      btnConcluir.textContent = endAtual.statusContagem === 'concluido' ? '↩ Reabrir Endereço' : '✅ Concluir Endereço';
      btnConcluir.className = endAtual.statusContagem === 'concluido' ? 'btn btn-sm' : 'btn btn-sm btn-primary';
    }

    const btnToggleEsp = $('#btn-toggle-esperados-contagem');
    if (btnToggleEsp) {
      btnToggleEsp.textContent = mostrarEsperadosEndereco
        ? `🔼 Ocultar Esperados (${vincsEnd.length})`
        : `📋 Esperados no Endereço (${vincsEnd.length})`;
    }

    if (boxEsperados) {
      if (!mostrarEsperadosEndereco) {
        boxEsperados.style.display = 'none';
      } else {
        boxEsperados.style.display = 'block';
        const tbodyEsp = $('#tbody-esperados-contagem');
        if (tbodyEsp) {
          if (vincsEnd.length === 0) {
            tbodyEsp.innerHTML = '<tr><td colspan="4" class="muted" style="text-align:center;">Nenhum produto pré-vinculado a este endereço.</td></tr>';
          } else {
            tbodyEsp.innerHTML = vincsEnd.map(v => {
              const p = cacheProdutosMapa.get(v.ean);
              const todosV = cacheVinculosPorEan.get(v.ean) || [];
              const esp = (v.qtdEsperada !== null && v.qtdEsperada !== undefined)
                ? v.qtdEsperada
                : (todosV.length === 1 && p ? p.qtdEstoque : null);
              const lido = mapaBips.get(v.ean) || 0;
              const cor = esp !== null
                ? (lido === esp ? 'color:var(--ok)' : (lido > 0 ? 'color:var(--warn)' : 'color:var(--muted)'))
                : (lido > 0 ? 'color:var(--ok)' : 'color:var(--muted)');
              return `
                <tr>
                  <td><code>${esc(p ? p.codigo : v.codigoProduto)}</code> <small class="muted">(${esc(v.ean)})</small></td>
                  <td><strong>${esc(p ? p.descricao : v.ean)}</strong></td>
                  <td style="text-align:right">${esp !== null ? fmtNum(esp) : '<span class="muted">Multi</span>'}</td>
                  <td style="text-align:right; font-weight:700; ${cor}">${fmtNum(lido)}</td>
                </tr>
              `;
            }).join('');
          }
        }
      }
    }
  }

  function renderizarMetricasDoCache() {
    $('#metric-total-pecas').textContent = fmtNum(cacheTotalPecas);
    $('#metric-prods-lidos').textContent = fmtNum(cacheTotalProdsLidos);
    $('#metric-prods-total').textContent = fmtNum(cacheTotalProdsCadastro);

    const pct = cacheTotalProdsCadastro > 0
      ? Math.min(100, Math.round((cacheTotalProdsLidos / cacheTotalProdsCadastro) * 100))
      : 0;

    $('#progresso-contagem-fill').style.width = pct + '%';
    $('#contador-recentes').textContent = `${fmtNum(cacheTotalRegistrosBip)} bipagens registradas`;
  }

  /* Exibe a tela e carrega dados do inventário ativo */
  async function aoAbrirTela() {
    await carregarPreferenciasOperador();

    inventarioAtivo = await App.obterAtivo();
    const alerta = $('#alerta-sem-inv-contagem');
    const msgSpan = $('#alerta-sem-inv-contagem-msg');
    const corpo = $('#corpo-contagem');

    if (!inventarioAtivo || inventarioAtivo.status !== 'aberto') {
      alerta.style.display = 'block';
      corpo.style.opacity = '0.3';
      corpo.style.pointerEvents = 'none';
      if (msgSpan) {
        msgSpan.innerHTML = !inventarioAtivo
          ? '<strong>Atenção:</strong> Nenhum inventário ativo. Crie ou abra um para contar.'
          : `<strong>Atenção:</strong> O inventário "${esc(inventarioAtivo.nome)}" está encerrado e bloqueado para novas leituras.`;
      }
      return;
    }

    alerta.style.display = 'none';
    corpo.style.opacity = '1';
    corpo.style.pointerEvents = 'auto';

    $('#contagem-inv-nome').textContent = inventarioAtivo.nome;
    $('#contagem-inv-status').textContent = 'Aberto';

    await sincronizarCacheMetricas();
    await carregarUltimasBipagens();
    manterFoco();
  }

  function enfileirarBipagem(ean) {
    filaLeitura.push(ean);
    if (!processandoFila) {
      drenarFilaLeitura();
    }
  }

  async function drenarFilaLeitura() {
    processandoFila = true;
    try {
      while (filaLeitura.length > 0) {
        const ean = filaLeitura.shift();
        await processarBipagem(ean);
      }
    } finally {
      processandoFila = false;
      manterFoco();
    }
  }

  /* Processamento de uma bipagem individual */
  async function processarBipagem(eanBruto) {
    if (!inventarioAtivo || inventarioAtivo.status !== 'aberto') {
      toast('Inventário encerrado ou inativo.', true);
      return;
    }

    const ean = normalizarEan(eanBruto);
    if (!ean) return;

    // 0. Verifica se é etiqueta explícita de endereço físico (LOC: / END:) antes mesmo de exigir operador
    if (typeof Enderecos !== 'undefined' && /^(END:|LOC:)/i.test(String(eanBruto ?? '').trim())) {
      const resTag = await Enderecos.resolverLeituraEtiquetaEndereco(inventarioAtivo.id, eanBruto);
      if (resTag && resTag.endereco) {
        ultimoEan = '';
        ultimoTimestamp = 0;
        if (!enderecosOperacionais.some(e => Number(e.id) === Number(resTag.endereco.id))) {
          enderecosOperacionais.push({ ...resTag.endereco, statusContagem: 'pendente' });
        }
        somSucesso();
        await selecionarEnderecoContagem(resTag.endereco.id, { exibirAviso: true });
        return;
      }
    }

    // Valida identificação do operador antes de registrar ou travar anti-duplicidade
    const opRes = await obterOperadorValidadoDaTela();
    if (!opRes) return;

    const agora = Date.now();
    const inputEan = $('#input-ean');

    // 3c. Alerta de bipagem repetida em menos de 1 segundo
    if (ean === ultimoEan && (agora - ultimoTimestamp < 1000)) {
      somRepetido();
      toast(`Bipagem repetida ignorada para "${ean}" (< 1s)`, true);
      inputEan.classList.add('bip-alerta');
      setTimeout(() => inputEan.classList.remove('bip-alerta'), 400);
      return;
    }

    // 3a. Busca produto no IndexedDB pelo índice composto inv_ean (O(log N), sem getAll!)
    const produto = await DB.getOne('produtos', 'inv_ean', [inventarioAtivo.id, ean]);

    // Se não é um EAN de produto, verifica se o leitor bipou o código de barras direto de um endereço físico
    if (!produto && typeof Enderecos !== 'undefined') {
      const resEnd = await Enderecos.resolverLeituraEtiquetaEndereco(inventarioAtivo.id, eanBruto);
      if (resEnd && resEnd.endereco) {
        ultimoEan = '';
        ultimoTimestamp = 0;
        if (!enderecosOperacionais.some(e => Number(e.id) === Number(resEnd.endereco.id))) {
          enderecosOperacionais.push({ ...resEnd.endereco, statusContagem: 'pendente' });
        }
        somSucesso();
        await selecionarEnderecoContagem(resEnd.endereco.id, { exibirAviso: true });
        return;
      }
    }

    // Bloqueia lançamentos acidentais caso o endereço atual já tenha sido marcado como concluído
    const endAtual = obterEnderecoAtualObj();
    if (endAtual && endAtual.statusContagem === 'concluido') {
      somErro();
      toast(`O endereço "${endAtual.codigo}" já foi concluído. Clique em "Reabrir Endereço" para lançar leituras nele.`, true);
      return;
    }

    ultimoEan = ean;
    ultimoTimestamp = agora;

    const qtdMultiplicador = Math.min(9999, Math.max(1, parseInt($('#campo-multiplicador').value, 10) || 1));
    const local = endAtual ? endAtual.codigo : ($('#campo-local').value.trim().toUpperCase() || '-');

    if (!produto) {
      // Código inexistente = som de erro + alerta vermelho visual
      somErro();
      exibirAlertaNaoCadastrado(ean);
      inputEan.classList.add('bip-alerta');
      setTimeout(() => inputEan.classList.remove('bip-alerta'), 400);
      return;
    }

    if (cacheInvId !== inventarioAtivo.id) {
      await sincronizarCacheMetricas();
    }

    const saldoAnterior = cachePorEan.get(produto.ean) || 0;
    const ehRecontagem = cachePorEan.has(produto.ean);
    const saldoNovo = saldoAnterior + qtdMultiplicador;
    const dataHoraIso = new Date().toISOString();

    // Código encontrado: grava a bipagem com vínculo de operador, endereço e rastreabilidade
    const novaBipagem = {
      inventarioId: inventarioAtivo.id,
      ean: produto.ean,
      codigo: produto.codigo,
      descricao: produto.descricao,
      quantidade: qtdMultiplicador,
      operador: opRes.operadorExibicao,
      operadorId: opRes.operadorId,
      operadorCodigo: opRes.operadorCodigo,
      operadorNome: opRes.operadorNome,
      tipoLancamento: ehRecontagem ? 'RECONTAGEM' : 'CONTAGEM',
      qtdAcumuladaAntes: saldoAnterior,
      qtdAcumuladaDepois: saldoNovo,
      enderecoId: endAtual ? Number(endAtual.id) : null,
      local,
      dataHora: dataHoraIso
    };

    const idBipagem = await DB.add('bipagens', novaBipagem);
    idUltimaBipagem = idBipagem;

    if (typeof Operadores !== 'undefined') {
      await Operadores.registrarEventoAuditoria({
        inventarioId: inventarioAtivo.id,
        inventarioNome: inventarioAtivo.nome,
        tipoEvento: ehRecontagem ? 'RECONTAGEM' : 'CONTAGEM_INICIAL',
        bipagemId: idBipagem,
        ean: produto.ean,
        codigo: produto.codigo,
        descricao: produto.descricao,
        local,
        operadorId: opRes.operadorId,
        operadorCodigo: opRes.operadorCodigo,
        operadorNome: opRes.operadorNome,
        operadorExibicao: opRes.operadorExibicao,
        qtdLancamentoAnterior: 0,
        qtdLancamentoNovo: qtdMultiplicador,
        saldoProdutoAnterior: saldoAnterior,
        saldoProdutoNovo: saldoNovo,
        dataHora: dataHoraIso
      });
    }

    somSucesso();
    $('#alerta-nao-cadastrado').style.display = 'none';

    // Atualiza contadores em O(1) usando o cache em memória
    cacheTotalRegistrosBip += 1;
    cacheTotalPecas += qtdMultiplicador;
    if (!ehRecontagem && cacheEansOriginais.has(produto.ean)) {
      cacheTotalProdsLidos += 1;
    }
    cachePorEan.set(produto.ean, saldoNovo);
    if (endAtual) {
      const eid = Number(endAtual.id);
      if (!cacheBipsPorEndEan.has(eid)) cacheBipsPorEndEan.set(eid, new Map());
      const m = cacheBipsPorEndEan.get(eid);
      m.set(produto.ean, (m.get(produto.ean) || 0) + qtdMultiplicador);
    }

    verificarAlertaPosicionalProduto(produto, endAtual, local);
    renderizarMetricasDoCache();
    renderizarPainelEnderecoContagem();

    exibirUltimoItemBipado(produto, saldoNovo);
    resetarMultiplicador();
    await carregarUltimasBipagens();
  }

  /* Verifica se o item bipado pertence a outro endereço físico cadastrado */
  function verificarAlertaPosicionalProduto(produto, endAtual, localInformado) {
    const boxAlertaPos = $('#alerta-posicao-contagem');
    if (!boxAlertaPos || typeof Enderecos === 'undefined') return;

    const vincs = cacheVinculosPorEan.get(produto.ean) || [];
    if (vincs.length === 0) {
      if (endAtual && (cacheVinculosPorEndId.get(Number(endAtual.id)) || []).length > 0) {
        boxAlertaPos.innerHTML = `ℹ️ <strong>Produto não previsto neste endereço:</strong> "${esc(produto.descricao)}" não possui endereço vinculado no cadastro (contabilizado em <code>${esc(endAtual.codigo)}</code>).`;
        boxAlertaPos.style.display = 'block';
      } else {
        boxAlertaPos.style.display = 'none';
      }
      return;
    }

    const estaNoEnderecoCorreto = endAtual
      ? vincs.some(v => Number(v.enderecoId) === Number(endAtual.id))
      : (localInformado && localInformado !== '-' && vincs.some(v => Enderecos.normalizarCodigoEndereco(v.enderecoCodigo) === Enderecos.normalizarCodigoEndereco(localInformado)));

    if (!estaNoEnderecoCorreto && (endAtual || (localInformado && localInformado !== '-'))) {
      const originais = vincs.map(v => v.enderecoCodigo).join(', ');
      const ondeLido = endAtual ? endAtual.codigo : localInformado;
      boxAlertaPos.innerHTML = `⚠️ <strong>Produto em endereço diferente do cadastrado!</strong> "${esc(produto.descricao)}" está vinculado a <code>${esc(originais)}</code>, mas foi bipado em <code>${esc(ondeLido)}</code>.`;
      boxAlertaPos.style.display = 'block';
    } else {
      boxAlertaPos.style.display = 'none';
    }
  }

  function resetarMultiplicador() {
    const campoMulti = $('#campo-multiplicador');
    if (campoMulti) campoMulti.value = '1';
    $$('.btn-multi').forEach(b => b.classList.toggle('ativo', b.dataset.qtd === '1'));
  }

  /* Exibe o último item bipado */
  function exibirUltimoItemBipado(produto, totalContado) {
    const card = $('#card-ultimo-item');
    $('#ultimo-item-desc').textContent = produto.descricao;
    $('#ultimo-item-ean').textContent = produto.ean;
    $('#ultimo-item-cod').textContent = produto.codigo;
    $('#ultimo-item-loc').textContent = produto.localizacao || '-';
    $('#ultimo-item-cat').textContent = produto.categoria || '-';
    $('#ultimo-item-estoque').textContent = fmtNum(produto.qtdEstoque);
    $('#ultimo-item-contado').textContent = fmtNum(totalContado);

    card.className = 'card-ultimo-item sucesso';
    card.style.display = 'block';
  }

  /* Exibe alerta visual de produto não cadastrado */
  function exibirAlertaNaoCadastrado(ean) {
    eanPendenteManual = ean;
    const alerta = $('#alerta-nao-cadastrado');
    $('#alerta-ean-texto').textContent = `EAN: ${ean} não consta no estoque. Deseja cadastrar a descrição manualmente?`;
    alerta.style.display = 'flex';

    const card = $('#card-ultimo-item');
    $('#ultimo-item-desc').textContent = 'PRODUTO NÃO CADASTRADO';
    $('#ultimo-item-ean').textContent = ean;
    $('#ultimo-item-cod').textContent = '(Não cadastrado)';
    $('#ultimo-item-loc').textContent = $('#campo-local').value || '-';
    $('#ultimo-item-cat').textContent = '-';
    $('#ultimo-item-estoque').textContent = '0';
    $('#ultimo-item-contado').textContent = fmtNum(cachePorEan.get(ean) || 0);
    card.className = 'card-ultimo-item nao-cadastrado';
    card.style.display = 'block';
  }

  /* Abre modal para registrar produto não cadastrado */
  function abrirModalManual() {
    $('#manual-ean').value = eanPendenteManual;
    $('#manual-desc').value = '';
    $('#manual-qtd').value = $('#campo-multiplicador').value || 1;
    $('#manual-local').value = $('#campo-local').value || '';
    $('#modal-manual').classList.add('aberto');
    setTimeout(() => $('#manual-desc').focus(), 50);
  }

  function fecharModalManual() {
    ultimoEan = '';
    ultimoTimestamp = 0;
    $('#modal-manual').classList.remove('aberto');
    manterFoco();
  }

  async function salvarItemManual(e) {
    e.preventDefault();
    if (!inventarioAtivo || inventarioAtivo.status !== 'aberto') {
      toast('Inventário encerrado.', true);
      return;
    }

    const opRes = await obterOperadorValidadoDaTela();
    if (!opRes) return;

    const btnSubmit = e.target.querySelector('button[type="submit"]');
    if (btnSubmit) btnSubmit.disabled = true;

    try {
      const ean = normalizarEan($('#manual-ean').value);
      const desc = $('#manual-desc').value.trim();
      const qtd = Math.min(9999, Math.max(1, parseInt($('#manual-qtd').value, 10) || 1));
      const endAtualManual = obterEnderecoAtualObj();
      if (endAtualManual && endAtualManual.statusContagem === 'concluido') {
        toast(`O endereço "${endAtualManual.codigo}" já foi concluído. Reabra-o antes de lançar itens.`, true);
        return;
      }
      const local = endAtualManual ? endAtualManual.codigo : ($('#manual-local').value.trim().toUpperCase() || '-');

      if (!ean || !desc) return;

      // Verifica se já foi cadastrado antes para não duplicar o registro em produtos
      let prodExistente = await DB.getOne('produtos', 'inv_ean', [inventarioAtivo.id, ean]);
      if (!prodExistente) {
        prodExistente = {
          inventarioId: inventarioAtivo.id,
          codigo: 'AVULSO',
          ean,
          descricao: desc,
          categoria: 'Avulsos / Manual',
          localizacao: local,
          qtdEstoque: 0,
          custoUnitario: 0,
          cadastradoNaContagem: true
        };
        await DB.add('produtos', prodExistente);
        cacheProdutosMapa.set(ean, prodExistente);
      }

      if (cacheInvId !== inventarioAtivo.id) {
        await sincronizarCacheMetricas();
      }
      const saldoAnterior = cachePorEan.get(ean) || 0;
      const ehRecontagem = cachePorEan.has(ean);
      const saldoNovo = saldoAnterior + qtd;
      const dataHoraIso = new Date().toISOString();

      const novaBipagem = {
        inventarioId: inventarioAtivo.id,
        ean,
        codigo: prodExistente.codigo || 'AVULSO',
        descricao: prodExistente.descricao || desc,
        quantidade: qtd,
        operador: opRes.operadorExibicao,
        operadorId: opRes.operadorId,
        operadorCodigo: opRes.operadorCodigo,
        operadorNome: opRes.operadorNome,
        tipoLancamento: ehRecontagem ? 'RECONTAGEM' : 'CADASTRO_AVULSO',
        qtdAcumuladaAntes: saldoAnterior,
        qtdAcumuladaDepois: saldoNovo,
        enderecoId: endAtualManual ? Number(endAtualManual.id) : null,
        local,
        dataHora: dataHoraIso
      };
      const idBip = await DB.add('bipagens', novaBipagem);
      idUltimaBipagem = idBip;

      if (typeof Operadores !== 'undefined') {
        await Operadores.registrarEventoAuditoria({
          inventarioId: inventarioAtivo.id,
          inventarioNome: inventarioAtivo.nome,
          tipoEvento: ehRecontagem ? 'RECONTAGEM' : 'CADASTRO_AVULSO',
          bipagemId: idBip,
          ean,
          codigo: prodExistente.codigo || 'AVULSO',
          descricao: prodExistente.descricao || desc,
          local,
          operadorId: opRes.operadorId,
          operadorCodigo: opRes.operadorCodigo,
          operadorNome: opRes.operadorNome,
          operadorExibicao: opRes.operadorExibicao,
          qtdLancamentoAnterior: 0,
          qtdLancamentoNovo: qtd,
          saldoProdutoAnterior: saldoAnterior,
          saldoProdutoNovo: saldoNovo,
          dataHora: dataHoraIso
        });
      }

      cacheTotalRegistrosBip += 1;
      cacheTotalPecas += qtd;
      cachePorEan.set(ean, saldoNovo);
      if (endAtualManual) {
        const eid = Number(endAtualManual.id);
        if (!cacheBipsPorEndEan.has(eid)) cacheBipsPorEndEan.set(eid, new Map());
        const m = cacheBipsPorEndEan.get(eid);
        m.set(ean, (m.get(ean) || 0) + qtd);
      }

      somSucesso();
      toast(`Item "${desc}" registrado com sucesso.`);
      $('#alerta-nao-cadastrado').style.display = 'none';
      fecharModalManual();
      resetarMultiplicador();

      exibirUltimoItemBipado(prodExistente, saldoNovo);
      renderizarMetricasDoCache();
      renderizarPainelEnderecoContagem();
      await carregarUltimasBipagens();
      manterFoco();
    } finally {
      if (btnSubmit) btnSubmit.disabled = false;
    }
  }

  /* Remove produto avulso (cadastradoNaContagem) se não restar nenhuma bipagem dele */
  async function limparProdutoAvulsoSeSemBipagens(inventarioId, ean) {
    const prod = await DB.getOne('produtos', 'inv_ean', [inventarioId, ean]);
    if (!prod || !prod.cadastradoNaContagem) return false;
    const restantes = await DB.count('bipagens', 'inv_ean', [inventarioId, ean]);
    if (restantes === 0) {
      await DB.delete('produtos', prod.id);
      return true;
    }
    return false;
  }

  /* Desfazer a última bipagem */
  async function desfazerUltimaBipagem() {
    if (!inventarioAtivo || inventarioAtivo.status !== 'aberto') return;
    if (!idUltimaBipagem) return;

    const bipagem = await DB.get('bipagens', idUltimaBipagem);
    if (!bipagem) return;

    const opRes = await obterOperadorValidadoDaTela();
    if (!opRes) return;

    if (confirm(`Desfazer a última bipagem de ${bipagem.quantidade}x "${bipagem.descricao}"?`)) {
      if (cacheInvId !== inventarioAtivo.id) {
        await sincronizarCacheMetricas();
      }
      const qtdRemovida = Number(bipagem.quantidade) || 0;
      const saldoAnterior = cachePorEan.get(bipagem.ean) || qtdRemovida;
      const saldoNovo = Math.max(0, saldoAnterior - qtdRemovida);

      await DB.delete('bipagens', idUltimaBipagem);
      if (typeof Operadores !== 'undefined') {
        await Operadores.registrarEventoAuditoria({
          inventarioId: inventarioAtivo.id,
          inventarioNome: inventarioAtivo.nome,
          tipoEvento: 'ESTORNO_LEITURA',
          bipagemId: bipagem.id,
          ean: bipagem.ean,
          codigo: bipagem.codigo,
          descricao: bipagem.descricao,
          local: bipagem.local,
          operadorId: opRes.operadorId,
          operadorCodigo: opRes.operadorCodigo,
          operadorNome: opRes.operadorNome,
          operadorExibicao: opRes.operadorExibicao,
          qtdLancamentoAnterior: qtdRemovida,
          qtdLancamentoNovo: 0,
          saldoProdutoAnterior: saldoAnterior,
          saldoProdutoNovo: saldoNovo,
          observacao: 'Desfazer última bipagem'
        });
      }
      const avulsoRemovido = await limparProdutoAvulsoSeSemBipagens(inventarioAtivo.id, bipagem.ean);
      ultimoEan = '';
      ultimoTimestamp = 0;
      toast(avulsoRemovido
        ? 'Última bipagem desfeita e item avulso sem leituras removido.'
        : 'Última bipagem desfeita com sucesso.');
      await sincronizarCacheMetricas();
      await carregarUltimasBipagens();
      manterFoco();
    }
  }

  /* Carrega a lista das últimas 20 bipagens usando cursor reverso O(20) */
  async function carregarUltimasBipagens() {
    if (!inventarioAtivo) return;

    const ultimas20 = await DB.getLast('bipagens', 'inventarioId', inventarioAtivo.id, 20);
    const tbody = $('#tbody-bipagens');
    const btnDesfazer = $('#btn-desfazer');

    if (ultimas20.length === 0) {
      btnDesfazer.style.display = 'none';
      idUltimaBipagem = null;
      tbody.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center">Nenhuma bipagem registrada neste inventário.</td></tr>';
      return;
    }

    btnDesfazer.style.display = 'inline-block';
    idUltimaBipagem = ultimas20[0].id;

    tbody.innerHTML = ultimas20.map(b => {
      const hora = b.dataHora ? new Date(b.dataHora).toLocaleTimeString('pt-BR') : '-';
      return `
        <tr>
          <td>${esc(hora)}</td>
          <td><code>${esc(b.ean)}</code></td>
          <td><strong>${esc(b.descricao)}</strong></td>
          <td>${esc(b.local || '-')}</td>
          <td>${esc(b.operador || '-')}</td>
          <td style="text-align:right"><strong>${fmtNum(b.quantidade)}</strong></td>
          <td style="text-align:center">
            <button type="button" class="btn btn-sm" data-acao="editar" data-id="${Number(b.id)}" title="Alterar quantidade" style="padding:4px 8px; font-size:13px;">✏️</button>
            <button type="button" class="btn btn-sm btn-danger" data-acao="excluir" data-id="${Number(b.id)}" title="Excluir bipagem" style="padding:4px 8px; font-size:13px;">🗑️</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  /* Abre modal customizado para editar a quantidade de uma bipagem específica */
  async function editarBipagem(id) {
    if (!inventarioAtivo || inventarioAtivo.status !== 'aberto') {
      toast('Inventário encerrado não pode ser editado.', true);
      return;
    }
    const bipagem = await DB.get('bipagens', id);
    if (!bipagem) return;

    idBipagemEditando = id;
    $('#editar-bip-desc').value = bipagem.descricao || '';
    $('#editar-bip-ean').value = bipagem.ean || '';
    $('#editar-bip-qtd').value = bipagem.quantidade;
    const elErro = $('#editar-bip-erro');
    elErro.textContent = '';
    elErro.style.display = 'none';

    $('#modal-editar-bipagem').classList.add('aberto');
    setTimeout(() => {
      const campo = $('#editar-bip-qtd');
      if (campo) {
        campo.focus();
        campo.select();
      }
    }, 50);
  }

  function fecharModalEditarBipagem() {
    idBipagemEditando = null;
    $('#modal-editar-bipagem').classList.remove('aberto');
    manterFoco();
  }

  async function salvarEdicaoBipagem(e) {
    e.preventDefault();
    if (!inventarioAtivo || inventarioAtivo.status !== 'aberto') {
      toast('Inventário encerrado não pode ser editado.', true);
      fecharModalEditarBipagem();
      return;
    }
    if (!idBipagemEditando) return;

    const campoQtd = $('#editar-bip-qtd');
    const elErro = $('#editar-bip-erro');
    const rawQtd = String(campoQtd.value ?? '').trim();
    const novaQtd = Number(rawQtd);

    if (!/^\d+$/.test(rawQtd) || !Number.isInteger(novaQtd) || novaQtd < 1 || novaQtd > 9999) {
      elErro.textContent = 'Informe um número inteiro entre 1 e 9.999.';
      elErro.style.display = 'block';
      campoQtd.focus();
      campoQtd.select();
      return;
    }

    const bipagem = await DB.get('bipagens', idBipagemEditando);
    if (!bipagem) {
      fecharModalEditarBipagem();
      return;
    }

    const opRes = await obterOperadorValidadoDaTela();
    if (!opRes) return;

    if (cacheInvId !== inventarioAtivo.id) {
      await sincronizarCacheMetricas();
    }
    const qtdAnterior = Number(bipagem.quantidade) || 0;
    const saldoAnterior = cachePorEan.get(bipagem.ean) || qtdAnterior;
    const saldoNovo = Math.max(0, saldoAnterior - qtdAnterior + novaQtd);
    const dataHoraIso = new Date().toISOString();

    bipagem.quantidade = novaQtd;
    bipagem.editadoPor = opRes.operadorExibicao;
    bipagem.editadoEm = dataHoraIso;
    await DB.put('bipagens', bipagem);

    if (typeof Operadores !== 'undefined' && qtdAnterior !== novaQtd) {
      await Operadores.registrarEventoAuditoria({
        inventarioId: inventarioAtivo.id,
        inventarioNome: inventarioAtivo.nome,
        tipoEvento: 'EDICAO_QUANTIDADE',
        bipagemId: bipagem.id,
        ean: bipagem.ean,
        codigo: bipagem.codigo,
        descricao: bipagem.descricao,
        local: bipagem.local,
        operadorId: opRes.operadorId,
        operadorCodigo: opRes.operadorCodigo,
        operadorNome: opRes.operadorNome,
        operadorExibicao: opRes.operadorExibicao,
        qtdLancamentoAnterior: qtdAnterior,
        qtdLancamentoNovo: novaQtd,
        saldoProdutoAnterior: saldoAnterior,
        saldoProdutoNovo: saldoNovo,
        dataHora: dataHoraIso
      });
    }

    ultimoEan = '';
    ultimoTimestamp = 0;
    fecharModalEditarBipagem();
    toast('Quantidade atualizada e registrada no histórico.');
    await sincronizarCacheMetricas();
    await carregarUltimasBipagens();
    manterFoco();
  }

  /* Exclui uma bipagem específica */
  async function excluirBipagem(id) {
    if (!inventarioAtivo || inventarioAtivo.status !== 'aberto') {
      toast('Inventário encerrado não pode ser editado.', true);
      return;
    }
    const bipagem = await DB.get('bipagens', id);
    if (!bipagem) return;

    const opRes = await obterOperadorValidadoDaTela();
    if (!opRes) return;

    if (confirm(`Excluir esta leitura de ${bipagem.quantidade}x "${bipagem.descricao}"?`)) {
      if (cacheInvId !== inventarioAtivo.id) {
        await sincronizarCacheMetricas();
      }
      const qtdRemovida = Number(bipagem.quantidade) || 0;
      const saldoAnterior = cachePorEan.get(bipagem.ean) || qtdRemovida;
      const saldoNovo = Math.max(0, saldoAnterior - qtdRemovida);

      await DB.delete('bipagens', id);
      if (typeof Operadores !== 'undefined') {
        await Operadores.registrarEventoAuditoria({
          inventarioId: inventarioAtivo.id,
          inventarioNome: inventarioAtivo.nome,
          tipoEvento: 'ESTORNO_LEITURA',
          bipagemId: bipagem.id,
          ean: bipagem.ean,
          codigo: bipagem.codigo,
          descricao: bipagem.descricao,
          local: bipagem.local,
          operadorId: opRes.operadorId,
          operadorCodigo: opRes.operadorCodigo,
          operadorNome: opRes.operadorNome,
          operadorExibicao: opRes.operadorExibicao,
          qtdLancamentoAnterior: qtdRemovida,
          qtdLancamentoNovo: 0,
          saldoProdutoAnterior: saldoAnterior,
          saldoProdutoNovo: saldoNovo,
          observacao: 'Exclusão manual de leitura'
        });
      }
      const avulsoRemovido = await limparProdutoAvulsoSeSemBipagens(inventarioAtivo.id, bipagem.ean);
      ultimoEan = '';
      ultimoTimestamp = 0;
      toast(avulsoRemovido
        ? 'Leitura excluída e item avulso sem leituras removido.'
        : 'Leitura excluída.');
      await sincronizarCacheMetricas();
      await carregarUltimasBipagens();
      manterFoco();
    }
  }

  /* 3c. Simulação em lote com bipagens_teste.txt */
  async function simularContagemArquivo(file) {
    if (!inventarioAtivo || inventarioAtivo.status !== 'aberto') {
      toast('Selecione um inventário aberto para simular a contagem.', true);
      return;
    }

    const opRes = await obterOperadorValidadoDaTela();
    if (!opRes) {
      $('#input-simular-txt').value = '';
      $('#modal-simular').classList.remove('aberto');
      return;
    }

    const boxProgresso = $('#box-progresso-simulacao');
    const fill = $('#simulacao-fill');
    const txt = $('#simulacao-txt');
    boxProgresso.style.display = 'block';
    definirOperacaoEmAndamento(true);

    try {
      txt.textContent = 'Carregando cadastro de produtos em memória...';
      fill.style.width = '10%';
      await new Promise(r => setTimeout(r, 20));

      const produtos = await DB.getAll('produtos', 'inventarioId', inventarioAtivo.id);
      const mapaProdutos = new Map();
      for (let i = 0; i < produtos.length; i++) {
        mapaProdutos.set(produtos[i].ean, produtos[i]);
      }

      txt.textContent = 'Lendo arquivo de bipagens...';
      fill.style.width = '25%';

      const texto = await file.text();
      const linhas = texto.split(/\r?\n/).map(l => normalizarEan(l)).filter(Boolean);

      if (linhas.length === 0) {
        throw new Error('O arquivo de bipagens está vazio.');
      }

      txt.textContent = `Preparando ${fmtNum(linhas.length)} leituras...`;
      fill.style.width = '35%';
      await new Promise(r => setTimeout(r, 10));

      const local = $('#campo-local').value.trim().toUpperCase() || 'SIMULAÇÃO';
      const agoraIso = new Date().toISOString();

      const loteBipagens = new Array(linhas.length);
      const TAM_PREP = 10000;
      for (let i = 0; i < linhas.length; i++) {
        const ean = linhas[i];
        const prod = mapaProdutos.get(ean);
        loteBipagens[i] = {
          inventarioId: inventarioAtivo.id,
          ean,
          codigo: prod ? prod.codigo : 'INEXISTENTE',
          descricao: prod ? prod.descricao : '(Item não cadastrado)',
          quantidade: 1,
          operador: opRes.operadorExibicao,
          operadorId: opRes.operadorId,
          operadorCodigo: opRes.operadorCodigo,
          operadorNome: opRes.operadorNome,
          local,
          dataHora: agoraIso
        };
        if (i > 0 && i % TAM_PREP === 0) {
          await new Promise(r => setTimeout(r, 0));
        }
      }

      txt.textContent = 'Gravando bipagens no IndexedDB...';
      fill.style.width = '45%';

      await DB.addMany('bipagens', loteBipagens, (feitos, total) => {
        const pct = 45 + Math.round((feitos / total) * 53);
        fill.style.width = pct + '%';
        txt.textContent = `Gravando: ${fmtNum(feitos)} de ${fmtNum(total)} bipagens...`;
      });

      if (typeof Operadores !== 'undefined') {
        await Operadores.registrarEventoAuditoria({
          inventarioId: inventarioAtivo.id,
          inventarioNome: inventarioAtivo.nome,
          tipoEvento: 'SIMULACAO_LOTE',
          ean: '(LOTE)',
          codigo: 'LOTE',
          descricao: `Simulação em lote (${file.name})`,
          local,
          operadorId: opRes.operadorId,
          operadorCodigo: opRes.operadorCodigo,
          operadorNome: opRes.operadorNome,
          operadorExibicao: opRes.operadorExibicao,
          qtdLancamentoAnterior: 0,
          qtdLancamentoNovo: loteBipagens.length,
          saldoProdutoAnterior: 0,
          saldoProdutoNovo: loteBipagens.length,
          dataHora: agoraIso
        });
      }

      fill.style.width = '100%';
      txt.textContent = 'Simulação concluída com sucesso!';
      somSucesso();

      await new Promise(r => setTimeout(r, 300));
      boxProgresso.style.display = 'none';
      $('#modal-simular').classList.remove('aberto');
      $('#input-simular-txt').value = '';
      definirOperacaoEmAndamento(false);

      toast(`Simulação concluída: ${fmtNum(loteBipagens.length)} leituras registradas!`);
      await sincronizarCacheMetricas();
      await carregarUltimasBipagens();
      manterFoco();
    } catch (err) {
      console.error(err);
      boxProgresso.style.display = 'none';
      $('#input-simular-txt').value = '';
      definirOperacaoEmAndamento(false);
      toast('Erro na simulação: ' + err.message, true);
    }
  }

  return {
    inicializar,
    aoAbrirTela,
    atualizarSeletorOperadores,
    carregarPreferenciasOperador,
    salvarPreferenciasOperador,
    selecionarEnderecoContagem,
    navegarEnderecoSequencial,
    alternarConclusaoEnderecoAtual,
    desfazerUltimaBipagem,
    editarBipagem,
    excluirBipagem,
    processarBipagem,
    simularContagemArquivo,
    sincronizarCacheMetricas
  };
})();

document.addEventListener('DOMContentLoaded', () => {
  Contagem.inicializar();
  UI.aoMudarTela((tela) => {
    if (tela === 'contagem') {
      Contagem.aoAbrirTela();
    }
  });
});
