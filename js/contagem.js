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
    } catch (err) {
      console.error('Erro ao carregar preferências de operador:', err);
    }
  }

  async function salvarPreferenciasOperador() {
    try {
      const campoOp = $('#campo-operador');
      const campoLoc = $('#campo-local');
      const operador = campoOp ? campoOp.value.trim() : '';
      const local = campoLoc ? campoLoc.value.trim().toUpperCase() : '';
      await DB.put('configuracoes', { chave: 'pref_operador', valor: operador });
      await DB.put('configuracoes', { chave: 'pref_local', valor: local });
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
    $('#campo-operador').addEventListener('change', salvarPreferenciasOperador);
    $('#campo-local').addEventListener('change', salvarPreferenciasOperador);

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
    for (let i = 0; i < prods.length; i++) {
      if (!prods[i].cadastradoNaContagem) {
        cacheEansOriginais.add(prods[i].ean);
      }
    }
    cacheTotalProdsCadastro = cacheEansOriginais.size;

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
    }
    cacheInvId = invId;
    renderizarMetricasDoCache();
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

    ultimoEan = ean;
    ultimoTimestamp = agora;

    const qtdMultiplicador = Math.min(9999, Math.max(1, parseInt($('#campo-multiplicador').value, 10) || 1));
    const operador = $('#campo-operador').value.trim() || 'Padrão';
    const local = $('#campo-local').value.trim().toUpperCase() || '-';

    // 3a. Busca produto no IndexedDB pelo índice composto inv_ean (O(log N), sem getAll!)
    const produto = await DB.getOne('produtos', 'inv_ean', [inventarioAtivo.id, ean]);

    if (!produto) {
      // Código inexistente = som de erro + alerta vermelho visual
      somErro();
      exibirAlertaNaoCadastrado(ean);
      inputEan.classList.add('bip-alerta');
      setTimeout(() => inputEan.classList.remove('bip-alerta'), 400);
      return;
    }

    // Código encontrado: grava a bipagem
    const novaBipagem = {
      inventarioId: inventarioAtivo.id,
      ean: produto.ean,
      codigo: produto.codigo,
      descricao: produto.descricao,
      quantidade: qtdMultiplicador,
      operador,
      local,
      dataHora: new Date().toISOString()
    };

    const idBipagem = await DB.add('bipagens', novaBipagem);
    idUltimaBipagem = idBipagem;

    somSucesso();
    $('#alerta-nao-cadastrado').style.display = 'none';

    // Atualiza contadores em O(1) usando o cache em memória
    if (cacheInvId !== inventarioAtivo.id) {
      await sincronizarCacheMetricas();
    } else {
      cacheTotalRegistrosBip += 1;
      cacheTotalPecas += qtdMultiplicador;
      if (!cachePorEan.has(produto.ean) && cacheEansOriginais.has(produto.ean)) {
        cacheTotalProdsLidos += 1;
      }
      const novoAcumulado = (cachePorEan.get(produto.ean) || 0) + qtdMultiplicador;
      cachePorEan.set(produto.ean, novoAcumulado);
      renderizarMetricasDoCache();
    }

    const totalContadoItem = cachePorEan.get(produto.ean) || qtdMultiplicador;
    exibirUltimoItemBipado(produto, totalContadoItem);
    resetarMultiplicador();
    await carregarUltimasBipagens();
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
    $('#modal-manual').classList.remove('aberto');
    manterFoco();
  }

  async function salvarItemManual(e) {
    e.preventDefault();
    if (!inventarioAtivo || inventarioAtivo.status !== 'aberto') {
      toast('Inventário encerrado.', true);
      return;
    }

    const btnSubmit = e.target.querySelector('button[type="submit"]');
    if (btnSubmit) btnSubmit.disabled = true;

    try {
      const ean = normalizarEan($('#manual-ean').value);
      const desc = $('#manual-desc').value.trim();
      const qtd = Math.min(9999, Math.max(1, parseInt($('#manual-qtd').value, 10) || 1));
      const local = $('#manual-local').value.trim().toUpperCase() || '-';
      const operador = $('#campo-operador').value.trim() || 'Padrão';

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
      }

      const novaBipagem = {
        inventarioId: inventarioAtivo.id,
        ean,
        codigo: prodExistente.codigo || 'AVULSO',
        descricao: prodExistente.descricao || desc,
        quantidade: qtd,
        operador,
        local,
        dataHora: new Date().toISOString()
      };
      const idBip = await DB.add('bipagens', novaBipagem);
      idUltimaBipagem = idBip;

      cacheTotalRegistrosBip += 1;
      cacheTotalPecas += qtd;
      const totalAcum = (cachePorEan.get(ean) || 0) + qtd;
      cachePorEan.set(ean, totalAcum);

      somSucesso();
      toast(`Item "${desc}" registrado com sucesso.`);
      $('#alerta-nao-cadastrado').style.display = 'none';
      fecharModalManual();
      resetarMultiplicador();

      exibirUltimoItemBipado(prodExistente, totalAcum);
      renderizarMetricasDoCache();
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

    if (confirm(`Desfazer a última bipagem de ${bipagem.quantidade}x "${bipagem.descricao}"?`)) {
      await DB.delete('bipagens', idUltimaBipagem);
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

    bipagem.quantidade = novaQtd;
    await DB.put('bipagens', bipagem);
    ultimoEan = '';
    ultimoTimestamp = 0;
    fecharModalEditarBipagem();
    toast('Quantidade atualizada com sucesso.');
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

    if (confirm(`Excluir esta leitura de ${bipagem.quantidade}x "${bipagem.descricao}"?`)) {
      await DB.delete('bipagens', id);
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

      const operador = $('#campo-operador').value.trim() || 'Simulador';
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
          operador,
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
    carregarPreferenciasOperador,
    salvarPreferenciasOperador,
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
