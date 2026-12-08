/* Módulo de Importação de Estoque (.xlsx, .csv). Expõe o objeto global Importador. */
const Importador = (() => {
  const { $, $$, toast, esc, fmtNum, normalizarEan, normalizarCodigo, definirOperacaoEmAndamento, sanitizarCelulaExcel } =
    typeof UI !== 'undefined' ? UI : require('./ui.js');

  let arquivoAtual = null;
  let dadosPlanilha = []; // matriz bruta: [ [col1, col2, ...], [lin1col1, ...], ... ]
  let cabecalhos = [];
  let produtosValidos = [];
  let listaErros = [];

  // Campos reconhecidos pelo sistema
  const CAMPOS = [
    { id: 'codigo', label: 'Código Interno', obrigatorio: true, aliases: ['codigo', 'código', 'cod', 'cod_interno', 'codigo_interno', 'código interno'] },
    { id: 'ean', label: 'EAN (Código de Barras)', obrigatorio: true, aliases: ['ean', 'gtin', 'cod_barras', 'codigo_barras', 'codigo de barras', 'cod de barras', 'barcode'] },
    { id: 'descricao', label: 'Descrição', obrigatorio: true, aliases: ['descricao', 'descrição', 'produto', 'nome', 'desc'] },
    { id: 'categoria', label: 'Categoria', obrigatorio: false, aliases: ['categoria', 'departamento', 'secao', 'seção', 'grupo'] },
    { id: 'localizacao', label: 'Localização', obrigatorio: false, aliases: ['localizacao', 'localização', 'local', 'rua', 'corredor', 'posicao', 'posição'] },
    { id: 'quantidade', label: 'Quantidade em Estoque', obrigatorio: true, aliases: ['quantidade', 'qtd', 'qtd_estoque', 'qtd estoque', 'estoque', 'saldo'] },
    { id: 'custo', label: 'Custo Unitário', obrigatorio: false, aliases: ['custo', 'custo unitario', 'custo unitário', 'preco', 'preço', 'valor', 'valor_unitario'] },
  ];

  /* Inicialização da tela */
  function inicializar() {
    ligarEventos();
  }

  function ligarEventos() {
    const inputArquivo = $('#input-arquivo');
    const dropzone = $('#dropzone');

    dropzone.addEventListener('click', () => inputArquivo.click());

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });

    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));

    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        processarArquivo(e.dataTransfer.files[0]);
      }
    });

    inputArquivo.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        processarArquivo(e.target.files[0]);
      }
    });

    $('#btn-validar-importar').addEventListener('click', validarDadosMapeados);
    $('#btn-salvar-produtos').addEventListener('click', gravarNoBanco);
    $('#btn-cancelar-import').addEventListener('click', reiniciarImportador);
    $('#btn-baixar-modelo').addEventListener('click', baixarPlanilhaModelo);
    const btnExportarErros = $('#btn-exportar-erros');
    if (btnExportarErros) {
      btnExportarErros.addEventListener('click', exportarErrosXlsx);
    }
    $('#grid-mapeamento').addEventListener('change', (e) => {
      if (e.target && e.target.tagName === 'SELECT') {
        atualizarAlertaMapeamentoDuplicado();
      }
    });
    const btnCriarInv = $('#btn-criar-inv-agora');
    if (btnCriarInv) {
      btnCriarInv.addEventListener('click', () => {
        UI.mostrar('inicio');
        const inputNome = $('#inv-nome');
        if (inputNome) setTimeout(() => inputNome.focus(), 50);
      });
    }

    // Se o usuário trocar entre Substituir e Mesclar após já ter validado, revalida automaticamente
    $$('input[name="modo-importacao"]').forEach(radio => {
      radio.addEventListener('change', () => {
        if ($('#card-relatorio').style.display === 'block') {
          validarDadosMapeados();
        }
      });
    });
  }

  /* Exibe ou oculta a tela de acordo com o inventário ativo */
  async function aoAbrirTela() {
    const ativo = await App.obterAtivo();
    const alerta = $('#alerta-sem-inv');
    const msgSpan = $('#alerta-sem-inv-msg');
    const cardUpload = $('#card-upload');
    const dropTxt = $('#dropzone .dropzone-txt');

    if (!ativo || ativo.status !== 'aberto') {
      alerta.style.display = 'block';
      cardUpload.style.opacity = '0.5';
      cardUpload.style.pointerEvents = 'none';
      if (dropTxt) {
        dropTxt.textContent = 'Crie ou abra um inventário para liberar a importação';
      }
      if (msgSpan) {
        msgSpan.innerHTML = !ativo
          ? '<strong>Atenção:</strong> Nenhum inventário ativo. Crie ou abra um para importar.'
          : `<strong>Atenção:</strong> O inventário "${esc(ativo.nome)}" está encerrado e não pode ser alterado.`;
      }
    } else {
      alerta.style.display = 'none';
      cardUpload.style.opacity = '1';
      cardUpload.style.pointerEvents = 'auto';
      if (dropTxt) {
        dropTxt.textContent = 'Clique para selecionar ou arraste o arquivo aqui';
      }
    }
  }

  /* Reinicia o estado do importador */
  function reiniciarImportador() {
    arquivoAtual = null;
    dadosPlanilha = [];
    cabecalhos = [];
    produtosValidos = [];
    listaErros = [];
    $('#input-arquivo').value = '';
    $('#card-previa').style.display = 'none';
    $('#card-mapeamento').style.display = 'none';
    $('#card-relatorio').style.display = 'none';
    $('#box-detalhe-erros').style.display = 'none';
    $('#box-progresso').classList.remove('ativo');
  }

  /* Barra de progresso */
  function atualizarProgresso(porcentagem, texto) {
    const box = $('#box-progresso');
    box.classList.add('ativo');
    $('#progresso-fill').style.width = Math.min(100, Math.max(0, porcentagem)) + '%';
    $('#progresso-txt').textContent = texto;
  }

  function ocultarProgresso() {
    $('#box-progresso').classList.remove('ativo');
  }

  /* Verifica se uma linha inteira da planilha está em branco */
  function linhaEmBranco(linha) {
    if (!Array.isArray(linha) || linha.length === 0) return true;
    for (let i = 0; i < linha.length; i++) {
      if (String(linha[i] ?? '').trim() !== '') return false;
    }
    return true;
  }

  /* 2a. Ler arquivo .xlsx / .csv com células como texto */
  async function processarArquivo(file) {
    if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['xlsx', 'xls', 'csv'].includes(ext)) {
      toast('Formato inválido. Selecione um arquivo .xlsx, .xls ou .csv.', true);
      return;
    }

    reiniciarImportador();
    arquivoAtual = file;

    atualizarProgresso(10, `Lendo arquivo "${file.name}"...`);

    const leitor = new FileReader();
    leitor.onload = async (e) => {
      try {
        atualizarProgresso(30, 'Interpretando dados da planilha...');
        await new Promise(r => setTimeout(r, 20));

        const buffer = e.target.result;
        if (!buffer || buffer.byteLength === 0) {
          throw new Error('O arquivo selecionado está vazio (0 bytes).');
        }

        // raw: false e cellText: true para preservar strings e zeros à esquerda
        const wb = XLSX.read(buffer, {
          type: 'array',
          raw: false,
          cellText: true,
          codepage: 65001 // UTF-8
        });

        if (!wb || !wb.SheetNames || wb.SheetNames.length === 0) {
          throw new Error('Arquivo corrompido ou sem abas válidas.');
        }

        const primeiraAba = wb.SheetNames[0];
        const ws = wb.Sheets[primeiraAba];

        // Converte para matriz de linhas garantindo strings vazias para células em branco
        const matrizBruta = XLSX.utils.sheet_to_json(ws, {
          header: 1,
          raw: false,
          defval: ''
        });

        if (!matrizBruta || matrizBruta.length < 2 || linhaEmBranco(matrizBruta[0])) {
          throw new Error('A planilha está vazia ou não possui cabeçalho válido na primeira linha.');
        }

        // Mantém o índice original da linha do Excel para o relatório de erros, filtrando linhas 100% em branco
        const linhasComDados = [matrizBruta[0]];
        for (let i = 1; i < matrizBruta.length; i++) {
          if (!linhaEmBranco(matrizBruta[i])) {
            const linhaCopia = matrizBruta[i];
            linhaCopia._numLinhaExcel = i + 1;
            linhasComDados.push(linhaCopia);
          }
        }

        if (linhasComDados.length < 2) {
          throw new Error('A planilha contém apenas o cabeçalho e nenhuma linha de dados preenchida.');
        }

        dadosPlanilha = linhasComDados;
        cabecalhos = dadosPlanilha[0].map((c, idx) => String(c ?? '').trim() || `Coluna_${idx + 1}`);

        renderizarPrevia();
        await montarMapeamento();

        ocultarProgresso();
        toast(`Arquivo carregado: ${fmtNum(dadosPlanilha.length - 1)} linhas encontradas.`);
      } catch (err) {
        console.error(err);
        reiniciarImportador();
        toast('Erro ao ler a planilha: ' + (err.message || 'Arquivo inválido ou corrompido.'), true);
      }
    };

    leitor.onerror = () => {
      reiniciarImportador();
      toast('Erro de leitura no arquivo.', true);
    };

    leitor.readAsArrayBuffer(file);
  }

  /* Exibe as primeiras 20 linhas na tabela */
  function renderizarPrevia() {
    const cardPrevia = $('#card-previa');
    const thead = $('#thead-previa');
    const tbody = $('#tbody-previa');
    const previaInfo = $('#previa-info');

    const totalLinhasDados = dadosPlanilha.length - 1;
    const qtdPrevia = Math.min(20, totalLinhasDados);

    previaInfo.textContent = `Mostrando as primeiras ${qtdPrevia} de ${fmtNum(totalLinhasDados)} linhas`;

    thead.innerHTML = '<tr><th style="width:50px">#</th>' +
      cabecalhos.map(c => `<th>${esc(c)}</th>`).join('') +
      '</tr>';

    let htmlLinhas = '';
    for (let i = 1; i <= qtdPrevia; i++) {
      const linha = dadosPlanilha[i];
      const numExib = linha._numLinhaExcel || (i + 1);
      htmlLinhas += `<tr><td>${numExib}</td>` +
        cabecalhos.map((_, colIdx) => `<td>${esc(linha[colIdx] ?? '')}</td>`).join('') +
        '</tr>';
    }
    tbody.innerHTML = htmlLinhas;
    cardPrevia.style.display = 'block';
  }

  /* -------------------------------------------------------------
     Funções Puras de Validação e Auto-Detecção
     ------------------------------------------------------------- */

  /* Analisa e valida a quantidade em estoque */
  function parseQuantidade(rawQtd) {
    const str = String(rawQtd ?? '').trim();
    if (str === '') {
      return { valido: false, tipo: 'Quantidade Inválida', detalhe: 'Quantidade em branco' };
    }
    const strNormalizada = str.replace(',', '.');
    const num = Number(strNormalizada);
    if (!Number.isFinite(num)) {
      return { valido: false, tipo: 'Quantidade Inválida', detalhe: `Quantidade "${str}" não é um número válido` };
    }
    if (num < 0) {
      return { valido: false, tipo: 'Quantidade Inválida', detalhe: `Quantidade não pode ser negativa: ${num}` };
    }
    if (!Number.isInteger(num)) {
      return { valido: false, tipo: 'Quantidade Fracionária', detalhe: `Quantidade não pode ser fracionária: "${str}"` };
    }
    return { valido: true, valor: num };
  }

  /* Analisa e valida o custo unitário */
  function parseCusto(rawCusto) {
    const str = String(rawCusto ?? '').trim();
    if (str === '') {
      return { valido: true, valor: 0 };
    }

    // Remove símbolos de moeda e espaços em branco
    let limpo = str.replace(/R\$|\$/gi, '').replace(/\s+/g, '');

    // Regra: se houver vírgula, remove os pontos e troca a vírgula por ponto; se não houver vírgula, mantém o ponto como decimal
    if (limpo.includes(',')) {
      limpo = limpo.replace(/\./g, '').replace(',', '.');
    }

    const num = Number(limpo);
    if (!Number.isFinite(num)) {
      return { valido: false, tipo: 'Custo Inválido', detalhe: `Custo "${str}" não é numérico` };
    }
    if (num < 0) {
      return { valido: false, tipo: 'Custo Negativo', detalhe: `Custo não pode ser negativo: ${num}` };
    }

    return { valido: true, valor: Math.round(num * 100) / 100 };
  }

  /* Verifica se o EAN está em notação científica exponencial */
  function isNotacaoCientifica(str) {
    const s = String(str ?? '').trim();
    return /^[0-9]+([.,][0-9]+)?E[+-]?[0-9]+$/i.test(s);
  }

  /* Normaliza texto para comparação de cabeçalhos e aliases */
  function normalizarTextoMapeamento(str) {
    return String(str ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
  }

  /* Passada (a): match exato do cabeçalho normalizado com algum alias do campo */
  function detectarColunaExata(campo, listaCabecalhos, colunasUsadas = new Set()) {
    const aliasesLimpos = (campo.aliases || []).map(normalizarTextoMapeamento);
    for (const cab of listaCabecalhos) {
      if (colunasUsadas.has(cab)) continue;
      const cabLimpo = normalizarTextoMapeamento(cab);
      if (cabLimpo && aliasesLimpos.includes(cabLimpo)) {
        return cab;
      }
    }
    return '';
  }

  /* Passada (b): só se não houver exato, match parcial usando apenas aliases com 4+ caracteres */
  function detectarColunaParcial(campo, listaCabecalhos, colunasUsadas = new Set()) {
    const aliasesValidos = (campo.aliases || [])
      .map(normalizarTextoMapeamento)
      .filter(a => a.length >= 4);

    if (aliasesValidos.length === 0) return '';

    for (const cab of listaCabecalhos) {
      if (colunasUsadas.has(cab)) continue;
      const cabLimpo = normalizarTextoMapeamento(cab);
      if (!cabLimpo) continue;
      const match = aliasesValidos.some(aliasLimpo => {
        return cabLimpo.includes(aliasLimpo) || aliasLimpo.includes(cabLimpo);
      });
      if (match) {
        return cab;
      }
    }
    return '';
  }

  /* Auto-detecção de coluna para um campo em duas passadas */
  function autoDetectarColuna(campo, listaCabecalhos, colunasUsadas = new Set()) {
    const exata = detectarColunaExata(campo, listaCabecalhos, colunasUsadas);
    if (exata) return exata;
    return detectarColunaParcial(campo, listaCabecalhos, colunasUsadas);
  }

  /* 2b. Mapeamento de colunas com auto-detecção e persistência */
  function gerarAssinaturaCabecalhos() {
    return 'map_' + cabecalhos.map(c => c.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()).sort().join('_');
  }

  async function montarMapeamento() {
    const grid = $('#grid-mapeamento');
    const cardMap = $('#card-mapeamento');
    const assinatura = gerarAssinaturaCabecalhos();

    // Tenta obter mapeamento salvo anteriormente para essa mesma estrutura
    const salvo = await DB.get('configuracoes', assinatura);
    const mapeamentoSalvo = salvo ? salvo.valor : {};

    const colunasUsadas = new Set();
    const mapeamentoFinal = {};

    // 1. Respeita colunas salvas anteriormente caso ainda existam na planilha
    CAMPOS.forEach(campo => {
      const colSalva = mapeamentoSalvo[campo.id];
      if (colSalva && cabecalhos.includes(colSalva) && !colunasUsadas.has(colSalva)) {
        mapeamentoFinal[campo.id] = colSalva;
        colunasUsadas.add(colSalva);
      }
    });

    // 2. Passada (a): match exato do cabeçalho normalizado com algum alias
    CAMPOS.forEach(campo => {
      if (!mapeamentoFinal[campo.id]) {
        const col = detectarColunaExata(campo, cabecalhos, colunasUsadas);
        if (col) {
          mapeamentoFinal[campo.id] = col;
          colunasUsadas.add(col);
        }
      }
    });

    // 3. Passada (b): só se não houver exato, match parcial usando apenas aliases com 4+ caracteres
    CAMPOS.forEach(campo => {
      if (!mapeamentoFinal[campo.id]) {
        const col = detectarColunaParcial(campo, cabecalhos, colunasUsadas);
        if (col) {
          mapeamentoFinal[campo.id] = col;
          colunasUsadas.add(col);
        }
      }
    });

    grid.innerHTML = CAMPOS.map(campo => {
      const obrigatorioCls = campo.obrigatorio ? 'campo-obrigatorio' : '';
      let opcoes = '<option value="">-- Não mapear --</option>';

      const colunaSelecionada = mapeamentoFinal[campo.id] || '';

      cabecalhos.forEach(cab => {
        const selected = cab === colunaSelecionada ? 'selected' : '';
        opcoes += `<option value="${esc(cab)}" ${selected}>${esc(cab)}</option>`;
      });

      return `
        <div class="campo-map">
          <label class="${obrigatorioCls}">${esc(campo.label)}</label>
          <select data-campo="${esc(campo.id)}">
            ${opcoes}
          </select>
        </div>
      `;
    }).join('');

    cardMap.style.display = 'block';
    atualizarAlertaMapeamentoDuplicado();
  }

  /* Detecta se uma mesma coluna da planilha foi mapeada para mais de um campo */
  function obterColunasDuplicadasMapeamento() {
    const porColuna = new Map();
    $$('#grid-mapeamento select').forEach(sel => {
      const col = sel.value;
      if (!col) return;
      const campoMeta = CAMPOS.find(c => c.id === sel.dataset.campo);
      const label = campoMeta ? campoMeta.label : sel.dataset.campo;
      if (!porColuna.has(col)) porColuna.set(col, []);
      porColuna.get(col).push(label);
    });
    const duplicadas = [];
    for (const [coluna, campos] of porColuna.entries()) {
      if (campos.length > 1) {
        duplicadas.push({ coluna, campos });
      }
    }
    return duplicadas;
  }

  function atualizarAlertaMapeamentoDuplicado() {
    const alerta = $('#alerta-map-duplicado');
    const duplicadas = obterColunasDuplicadasMapeamento();
    if (!alerta) return duplicadas;
    if (duplicadas.length === 0) {
      alerta.style.display = 'none';
      alerta.innerHTML = '';
    } else {
      const detalhes = duplicadas
        .map(d => `<strong>"${esc(d.coluna)}"</strong> (${d.campos.map(esc).join(' e ')})`)
        .join('; ');
      alerta.innerHTML = `⚠️ <strong>Atenção:</strong> A mesma coluna da planilha foi associada a mais de um campo: ${detalhes}.`;
      alerta.style.display = 'block';
    }
    return duplicadas;
  }

  /* Salva o mapeamento configurado no IndexedDB */
  async function salvarMapeamento(map) {
    const assinatura = gerarAssinaturaCabecalhos();
    await DB.put('configuracoes', { chave: assinatura, valor: map });
  }

  /* 2c. Validação e preparação dos dados */
  async function validarDadosMapeados() {
    const ativo = await App.obterAtivo();
    if (!ativo || ativo.status !== 'aberto') {
      toast('Selecione um inventário aberto antes de validar.', true);
      return;
    }

    const map = {};
    let faltandoObrigatorio = false;

    $$('#grid-mapeamento select').forEach(sel => {
      const campoId = sel.dataset.campo;
      const valor = sel.value;
      map[campoId] = valor;
      const campoMeta = CAMPOS.find(c => c.id === campoId);
      if (campoMeta && campoMeta.obrigatorio && !valor) {
        faltandoObrigatorio = true;
      }
    });

    if (faltandoObrigatorio) {
      toast('Por favor, mapeie todos os campos obrigatórios (marcados com *).', true);
      return;
    }

    const colunasDuplicadas = atualizarAlertaMapeamentoDuplicado();
    if (colunasDuplicadas.length > 0) {
      const primeiro = colunasDuplicadas[0];
      toast(`Coluna duplicada no mapeamento: "${primeiro.coluna}" foi associada a ${primeiro.campos.join(' e ')}. Corrija antes de validar.`, true);
      return;
    }

    await salvarMapeamento(map);

    const indices = {};
    for (const [campo, nomeCol] of Object.entries(map)) {
      indices[campo] = cabecalhos.indexOf(nomeCol);
    }

    const modo = ($('input[name="modo-importacao"]:checked') || {}).value || 'substituir';
    const inventarioId = ativo.id;

    // Se o modo for mesclar, carrega os EANs que já existem no inventário para evitar duplicidade
    const eansExistentesBanco = new Set();
    if (modo === 'mesclar') {
      const prodsAtuais = await DB.getAll('produtos', 'inventarioId', inventarioId);
      for (let i = 0; i < prodsAtuais.length; i++) {
        eansExistentesBanco.add(prodsAtuais[i].ean);
      }
    }

    produtosValidos = [];
    listaErros = [];
    const eansVistos = new Set();
    const totalLinhas = dadosPlanilha.length - 1;

    atualizarProgresso(0, `Validando 0 de ${fmtNum(totalLinhas)} registros...`);

    const TAM_CHUNK = 2500;

    for (let inicio = 1; inicio < dadosPlanilha.length; inicio += TAM_CHUNK) {
      const fim = Math.min(dadosPlanilha.length, inicio + TAM_CHUNK);

      for (let r = inicio; r < fim; r++) {
        const linha = dadosPlanilha[r];
        const numeroLinhaExcel = linha._numLinhaExcel || (r + 1);

        const textoOriginalEan = String(linha[indices.ean] ?? '').trim();
        const rawEan = normalizarEan(textoOriginalEan);
        const rawCod = normalizarCodigo(linha[indices.codigo]);
        const rawDesc = String(linha[indices.descricao] ?? '').trim();
        const rawCat = indices.categoria !== -1 ? String(linha[indices.categoria] ?? '').trim() : 'Geral';
        const rawLoc = indices.localizacao !== -1 ? String(linha[indices.localizacao] ?? '').trim().toUpperCase() : '-';
        const rawQtd = indices.quantidade !== -1 ? String(linha[indices.quantidade] ?? '').trim() : '0';
        const rawCusto = indices.custo !== -1 ? String(linha[indices.custo] ?? '').trim() : '0';

        const errosDestaLinha = [];

        // 0a. Código interno vazio (campo obrigatório)
        if (!rawCod) {
          errosDestaLinha.push({ tipo: 'Código Vazio', detalhe: 'Código interno em branco' });
        }

        // 0b. Descrição vazia (campo obrigatório)
        if (!rawDesc) {
          errosDestaLinha.push({ tipo: 'Descrição Vazia', detalhe: 'Descrição do produto em branco' });
        }

        // 1. EAN vazio
        if (!rawEan) {
          errosDestaLinha.push({ tipo: 'EAN Vazio', detalhe: 'Código de barras em branco' });
        } else {
          // 2. Notação científica (ex.: 7.89E+12, 7,89E+12, 7.89E12)
          if (isNotacaoCientifica(rawEan)) {
            errosDestaLinha.push({ tipo: 'EAN Notação Científica', detalhe: `Valor "${textoOriginalEan}" está em notação exponencial` });
          } else if (eansVistos.has(rawEan)) {
            // 3. EAN duplicado na planilha
            errosDestaLinha.push({ tipo: 'EAN Duplicado', detalhe: `EAN "${rawEan}" aparece mais de uma vez na planilha` });
          } else if (eansExistentesBanco.has(rawEan)) {
            // 3b. EAN já existe no inventário (modo mesclar)
            errosDestaLinha.push({ tipo: 'EAN Duplicado no Inventário', detalhe: `EAN "${rawEan}" já existe no estoque atual (modo mesclar)` });
          } else {
            eansVistos.add(rawEan);
          }
        }

        // 4. Quantidade em estoque (rejeita não numérico, negativo e fracionário)
        const resQtd = parseQuantidade(rawQtd);
        if (!resQtd.valido) {
          errosDestaLinha.push({ tipo: resQtd.tipo, detalhe: resQtd.detalhe });
        }

        // 5. Custo unitário (suporta formato brasileiro com milhar, ponto e R$, rejeita negativo e inválido)
        const resCusto = parseCusto(rawCusto);
        if (!resCusto.valido) {
          errosDestaLinha.push({ tipo: resCusto.tipo, detalhe: resCusto.detalhe });
        }

        if (errosDestaLinha.length > 0) {
          errosDestaLinha.forEach(err => {
            listaErros.push({
              linha: numeroLinhaExcel,
              tipo: err.tipo,
              ean: textoOriginalEan || '(vazio)',
              codigo: rawCod || '(vazio)',
              detalhe: err.detalhe
            });
          });
        } else {
          produtosValidos.push({
            inventarioId,
            codigo: rawCod,
            ean: rawEan,
            descricao: rawDesc,
            categoria: rawCat || 'Geral',
            localizacao: rawLoc || '-',
            qtdEstoque: resQtd.valor,
            custoUnitario: resCusto.valor
          });
        }
      }

      const pct = Math.round((fim / dadosPlanilha.length) * 100);
      atualizarProgresso(pct, `Validando ${fmtNum(fim - 1)} de ${fmtNum(totalLinhas)} registros...`);
      await new Promise(r => setTimeout(r, 0));
    }

    ocultarProgresso();
    exibirRelatorioValidacao(totalLinhas);
  }

  /* Exibe resumo e tabela detalhada de erros */
  function exibirRelatorioValidacao(totalLinhas) {
    const cardRelatorio = $('#card-relatorio');
    $('#resumo-total').textContent = fmtNum(totalLinhas);
    $('#resumo-validos').textContent = fmtNum(produtosValidos.length);
    $('#resumo-erros').textContent = fmtNum(listaErros.length);

    const boxDetalhe = $('#box-detalhe-erros');
    const tbodyErros = $('#tbody-erros');

    if (listaErros.length > 0) {
      const errosExibir = listaErros.slice(0, 200);
      tbodyErros.innerHTML = errosExibir.map(e => `
        <tr>
          <td><strong>Linha ${Number(e.linha)}</strong></td>
          <td><span class="badge-tipo-erro">${esc(e.tipo)}</span></td>
          <td><code>${esc(e.ean)}</code></td>
          <td><code>${esc(e.codigo)}</code></td>
          <td>${esc(e.detalhe)}</td>
        </tr>
      `).join('');

      if (listaErros.length > 200) {
        tbodyErros.innerHTML += `<tr><td colspan="5" style="text-align:center; font-style:italic;" class="muted">... e mais ${fmtNum(listaErros.length - 200)} erros não exibidos na tabela.</td></tr>`;
      }
      boxDetalhe.style.display = 'block';
    } else {
      boxDetalhe.style.display = 'none';
    }

    const btnSalvar = $('#btn-salvar-produtos');
    if (produtosValidos.length === 0) {
      btnSalvar.disabled = true;
      btnSalvar.textContent = 'Nenhum produto válido para gravar';
    } else {
      btnSalvar.disabled = false;
      btnSalvar.textContent = `Confirmar e Gravar ${fmtNum(produtosValidos.length)} Produtos Válidos`;
    }

    cardRelatorio.style.display = 'block';
    cardRelatorio.scrollIntoView({ behavior: 'smooth' });
  }

  /* Grava os dados validados com DB.addMany e suporte a substituir/mesclar */
  async function gravarNoBanco() {
    if (produtosValidos.length === 0) {
      toast('Não há produtos válidos para salvar.', true);
      return;
    }

    const ativo = await App.obterAtivo();
    if (!ativo || ativo.status !== 'aberto') {
      toast('O inventário ativo não está aberto para edição.', true);
      return;
    }

    const modo = ($('input[name="modo-importacao"]:checked') || {}).value || 'substituir';

    if (modo === 'substituir') {
      const qtdBipagens = await DB.count('bipagens', 'inventarioId', ativo.id);
      if (qtdBipagens > 0) {
        const confirmar = confirm(
          `Atenção: Este inventário já possui ${fmtNum(qtdBipagens)} bipagem(ns) registrada(s).\n\n` +
          `Substituir o estoque removerá os produtos anteriores deste inventário e poderá afetar o cruzamento das leituras já realizadas.\n\n` +
          `Deseja continuar e substituir o estoque mesmo assim?`
        );
        if (!confirmar) {
          return;
        }
      }
    }

    const btnSalvar = $('#btn-salvar-produtos');
    btnSalvar.disabled = true;
    definirOperacaoEmAndamento(true);

    let produtosAntigos = [];
    let setIdsAntigos = null;
    let antigosRemovidos = false;

    try {
      let idsProdutosAntigos = [];
      let idsVinculosOrfaos = [];

      if (modo === 'substituir') {
        atualizarProgresso(10, 'Preparando substituição segura do estoque...');
        produtosAntigos = await DB.getAll('produtos', 'inventarioId', ativo.id);
        idsProdutosAntigos = produtosAntigos.map(p => p.id);
        setIdsAntigos = new Set(idsProdutosAntigos);

        const novosEans = new Set(produtosValidos.map(p => p.ean));
        const vincsAntigos = await DB.getAll('vinculosEndereco', 'inventarioId', ativo.id);
        idsVinculosOrfaos = vincsAntigos
          .filter(v => !novosEans.has(v.ean))
          .map(v => v.id);
      }

      atualizarProgresso(20, `Gravando ${fmtNum(produtosValidos.length)} produtos no banco de dados...`);

      await DB.addMany('produtos', produtosValidos, (feitos, total) => {
        const pct = 20 + Math.round((feitos / total) * 65);
        atualizarProgresso(pct, `Gravando registros: ${fmtNum(feitos)} de ${fmtNum(total)}...`);
      });

      if (modo === 'substituir') {
        atualizarProgresso(90, 'Finalizando substituição e removendo registros anteriores...');
        if (idsProdutosAntigos.length > 0) {
          await DB.deleteMany('produtos', idsProdutosAntigos);
          antigosRemovidos = true;
        }
        if (idsVinculosOrfaos.length > 0) {
          await DB.deleteMany('vinculosEndereco', idsVinculosOrfaos);
        }
      }

      atualizarProgresso(100, 'Importação concluída com sucesso!');
      await new Promise(r => setTimeout(r, 300));
      ocultarProgresso();

      toast(`Sucesso: ${fmtNum(produtosValidos.length)} produtos importados para "${ativo.nome}".`);
      reiniciarImportador();
      definirOperacaoEmAndamento(false);

      UI.mostrar('inicio');
    } catch (err) {
      console.error(err);
      if (modo === 'substituir' && setIdsAntigos) {
        try {
          // Remove eventuais produtos novos gravados parcialmente para garantir tudo-ou-nada
          const atuais = await DB.getAll('produtos', 'inventarioId', ativo.id);
          const idsNovosParciais = atuais
            .filter(p => !setIdsAntigos.has(p.id))
            .map(p => p.id);
          if (idsNovosParciais.length > 0) {
            await DB.deleteMany('produtos', idsNovosParciais);
          }
          if (antigosRemovidos && produtosAntigos.length > 0) {
            await DB.addMany('produtos', produtosAntigos);
          }
        } catch (errRollback) {
          console.error('Erro ao reverter substituição parcial:', errRollback);
        }
      }
      ocultarProgresso();
      btnSalvar.disabled = false;
      definirOperacaoEmAndamento(false);
      toast('Erro ao gravar no banco de dados: ' + err.message, true);
    }
  }

  /* Exporta a lista completa de erros de validação em Excel (.xlsx) */
  function exportarErrosXlsx() {
    if (!listaErros || listaErros.length === 0) {
      toast('Não há erros para exportar.', true);
      return;
    }

    const cabecalhosErros = ['Linha Planilha', 'Tipo do Erro', 'EAN Lido', 'Código', 'Detalhe'];
    const linhas = [cabecalhosErros];
    for (let i = 0; i < listaErros.length; i++) {
      const e = listaErros[i];
      linhas.push([
        Number(e.linha),
        sanitizarCelulaExcel(e.tipo),
        sanitizarCelulaExcel(e.ean),
        sanitizarCelulaExcel(e.codigo),
        sanitizarCelulaExcel(e.detalhe)
      ]);
    }

    const ws = XLSX.utils.aoa_to_sheet(linhas);
    const colunasTexto = [1, 2, 3, 4];
    const range = XLSX.utils.decode_range(ws['!ref']);
    for (let R = 1; R <= range.e.r; ++R) {
      for (let c = 0; c < colunasTexto.length; c++) {
        const cel = ws[XLSX.utils.encode_cell({ r: R, c: colunasTexto[c] })];
        if (cel) {
          cel.t = 's';
          cel.z = '@';
        }
      }
    }

    ws['!cols'] = [
      { wch: 15 },
      { wch: 26 },
      { wch: 20 },
      { wch: 16 },
      { wch: 52 }
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Erros_Importacao');
    XLSX.writeFile(wb, 'erros_importacao_estoque.xlsx');
    toast(`Lista completa exportada: ${fmtNum(listaErros.length)} erro(s).`);
  }

  /* 2d. Baixar planilha modelo em .xlsx */
  function baixarPlanilhaModelo() {
    const cabecalhosModelo = [
      'Código Interno', 'EAN', 'Descrição', 'Categoria', 'Localização', 'Qtd Estoque', 'Custo Unitário'
    ];

    const linhasModelo = [
      cabecalhosModelo,
      ['P00001', '0789123456789', 'Arroz Branco Tipo 1 5kg Sabor Caseiro', 'Mercearia', 'A-01-1', 45, 23.50],
      ['P00002', '7891000315507', 'Feijão Carioca 1kg Bom Gosto', 'Mercearia', 'A-01-2', 30, 8.90],
      ['P00003', '0789835741001', 'Azeite de Oliva Extra Virgem 500ml Vale Doce', 'Mercearia', 'A-02-1', 18, 34.90],
    ];

    const ws = XLSX.utils.aoa_to_sheet(linhasModelo);

    // Formata EAN e Código Interno explicitamente como texto ('s' e '@')
    const range = XLSX.utils.decode_range(ws['!ref']);
    for (let R = 1; R <= range.e.r; ++R) {
      const celA = ws[XLSX.utils.encode_cell({ r: R, c: 0 })];
      if (celA) { celA.t = 's'; celA.z = '@'; }
      const celB = ws[XLSX.utils.encode_cell({ r: R, c: 1 })];
      if (celB) { celB.t = 's'; celB.z = '@'; }
    }

    ws['!cols'] = [
      { wch: 16 },
      { wch: 18 },
      { wch: 45 },
      { wch: 18 },
      { wch: 14 },
      { wch: 14 },
      { wch: 15 }
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Estoque_Modelo');

    XLSX.writeFile(wb, 'planilha_modelo_estoque.xlsx');
    toast('Planilha-modelo baixada com sucesso.');
  }

  return {
    inicializar,
    aoAbrirTela,
    baixarPlanilhaModelo,
    parseQuantidade,
    parseCusto,
    isNotacaoCientifica,
    normalizarTextoMapeamento,
    detectarColunaExata,
    detectarColunaParcial,
    autoDetectarColuna
  };
})();

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    Importador.inicializar();
    UI.aoMudarTela((tela) => {
      if (tela === 'importar') {
        Importador.aoAbrirTela();
      }
    });
  });
}

if (typeof module !== 'undefined') {
  module.exports = {
    ...Importador,
    parseQuantidade: Importador.parseQuantidade,
    parseCusto: Importador.parseCusto,
    isNotacaoCientifica: Importador.isNotacaoCientifica
  };
}
