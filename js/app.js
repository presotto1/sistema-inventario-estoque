/* Inicialização, tela Início (inventários) e Configurações/Backup. */
const App = (() => {
  const { $, esc, toast, formatarData, fmtNum, definirOperacaoEmAndamento } = UI;

  let idParaExcluir = null;
  let nomeParaExcluir = '';

  /* ---------- inventário ativo (guardado em configuracoes) ---------- */
  async function obterAtivo() {
    const cfg = await DB.get('configuracoes', 'inventarioAtivo');
    if (!cfg) return null;
    return (await DB.get('inventarios', cfg.valor)) || null;
  }

  const definirAtivo = (id) => DB.put('configuracoes', { chave: 'inventarioAtivo', valor: id });
  const limparAtivo = () => DB.delete('configuracoes', 'inventarioAtivo');

  async function contadores(id) {
    const produtos = await DB.count('produtos', 'inventarioId', id);
    const bipagens = await DB.count('bipagens', 'inventarioId', id);
    return { produtos, bipagens };
  }

  /* ---------- ações ---------- */
  async function criarInventario(nome, data, opcoesExtras = {}) {
    const registro = {
      nome,
      data,
      status: 'aberto',
      criadoEm: new Date().toISOString(),
      encerradoEm: null
    };
    if (opcoesExtras && opcoesExtras.escopoEndereco) {
      registro.escopoEndereco = opcoesExtras.escopoEndereco;
    }
    const id = await DB.add('inventarios', registro);
    await definirAtivo(id);
    return id;
  }

  async function abrirInventario(id) {
    await definirAtivo(id);
  }

  async function encerrarInventario(id) {
    const inv = await DB.get('inventarios', id);
    if (!inv) return;
    inv.status = 'encerrado';
    inv.encerradoEm = new Date().toISOString();
    await DB.put('inventarios', inv);
    // Mantém o inventário encerrado selecionado para consulta imediata em Divergências e Relatórios
  }

  async function excluirInventario(id) {
    await DB.deleteAtomic({
      porIndice: [
        { store: 'bipagens', indice: 'inventarioId', valor: id },
        { store: 'ajustesContagem', indice: 'inventarioId', valor: id },
        { store: 'produtos', indice: 'inventarioId', valor: id },
        { store: 'logs', indice: 'inventarioId', valor: id },
        { store: 'vinculosEndereco', indice: 'inventarioId', valor: id },
        { store: 'enderecosInventario', indice: 'inventarioId', valor: id }
      ],
      porChave: [
        { store: 'inventarios', chave: id },
        { store: 'configuracoes', chave: `pref_end_atual_${id}` }
      ],
      limparConfigSeIgual: [
        { store: 'configuracoes', chave: 'inventarioAtivo', valorEsperado: id }
      ]
    });
  }

  async function abrirModalExcluir(id) {
    const inv = await DB.get('inventarios', id);
    if (!inv) return;
    idParaExcluir = id;
    nomeParaExcluir = inv.nome;
    $('#excluir-msg').innerHTML = `Isto apaga <strong>"${esc(inv.nome)}"</strong> com todos os produtos e bipagens. Não há como desfazer. Exporte um backup antes, se precisar.`;
    const campo = $('#excluir-senha');
    campo.type = 'text';
    campo.placeholder = inv.nome;
    campo.value = '';

    const label = campo.closest('label');
    if (label) {
      label.childNodes[0].nodeValue = 'Digite o nome do inventário para confirmar ';
    }

    const erro = $('#excluir-erro');
    erro.textContent = 'O nome digitado não confere com o inventário.';
    erro.style.display = 'none';

    $('#modal-excluir').classList.add('aberto');
    campo.focus();
  }

  function fecharModalExcluir() {
    idParaExcluir = null;
    nomeParaExcluir = '';
    const campo = $('#excluir-senha');
    if (campo) campo.value = '';
    $('#modal-excluir').classList.remove('aberto');
  }

  /* ---------- renderização da tela Início ---------- */
  async function renderInicio() {
    const ativo = await obterAtivo();
    const card = $('#ativo-card');

    if (!ativo) {
      card.innerHTML = `<h2>Inventário ativo</h2>
        <p class="muted">Nenhum inventário ativo. Crie um novo ou abra um da lista abaixo.</p>`;
      $('#topbar-ativo').textContent = '';
    } else {
      const c = await contadores(ativo.id);
      const aberto = ativo.status === 'aberto';
      const escopoTxt = ativo.escopoEndereco && ativo.escopoEndereco.modo && ativo.escopoEndereco.modo !== 'geral'
        ? ` · Escopo: ${ativo.escopoEndereco.modo === 'parcial' ? 'Parcial por Endereço' : 'Completo por Endereço'}`
        : '';
      card.innerHTML = `
        <h2>Inventário em foco</h2>
        <div class="ativo-nome">${esc(ativo.nome)}
          <span class="badge badge-${esc(ativo.status)}">${aberto ? 'Aberto' : 'Encerrado (Somente Leitura)'}</span></div>
        <div class="muted">Data: ${formatarData(ativo.data)}${esc(escopoTxt)}</div>
        <div class="contadores">
          <div class="contador"><b>${fmtNum(c.produtos)}</b>Produtos</div>
          <div class="contador"><b>${fmtNum(c.bipagens)}</b>Leituras registradas</div>
        </div>
        <div class="acoes">
          ${aberto
            ? `<button class="btn btn-primary" data-acao="ir-contagem">Ir para Contagem</button>
               <button class="btn" data-acao="ir-enderecos">📍 Endereços</button>
               <button class="btn" data-acao="ir-divergencias">Ver Divergências</button>
               <button class="btn btn-danger" data-acao="encerrar" data-id="${Number(ativo.id)}">Encerrar inventário</button>`
            : `<button class="btn btn-primary" data-acao="ir-divergencias">Ver Divergências</button>
               <button class="btn" data-acao="ir-enderecos">📍 Endereços</button>
               <button class="btn" data-acao="ir-relatorios">Exportar Relatórios</button>`}
        </div>`;
      $('#topbar-ativo').textContent = ativo.nome;
    }

    const todos = (await DB.getAll('inventarios')).sort((a, b) => b.id - a.id);
    const lista = $('#lista-inv');
    if (!todos.length) {
      lista.innerHTML = '<p class="muted">Nenhum inventário criado ainda.</p>';
      if (typeof Dashboard !== 'undefined') await Dashboard.atualizar();
      return;
    }
    lista.innerHTML = todos.map(i => {
      const ehAtivo = ativo && ativo.id === i.id;
      return `<div class="lista-item">
        <div><strong>${esc(i.nome)}</strong>
          <span class="badge badge-${esc(i.status)}">${i.status === 'aberto' ? 'Aberto' : 'Encerrado'}</span><br>
          <span class="muted">${formatarData(i.data)}</span></div>
        <div style="display:flex; gap:8px; align-items:center;">
          ${ehAtivo
            ? '<span class="muted" style="font-weight:600;">Selecionado</span>'
            : `<button class="btn btn-sm" data-acao="abrir" data-id="${Number(i.id)}">Selecionar</button>`}
          <button class="btn btn-sm btn-danger" data-acao="excluir-inv" data-id="${Number(i.id)}">Excluir</button>
        </div>
      </div>`;
    }).join('');

    if (typeof Dashboard !== 'undefined') {
      await Dashboard.atualizar();
    }
  }

  function ligarEventosInicio() {
    $('#inv-data').value = new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD local

    const btnDemo = $('#btn-carregar-demo');
    if (btnDemo) {
      btnDemo.addEventListener('click', carregarDemonstracao);
    }

    $('#form-novo').addEventListener('submit', async (e) => {
      e.preventDefault();
      const nome = $('#inv-nome').value.trim();
      const data = $('#inv-data').value;
      if (!nome || !data) return;
      const ativo = await obterAtivo();
      if (ativo && ativo.status === 'aberto' &&
          !confirm(`O inventário "${ativo.nome}" continua aberto. Criar um novo e torná-lo o ativo?`)) return;
      await criarInventario(nome, data);
      $('#inv-nome').value = '';
      toast('Inventário criado.');
      renderInicio();
    });

    $('#btn-cancelar-excluir').addEventListener('click', fecharModalExcluir);

    $('#form-excluir').addEventListener('submit', async (e) => {
      e.preventDefault();
      const campo = $('#excluir-senha');
      if (campo.value.trim() !== (nomeParaExcluir || '').trim()) {
        const erro = $('#excluir-erro');
        erro.textContent = 'O nome digitado não confere com o inventário.';
        erro.style.display = 'block';
        campo.focus();
        campo.select();
        return;
      }
      definirOperacaoEmAndamento(true);
      try {
        await excluirInventario(idParaExcluir);
        fecharModalExcluir();
        toast('Inventário excluído.');
        await renderInicio();
      } catch (err) {
        toast('Erro ao excluir inventário: ' + err.message, true);
      } finally {
        definirOperacaoEmAndamento(false);
      }
    });

    $('#tela-inicio').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-acao]');
      if (!btn) return;
      const id = Number(btn.dataset.id);
      switch (btn.dataset.acao) {
        case 'abrir':
          await abrirInventario(id);
          toast('Inventário selecionado.');
          renderInicio();
          break;
        case 'encerrar':
          if (confirm('Encerrar e aprovar este inventário? Ele ficará bloqueado para novas importações ou bipagens.')) {
            await encerrarInventario(id);
            await renderInicio();
            if (confirm('Inventário encerrado com sucesso.\n\nDeseja baixar o backup JSON de segurança agora?')) {
              await exportarBackupJson();
            } else {
              toast('Inventário encerrado e bloqueado para edições.');
            }
          }
          break;
        case 'excluir-inv':
          await abrirModalExcluir(id);
          break;
        case 'ir-contagem':
          UI.mostrar('contagem');
          break;
        case 'ir-enderecos':
          UI.mostrar('enderecos');
          break;
        case 'ir-divergencias':
          UI.mostrar('divergencias');
          break;
        case 'ir-relatorios':
          UI.mostrar('relatorios');
          break;
      }
    });
  }

  /* ---------- Configurações, Backup e Teste de Carga 50k/100k ---------- */
  function ligarEventosConfiguracoes() {
    const btnExportarBackup = $('#btn-exportar-backup');
    const btnImportarBackup = $('#btn-importar-backup');
    const inputBackup = $('#input-arquivo-backup');
    const btnGerar50k100k = $('#btn-gerar-carga-50k');

    if (btnExportarBackup) {
      btnExportarBackup.addEventListener('click', exportarBackupJson);
    }
    if (btnImportarBackup && inputBackup) {
      btnImportarBackup.addEventListener('click', () => inputBackup.click());
      inputBackup.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          importarBackupJson(e.target.files[0]);
        }
      });
    }
    if (btnGerar50k100k) {
      btnGerar50k100k.addEventListener('click', gerarTesteCarga50k100k);
    }
  }

  /* Valida rigorosamente a estrutura, tipos e integridade referencial do arquivo de backup */
  function validarBackupJson(dados) {
    if (!dados || typeof dados !== 'object') {
      throw new Error('Arquivo de backup inválido ou vazio.');
    }

    // Validação de versaoSchema (mantendo compatibilidade com backups antigos sem o campo)
    const versaoAtualSchema = DB.VERSAO || 1;
    if (dados.versaoSchema !== undefined && dados.versaoSchema !== null) {
      if (typeof dados.versaoSchema !== 'number' || !Number.isInteger(dados.versaoSchema) || dados.versaoSchema < 1) {
        throw new Error('Arquivo corrompido: campo "versaoSchema" inválido.');
      }
      if (dados.versaoSchema > versaoAtualSchema) {
        throw new Error(
          `Backup incompatível: gerado em uma versão futura do sistema (versaoSchema ${dados.versaoSchema}, versão atual suportada: ${versaoAtualSchema}). Atualize o sistema antes de restaurar.`
        );
      }
    }

    const tabelasObrigatorias = ['inventarios', 'produtos', 'bipagens', 'configuracoes'];
    for (const tab of tabelasObrigatorias) {
      if (!Array.isArray(dados[tab])) {
        throw new Error(`Arquivo corrompido: tabela "${tab}" ausente ou inválida.`);
      }
    }

    // As stores logs, operadores, endereçamento e ajustesContagem são opcionais para manter compatibilidade com backups v1/v2/v3 legados
    const storesOpcionais = ['logs', 'operadores', 'enderecos', 'vinculosEndereco', 'enderecosInventario', 'ajustesContagem'];
    for (const stOpt of storesOpcionais) {
      if (dados[stOpt] !== undefined && !Array.isArray(dados[stOpt])) {
        throw new Error(`Arquivo corrompido: tabela "${stOpt}" deve ser uma lista.`);
      }
      if (!dados[stOpt]) {
        dados[stOpt] = [];
      }
    }

    // 1. Validação de IDs numéricos nos inventários
    const idsInventarios = new Set();
    for (let i = 0; i < dados.inventarios.length; i++) {
      const inv = dados.inventarios[i];
      if (typeof inv.id !== 'number' || !Number.isFinite(inv.id)) {
        throw new Error(`Inventário na posição ${i + 1} possui ID numérico inválido.`);
      }
      idsInventarios.add(inv.id);
    }

    // 2. Validação dos produtos (ID numérico e integridade referencial de inventarioId)
    for (let i = 0; i < dados.produtos.length; i++) {
      const prod = dados.produtos[i];
      if (typeof prod.id !== 'number' || !Number.isFinite(prod.id)) {
        throw new Error(`Produto na posição ${i + 1} possui ID numérico inválido.`);
      }
      if (!idsInventarios.has(prod.inventarioId)) {
        throw new Error(`Produto "${prod.descricao || prod.codigo || prod.id}" aponta para inventário inexistente (ID ${prod.inventarioId}).`);
      }
    }

    // 3. Validação das bipagens (ID numérico e integridade referencial de inventarioId)
    for (let i = 0; i < dados.bipagens.length; i++) {
      const bip = dados.bipagens[i];
      if (typeof bip.id !== 'number' || !Number.isFinite(bip.id)) {
        throw new Error(`Bipagem na posição ${i + 1} possui ID numérico inválido.`);
      }
      if (!idsInventarios.has(bip.inventarioId)) {
        throw new Error(`Bipagem de EAN "${bip.ean}" aponta para inventário inexistente (ID ${bip.inventarioId}).`);
      }
    }

    // 4. Validação de logs (se houver, cada registro deve ter ID numérico)
    for (let i = 0; i < dados.logs.length; i++) {
      const log = dados.logs[i];
      if (typeof log.id !== 'number' || !Number.isFinite(log.id)) {
        throw new Error(`Registro de log na posição ${i + 1} possui ID numérico inválido.`);
      }
    }

    // 5. Validação de operadores (se houver, ID numérico, código único e nome válido)
    const codigosOpVistos = new Set();
    for (let i = 0; i < dados.operadores.length; i++) {
      const op = dados.operadores[i];
      if (typeof op.id !== 'number' || !Number.isFinite(op.id)) {
        throw new Error(`Operador na posição ${i + 1} possui ID numérico inválido.`);
      }
      const cod = String(op.codigo ?? '').trim().toUpperCase();
      if (!cod || !String(op.nome ?? '').trim()) {
        throw new Error(`Operador na posição ${i + 1} possui código ou nome vazio.`);
      }
      if (codigosOpVistos.has(cod)) {
        throw new Error(`Operador duplicado no backup: código "${cod}".`);
      }
      codigosOpVistos.add(cod);
    }

    // 6. Validação de endereços e vínculos (se houver, garantindo todas as chaves únicas antes de limpar o banco)
    const idsEnderecos = new Set();
    const codigosEndVistos = new Set();
    const chavesEstruturaVistas = new Set();
    for (let i = 0; i < dados.enderecos.length; i++) {
      const end = dados.enderecos[i];
      if (typeof end.id !== 'number' || !Number.isFinite(end.id)) {
        throw new Error(`Endereço na posição ${i + 1} possui ID numérico inválido.`);
      }
      const codEnd = String(end.codigo ?? '').trim().toUpperCase();
      if (!codEnd) {
        throw new Error(`Endereço na posição ${i + 1} possui código vazio.`);
      }
      if (codigosEndVistos.has(codEnd)) {
        throw new Error(`Endereço duplicado no backup: "${codEnd}".`);
      }
      if (!end.chaveEstrutura) {
        end.chaveEstrutura = typeof Enderecos !== 'undefined'
          ? Enderecos.montarChaveEstrutura(end, codEnd)
          : `COD|${codEnd}`;
      }
      if (chavesEstruturaVistas.has(end.chaveEstrutura)) {
        throw new Error(`Combinação estrutural de níveis duplicada no backup para o endereço "${codEnd}".`);
      }
      codigosEndVistos.add(codEnd);
      chavesEstruturaVistas.add(end.chaveEstrutura);
      idsEnderecos.add(end.id);
    }

    const eansPorInv = new Map();
    for (let i = 0; i < dados.produtos.length; i++) {
      const p = dados.produtos[i];
      if (!eansPorInv.has(p.inventarioId)) eansPorInv.set(p.inventarioId, new Set());
      eansPorInv.get(p.inventarioId).add(String(p.ean ?? ''));
    }

    const vinculosUnicosVistos = new Set();
    for (let i = 0; i < dados.vinculosEndereco.length; i++) {
      const v = dados.vinculosEndereco[i];
      if (typeof v.id !== 'number' || !Number.isFinite(v.id)) {
        throw new Error(`Vínculo de endereço na posição ${i + 1} possui ID numérico inválido.`);
      }
      if (!idsInventarios.has(v.inventarioId) || !idsEnderecos.has(v.enderecoId)) {
        throw new Error(`Vínculo de endereço na posição ${i + 1} aponta para inventário ou endereço inexistente.`);
      }
      const eansInv = eansPorInv.get(v.inventarioId);
      if (!eansInv || !eansInv.has(String(v.ean ?? ''))) {
        throw new Error(`Vínculo de endereço na posição ${i + 1} aponta para EAN "${v.ean}" inexistente no inventário.`);
      }
      const chVinc = `${v.inventarioId}|${v.ean}|${v.enderecoId}`;
      if (vinculosUnicosVistos.has(chVinc)) {
        throw new Error(`Vínculo duplicado no backup para o EAN "${v.ean}" no endereço ID ${v.enderecoId}.`);
      }
      vinculosUnicosVistos.add(chVinc);
    }

    const escoposUnicosVistos = new Set();
    for (let i = 0; i < dados.enderecosInventario.length; i++) {
      const ei = dados.enderecosInventario[i];
      if (typeof ei.id !== 'number' || !Number.isFinite(ei.id)) {
        throw new Error(`Escopo de endereço na posição ${i + 1} possui ID numérico inválido.`);
      }
      if (!idsInventarios.has(ei.inventarioId) || !idsEnderecos.has(ei.enderecoId)) {
        throw new Error(`Escopo de endereço na posição ${i + 1} aponta para inventário ou endereço inexistente.`);
      }
      const chEsc = `${ei.inventarioId}|${ei.enderecoId}`;
      if (escoposUnicosVistos.has(chEsc)) {
        throw new Error(`Escopo de endereço duplicado no backup (inventário ${ei.inventarioId}, endereço ${ei.enderecoId}).`);
      }
      escoposUnicosVistos.add(chEsc);
    }

    // 7. Validação de ajustes e estornos de contagem (se houver)
    const mapaBipagensPorId = new Map(dados.bipagens.map(b => [b.id, b]));
    const idsAjustesVistos = new Set();
    const estornosBipVistos = new Set();
    for (let i = 0; i < dados.ajustesContagem.length; i++) {
      const aj = dados.ajustesContagem[i];
      if (typeof aj.id !== 'number' || !Number.isFinite(aj.id)) {
        throw new Error(`Ajuste de contagem na posição ${i + 1} possui ID numérico inválido.`);
      }
      if (idsAjustesVistos.has(aj.id)) {
        throw new Error(`Ajuste de contagem duplicado no backup (ID ${aj.id}).`);
      }
      idsAjustesVistos.add(aj.id);
      if (!idsInventarios.has(aj.inventarioId)) {
        throw new Error(`Ajuste de contagem na posição ${i + 1} aponta para inventário inexistente (ID ${aj.inventarioId}).`);
      }
      if (!aj.ean || typeof aj.ean !== 'string' || !aj.ean.trim()) {
        throw new Error(`Ajuste de contagem na posição ${i + 1} possui EAN vazio ou inválido.`);
      }
      if (aj.tipoEvento !== 'AJUSTE_MANUAL' && aj.tipoEvento !== 'ESTORNO_BIPAGEM') {
        throw new Error(`Ajuste de contagem na posição ${i + 1} possui tipoEvento inválido: "${aj.tipoEvento}".`);
      }
      if (typeof aj.diferenca !== 'number' || !Number.isInteger(aj.diferenca) || aj.diferenca === 0) {
        throw new Error(`Ajuste de contagem na posição ${i + 1} possui diferença inválida.`);
      }
      if (aj.tipoEvento === 'ESTORNO_BIPAGEM') {
        const bipOrigId = aj.bipagemOriginalId;
        const bipOrig = typeof bipOrigId === 'number' ? mapaBipagensPorId.get(bipOrigId) : null;
        if (!bipOrig) {
          throw new Error(`Estorno na posição ${i + 1} aponta para bipagem original inexistente (ID ${bipOrigId}).`);
        }
        if (bipOrig.inventarioId !== aj.inventarioId || String(bipOrig.ean ?? '') !== String(aj.ean ?? '')) {
          throw new Error(`Estorno na posição ${i + 1} diverge do inventário ou EAN da bipagem original (ID ${bipOrigId}).`);
        }
        const qtdOrig = Number(bipOrig.quantidade) || 0;
        if (qtdOrig > 0 && aj.diferenca !== -qtdOrig) {
          throw new Error(`Estorno na posição ${i + 1} possui diferença (${aj.diferenca}) incompatível com a bipagem original (-${qtdOrig}).`);
        }
        if (estornosBipVistos.has(bipOrigId)) {
          throw new Error(`Estorno duplicado no backup para a bipagem ID ${bipOrigId}.`);
        }
        estornosBipVistos.add(bipOrigId);
        aj.estornoBipagemId = bipOrigId;
      } else {
        delete aj.estornoBipagemId;
      }
      if (aj.enderecoId !== null && aj.enderecoId !== undefined && !idsEnderecos.has(aj.enderecoId)) {
        throw new Error(`Ajuste de contagem na posição ${i + 1} aponta para endereço inexistente (ID ${aj.enderecoId}).`);
      }
    }

    return true;
  }

  async function exportarBackupJson() {
    try {
      toast('Preparando backup completo...');
      const backup = {
        versao: 1,
        versaoSchema: DB.VERSAO || 4,
        exportadoEm: new Date().toISOString(),
        inventarios: await DB.getAll('inventarios'),
        produtos: await DB.getAll('produtos'),
        bipagens: await DB.getAll('bipagens'),
        ajustesContagem: await DB.getAll('ajustesContagem'),
        configuracoes: await DB.getAll('configuracoes'),
        operadores: await DB.getAll('operadores'),
        enderecos: await DB.getAll('enderecos'),
        vinculosEndereco: await DB.getAll('vinculosEndereco'),
        enderecosInventario: await DB.getAll('enderecosInventario'),
        logs: await DB.getAll('logs')
      };
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `backup_inventario_${new Date().toLocaleDateString('sv-SE')}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Backup JSON exportado com sucesso.');
    } catch (err) {
      console.error(err);
      toast('Erro ao exportar backup: ' + err.message, true);
    }
  }

  async function importarBackupJson(file) {
    if (!confirm('Restaurar este backup substituirá os dados atuais do banco local. Continuar?')) {
      $('#input-arquivo-backup').value = '';
      return;
    }
    definirOperacaoEmAndamento(true);

    let estadoAnterior = null;
    let bancoLimpo = false;
    const storesParaLimpar = [
      'inventarios',
      'produtos',
      'bipagens',
      'ajustesContagem',
      'configuracoes',
      'operadores',
      'enderecos',
      'vinculosEndereco',
      'enderecosInventario',
      'logs'
    ];

    try {
      const texto = await file.text();
      let dados;
      try {
        dados = JSON.parse(texto);
      } catch (e) {
        throw new Error('Arquivo selecionado não é um JSON válido.');
      }

      // a) Valida todo o JSON antes de qualquer operação destrutiva
      validarBackupJson(dados);

      // Lê todo o estado anterior para a memória como salvaguarda
      estadoAnterior = {
        inventarios: await DB.getAll('inventarios'),
        produtos: await DB.getAll('produtos'),
        bipagens: await DB.getAll('bipagens'),
        ajustesContagem: await DB.getAll('ajustesContagem'),
        configuracoes: await DB.getAll('configuracoes'),
        operadores: await DB.getAll('operadores'),
        enderecos: await DB.getAll('enderecos'),
        vinculosEndereco: await DB.getAll('vinculosEndereco'),
        enderecosInventario: await DB.getAll('enderecosInventario'),
        logs: await DB.getAll('logs')
      };

      // b) Substituição atômica em transação única (quando suportado por DB.replaceAllStores)
      const mapaRestauracao = {
        inventarios: dados.inventarios || [],
        produtos: dados.produtos || [],
        bipagens: dados.bipagens || [],
        ajustesContagem: dados.ajustesContagem || [],
        configuracoes: dados.configuracoes || [],
        operadores: dados.operadores || [],
        enderecos: dados.enderecos || [],
        vinculosEndereco: dados.vinculosEndereco || [],
        enderecosInventario: dados.enderecosInventario || [],
        logs: dados.logs || []
      };

      if (typeof DB.replaceAllStores === 'function') {
        await DB.replaceAllStores(mapaRestauracao);
      } else {
        await DB.clearMany(storesParaLimpar);
        bancoLimpo = true;
        for (let s = 0; s < storesParaLimpar.length; s++) {
          const nomeStore = storesParaLimpar[s];
          if (mapaRestauracao[nomeStore].length > 0) {
            await DB.addMany(nomeStore, mapaRestauracao[nomeStore]);
          }
        }
      }

      if (typeof Comparativo !== 'undefined' && typeof Comparativo.resetarEstadoSelecao === 'function') {
        Comparativo.resetarEstadoSelecao();
      }
      definirOperacaoEmAndamento(false);
      $('#input-arquivo-backup').value = '';
      toast('Backup restaurado com sucesso!');
      await renderInicio();
      UI.mostrar('inicio');
    } catch (err) {
      console.error(err);
      definirOperacaoEmAndamento(false);
      $('#input-arquivo-backup').value = '';

      // Se a falha ocorreu após a limpeza, restaura o estado anterior salvo em memória
      if (bancoLimpo && estadoAnterior) {
        try {
          await DB.clearMany(storesParaLimpar);
          await DB.addMany('inventarios', estadoAnterior.inventarios);
          await DB.addMany('produtos', estadoAnterior.produtos);
          await DB.addMany('bipagens', estadoAnterior.bipagens);
          await DB.addMany('ajustesContagem', estadoAnterior.ajustesContagem);
          await DB.addMany('configuracoes', estadoAnterior.configuracoes);
          await DB.addMany('operadores', estadoAnterior.operadores);
          await DB.addMany('enderecos', estadoAnterior.enderecos);
          await DB.addMany('vinculosEndereco', estadoAnterior.vinculosEndereco);
          await DB.addMany('enderecosInventario', estadoAnterior.enderecosInventario);
          await DB.addMany('logs', estadoAnterior.logs);
          toast('Falha ao restaurar backup. O estado anterior foi recuperado com sucesso. Erro: ' + err.message, true);
          await renderInicio();
          return;
        } catch (errRollback) {
          console.error('Falha crítica ao recuperar estado anterior:', errRollback);
          toast('Erro crítico: Falha ao restaurar backup e recuperar estado anterior: ' + errRollback.message, true);
          return;
        }
      }

      toast('Erro ao restaurar backup: ' + err.message, true);
    }
  }

  /* ---------- Demonstração 1-Clique (500 SKUs em memória, compatível com file://) ---------- */
  const NOME_INV_DEMO = 'Demo — Inventário Supermercado';

  function criarPrngDeterministico(seed) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function calcularDigitoEan13(base12) {
    let soma = 0;
    for (let i = 0; i < 12; i++) {
      soma += Number(base12[i]) * (i % 2 === 0 ? 1 : 3);
    }
    return String((10 - (soma % 10)) % 10);
  }

  function gerarEan13Demo(rng, comZero) {
    let base = comZero ? '0' : '789';
    const faltam = 12 - base.length;
    for (let i = 0; i < faltam; i++) {
      base += String(Math.floor(rng() * 10));
    }
    return base + calcularDigitoEan13(base);
  }

  function gerarDadosDemo500(invId, operadoresDemo = []) {
    const rng = criarPrngDeterministico(20260500);
    const opsFallback = operadoresDemo.length > 0
      ? operadoresDemo
      : [
          { id: null, codigo: 'OP01', nome: 'Ana Souza' },
          { id: null, codigo: 'OP02', nome: 'Carlos Lima' },
          { id: null, codigo: 'OP03', nome: 'Marcos Rocha' }
        ];
    const catalogo = [
      { cat: 'Mercearia', cor: 'A', min: 3.5, max: 36.9, itens: ['Arroz Branco', 'Feijão Carioca', 'Macarrão Espaguete', 'Açúcar Refinado', 'Café Torrado', 'Óleo de Soja', 'Azeite de Oliva', 'Molho de Tomate', 'Farinha de Trigo', 'Aveia em Flocos'] },
      { cat: 'Bebidas', cor: 'B', min: 2.5, max: 44.9, itens: ['Refrigerante Cola', 'Suco de Laranja', 'Água Mineral', 'Cerveja Pilsen', 'Energético', 'Chá Gelado', 'Água de Coco', 'Vinho Tinto Suave'] },
      { cat: 'Laticínios', cor: 'C', min: 4.2, max: 42.0, itens: ['Leite Integral', 'Iogurte Natural', 'Queijo Mussarela', 'Requeijão Cremoso', 'Manteiga', 'Creme de Leite', 'Leite Condensado'] },
      { cat: 'Limpeza', cor: 'D', min: 2.2, max: 29.9, itens: ['Detergente Líquido', 'Sabão em Pó', 'Amaciante', 'Desinfetante', 'Água Sanitária', 'Limpador Multiuso', 'Saco de Lixo'] },
      { cat: 'Higiene Pessoal', cor: 'E', min: 2.9, max: 28.5, itens: ['Sabonete', 'Shampoo', 'Condicionador', 'Creme Dental', 'Desodorante Aerosol', 'Papel Higiênico'] },
      { cat: 'Carnes e Frios', cor: 'F', min: 8.5, max: 54.9, itens: ['Presunto Fatiado', 'Linguiça Calabresa', 'Peito de Frango', 'Carne Moída', 'Bacon Defumado', 'Salame Italiano'] },
      { cat: 'Padaria', cor: 'G', min: 4.0, max: 19.9, itens: ['Pão de Forma', 'Torrada Integral', 'Bolo de Cenoura', 'Bisnaguinha', 'Pão de Queijo'] },
      { cat: 'Congelados', cor: 'H', min: 7.9, max: 39.9, itens: ['Lasanha Congelada', 'Pizza Mussarela', 'Batata Frita Congelada', 'Nuggets de Frango', 'Polpa de Fruta'] }
    ];
    const marcas = ['Sabor Caseiro', 'Campo Verde', 'Bom Gosto', 'Nutrimax', 'Fazenda Real', 'Vale Doce', 'Santa Clara', 'Serra Azul', 'Gran Casa'];
    const tamanhos = ['200g', '400g', '500g', '1kg', '2kg', '5kg', '350ml', '500ml', '1L', '2L', '6 un', '12 un'];

    const eansUsados = new Set();
    const produtos = [];
    for (let i = 1; i <= 500; i++) {
      const grp = catalogo[Math.floor(rng() * catalogo.length)];
      const nomeItem = grp.itens[Math.floor(rng() * grp.itens.length)];
      const marca = marcas[Math.floor(rng() * marcas.length)];
      const tam = tamanhos[Math.floor(rng() * tamanhos.length)];

      const comZero = i % 7 === 0;
      let ean = gerarEan13Demo(rng, comZero);
      while (eansUsados.has(ean)) {
        ean = gerarEan13Demo(rng, comZero);
      }
      eansUsados.add(ean);

      const rua = String(Math.floor(rng() * 20) + 1).padStart(2, '0');
      const nivel = Math.floor(rng() * 5) + 1;
      const qtdEstoque = Math.floor(rng() * 51) + 5; // 5..55
      const custoUnitario = Math.round((grp.min + rng() * (grp.max - grp.min)) * 100) / 100;

      produtos.push({
        inventarioId: invId,
        codigo: `P${String(i).padStart(6, '0')}`,
        ean,
        descricao: `${nomeItem} ${marca} ${tam}`,
        categoria: grp.cat,
        localizacao: `${grp.cor}-${rua}-${nivel}`,
        qtdEstoque,
        custoUnitario
      });
    }

    // Embaralhamento determinístico para distribuir: 375 OK, 50 Falta, 25 Não Contado, 50 Sobra + 25 Avulsos
    const indices = Array.from({ length: 500 }, (_, idx) => idx);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = indices[i];
      indices[i] = indices[j];
      indices[j] = tmp;
    }

    const tipoPorIdx = new Map();
    for (let k = 0; k < 50; k++) tipoPorIdx.set(indices[k], 'FALTA');
    for (let k = 50; k < 75; k++) tipoPorIdx.set(indices[k], 'NAO_CONTADO');
    for (let k = 75; k < 125; k++) tipoPorIdx.set(indices[k], 'SOBRA');

    const agoraMs = Date.now();
    const bipagens = [];
    let seq = 0;

    for (let i = 0; i < produtos.length; i++) {
      const p = produtos[i];
      const tipo = tipoPorIdx.get(i) || 'OK';
      let qtdContada = p.qtdEstoque;

      if (tipo === 'NAO_CONTADO') {
        qtdContada = 0;
      } else if (tipo === 'FALTA') {
        qtdContada = Math.max(1, p.qtdEstoque - (Math.floor(rng() * Math.min(12, p.qtdEstoque - 1)) + 1));
      } else if (tipo === 'SOBRA') {
        qtdContada = p.qtdEstoque + (Math.floor(rng() * 8) + 1);
      }

      if (qtdContada > 0) {
        const opEscolhido = opsFallback[i % opsFallback.length];
        const opExib = `${opEscolhido.codigo} — ${opEscolhido.nome}`;
        const dataIso = new Date(agoraMs - (600 - seq) * 1000).toISOString();
        bipagens.push({
          inventarioId: invId,
          ean: p.ean,
          codigo: p.codigo,
          descricao: p.descricao,
          quantidade: qtdContada,
          operador: opExib,
          operadorId: opEscolhido.id,
          operadorCodigo: opEscolhido.codigo,
          operadorNome: opEscolhido.nome,
          tipoLancamento: 'CONTAGEM',
          qtdAcumuladaAntes: 0,
          qtdAcumuladaDepois: qtdContada,
          local: p.localizacao,
          dataHora: dataIso
        });
        seq++;
      }
    }

    // 25 itens avulsos (EANs válidos não presentes no cadastro, incluindo zeros à esquerda)
    for (let a = 1; a <= 25; a++) {
      let eanAvulso = gerarEan13Demo(rng, a % 4 === 0);
      while (eansUsados.has(eanAvulso)) {
        eanAvulso = gerarEan13Demo(rng, a % 4 === 0);
      }
      eansUsados.add(eanAvulso);
      const opEscolhido = opsFallback[a % opsFallback.length];
      const opExib = `${opEscolhido.codigo} — ${opEscolhido.nome}`;
      const qtdAv = (a % 3) + 1;
      bipagens.push({
        inventarioId: invId,
        ean: eanAvulso,
        codigo: 'INEXISTENTE',
        descricao: '(Item não cadastrado)',
        quantidade: qtdAv,
        operador: opExib,
        operadorId: opEscolhido.id,
        operadorCodigo: opEscolhido.codigo,
        operadorNome: opEscolhido.nome,
        tipoLancamento: 'CADASTRO_AVULSO',
        qtdAcumuladaAntes: 0,
        qtdAcumuladaDepois: qtdAv,
        local: 'EXP-01',
        dataHora: new Date(agoraMs - (600 - seq) * 1000).toISOString()
      });
      seq++;
    }

    // Gera trilha de auditoria realista para a Demo (contagens iniciais + exemplos de recontagem e ajuste)
    const logs = bipagens.map((b, idx) => ({
      inventarioId: invId,
      inventarioNome: NOME_INV_DEMO,
      tipoEvento: b.tipoLancamento === 'CADASTRO_AVULSO' ? 'CADASTRO_AVULSO' : 'CONTAGEM_INICIAL',
      bipagemId: idx + 1,
      ean: b.ean,
      codigo: b.codigo,
      descricao: b.descricao,
      local: b.local,
      operadorId: b.operadorId,
      operadorCodigo: b.operadorCodigo,
      operadorNome: b.operadorNome,
      operadorExibicao: b.operador,
      qtdLancamentoAnterior: 0,
      qtdLancamentoNovo: b.quantidade,
      saldoProdutoAnterior: 0,
      saldoProdutoNovo: b.quantidade,
      observacao: '',
      dataHora: b.dataHora
    }));

    return { produtos, bipagens, logs };
  }

  async function carregarDemonstracao() {
    const btn = $('#btn-carregar-demo');
    if (btn) btn.disabled = true;

    try {
      const todos = await DB.getAll('inventarios');
      const existente = todos.find(i => i.nome === NOME_INV_DEMO);

      if (existente) {
        const recriar = confirm(
          `O inventário "${NOME_INV_DEMO}" já existe.\n\n` +
          `Clique em OK para recriá-lo do zero ou Cancelar para apenas selecioná-lo.`
        );
        if (!recriar) {
          await abrirInventario(existente.id);
          await renderInicio();
          toast('Inventário Demo selecionado! Abra "Divergências" ou "Relatórios" para explorar.');
          return;
        }
      }

      definirOperacaoEmAndamento(true);
      let novoId = null;
      try {
        if (existente) {
          await excluirInventario(existente.id);
        }
        const dataHoje = new Date().toLocaleDateString('sv-SE');
        novoId = await criarInventario(NOME_INV_DEMO, dataHoje);

        // Garante operadores de demonstração sem duplicar caso já existam
        const opsDemo = [];
        if (typeof Operadores !== 'undefined') {
          const sementesOp = [
            { codigo: 'OP01', nome: 'Ana Souza' },
            { codigo: 'OP02', nome: 'Carlos Lima' },
            { codigo: 'OP03', nome: 'Marcos Rocha' }
          ];
          const jaCadastrados = await Operadores.listarOperadores();
          for (const s of sementesOp) {
            const achado = jaCadastrados.find(o => o.codigo === s.codigo);
            if (achado) {
              opsDemo.push(achado);
            } else {
              opsDemo.push(await Operadores.salvarOperador({ codigo: s.codigo, nome: s.nome, status: 'ativo' }));
            }
          }
          if (opsDemo[0] && !(await Operadores.obterOperadorPreferidoId())) {
            await Operadores.definirOperadorPreferidoId(opsDemo[0].id);
          }
        }

        const { produtos, bipagens, logs } = gerarDadosDemo500(novoId, opsDemo);
        await DB.addMany('produtos', produtos);
        await DB.addMany('bipagens', bipagens);
        await DB.addMany('logs', logs);

        if (typeof Enderecos !== 'undefined' && typeof Enderecos.popularDemonstracaoEnderecos === 'function') {
          await Enderecos.popularDemonstracaoEnderecos(novoId);
        }

        definirOperacaoEmAndamento(false);
        await renderInicio();
        toast('Demo carregada (500 SKUs)! Abra "Divergências" ou "Relatórios" para explorar.');
      } catch (err) {
        definirOperacaoEmAndamento(false);
        if (novoId) {
          try { await excluirInventario(novoId); } catch (_) { /* ignora erro secundário */ }
        }
        throw err;
      }
    } catch (err) {
      console.error(err);
      toast('Erro ao carregar demonstração: ' + err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /* 4. Validador de Performance: gera 50.000 produtos e 100.000 bipagens */
  async function gerarTesteCarga50k100k() {
    if (!confirm('Criar um inventário de teste com 50.000 produtos e 100.000 bipagens para validar a performance?')) {
      return;
    }

    const ativoAnterior = await obterAtivo();
    const idAtivoAnterior = ativoAnterior ? ativoAnterior.id : null;

    const boxProg = $('#box-progresso-config');
    const fill = $('#progresso-config-fill');
    const txt = $('#progresso-config-txt');
    if (boxProg) boxProg.classList.add('ativo');
    definirOperacaoEmAndamento(true);

    let invId = null;

    try {
      const dataHoje = new Date().toLocaleDateString('sv-SE');
      invId = await criarInventario('Teste Carga 50k Prods / 100k Bips', dataHoje);

      const N_PROD = 50000;
      const N_BIP = 100000;

      if (txt) txt.textContent = 'Gerando 50.000 produtos em memória...';
      if (fill) fill.style.width = '5%';
      await new Promise(r => setTimeout(r, 20));

      const prods = new Array(N_PROD);
      for (let i = 1; i <= N_PROD; i++) {
        // Inclui EANs começando com ZERO para validar preservação de string
        const prefixo = i % 5 === 0 ? '0789' : '7891';
        const ean = prefixo + String(i).padStart(9, '0');
        prods[i - 1] = {
          inventarioId: invId,
          codigo: `P${String(i).padStart(6, '0')}`,
          ean,
          descricao: `Produto Performance #${i}`,
          categoria: i % 2 === 0 ? 'Mercearia' : 'Bebidas',
          localizacao: `A-${String((i % 20) + 1).padStart(2, '0')}-1`,
          qtdEstoque: 2,
          custoUnitario: 12.50
        };
      }

      await DB.addMany('produtos', prods, (feitos, total) => {
        const pct = 5 + Math.round((feitos / total) * 40);
        if (fill) fill.style.width = pct + '%';
        if (txt) txt.textContent = `Gravando produtos: ${fmtNum(feitos)} de ${fmtNum(total)}...`;
      });

      const agoraIso = new Date().toISOString();
      const bips = new Array(N_BIP);
      for (let i = 0; i < N_BIP; i++) {
        const idxProd = (i % N_PROD) + 1;
        const prefixo = idxProd % 5 === 0 ? '0789' : '7891';
        const ean = prefixo + String(idxProd).padStart(9, '0');
        bips[i] = {
          inventarioId: invId,
          ean,
          codigo: `P${String(idxProd).padStart(6, '0')}`,
          descricao: `Produto Performance #${idxProd}`,
          quantidade: 1,
          operador: 'Benchmark',
          local: 'A-01-1',
          dataHora: agoraIso
        };
      }

      await DB.addMany('bipagens', bips, (feitos, total) => {
        const pct = 45 + Math.round((feitos / total) * 53);
        if (fill) fill.style.width = pct + '%';
        if (txt) txt.textContent = `Gravando bipagens: ${fmtNum(feitos)} de ${fmtNum(total)}...`;
      });

      if (fill) fill.style.width = '100%';
      if (txt) txt.textContent = 'Concluído! 50.000 produtos e 100.000 bipagens gravados.';
      await new Promise(r => setTimeout(r, 300));
      if (boxProg) boxProg.classList.remove('ativo');
      definirOperacaoEmAndamento(false);

      if (idAtivoAnterior) {
        await definirAtivo(idAtivoAnterior);
      } else {
        await limparAtivo();
      }

      toast('Carga de 50k produtos + 100k bipagens concluída! Inventário anterior restaurado.');
      await renderInicio();
    } catch (err) {
      console.error(err);
      if (boxProg) boxProg.classList.remove('ativo');
      definirOperacaoEmAndamento(false);
      if (invId) {
        try {
          await excluirInventario(invId);
        } catch (e) {
          console.error('Erro ao excluir inventário de teste abortado:', e);
        }
      }
      if (idAtivoAnterior) {
        await definirAtivo(idAtivoAnterior);
      } else {
        await limparAtivo();
      }
      toast('Erro no teste de carga: ' + err.message, true);
    }
  }

  /* Solicita armazenamento persistente sem bloquear a inicialização */
  async function verificarPersistenciaArmazenamento() {
    let persistente = false;
    try {
      if (navigator.storage && typeof navigator.storage.persist === 'function') {
        persistente = Boolean(await navigator.storage.persist());
      } else if (navigator.storage && typeof navigator.storage.persisted === 'function') {
        persistente = Boolean(await navigator.storage.persisted());
      }
    } catch (err) {
      console.warn('Falha ao solicitar armazenamento persistente:', err);
      persistente = false;
    }

    const aviso = $('#aviso-persistencia');
    if (aviso) {
      aviso.style.display = persistente ? 'none' : 'block';
    }
  }

  /* ---------- inicialização ---------- */
  async function iniciar() {
    try {
      await DB.abrir();
    } catch (err) {
      console.error(err);
      toast('Erro ao abrir o banco de dados: ' + err.message, true);
      const main = $('main.content') || document.body;
      const alerta = document.createElement('div');
      alerta.className = 'card';
      alerta.style.cssText = 'border: 2px solid var(--err, #f87171); background: #180808; color: #fca5a5; padding: 24px; margin: 20px 0;';
      alerta.innerHTML = `
        <h2 style="color: var(--err, #f87171); margin: 0 0 12px; letter-spacing: 1.5px;">⚠️ ERRO CRÍTICO: FALHA AO ABRIR BANCO DE DADOS</h2>
        <p style="margin: 0 0 8px; font-weight: bold; color: #fff;">Não foi possível inicializar o IndexedDB no navegador.</p>
        <p style="margin: 0; font-size: 14px; color: #e6e6e6;">Detalhes: ${esc(err.message || String(err))}</p>
      `;
      main.prepend(alerta);
      return;
    }
    ligarEventosInicio();
    ligarEventosConfiguracoes();
    UI.aoMudarTela((t) => { if (t === 'inicio') renderInicio(); });
    UI.iniciarNavegacao('inicio');
    verificarPersistenciaArmazenamento();
  }

  /* Teste diagnóstico manual do db.js (não apaga logs reais do sistema) */
  async function testarBanco() {
    const db = await DB.abrir();
    console.log('[DB] aberto:', db.name, 'v' + db.version, '| tabelas:', [...db.objectStoreNames]);
    const id = await DB.add('logs', { teste: true, inventarioId: -1 });
    console.log('[DB] add ->', id, '| get ->', await DB.get('logs', id));
    await DB.put('logs', { id, teste: true, inventarioId: -1, alterado: 1 });
    console.log('[DB] put -> get ->', await DB.get('logs', id));
    await DB.deleteWhere('logs', 'inventarioId', -1);
    console.log('[DB] limpeza seletiva (inventarioId=-1) -> OK');
  }

  document.addEventListener('DOMContentLoaded', iniciar);
  return {
    obterAtivo,
    renderInicio,
    criarInventario,
    abrirInventario,
    encerrarInventario,
    excluirInventario,
    contadores,
    validarBackupJson,
    exportarBackupJson,
    importarBackupJson,
    carregarDemonstracao,
    testarBanco
  };
})();
