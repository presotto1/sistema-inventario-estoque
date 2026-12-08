/* Navegação, toast, normalização e helpers de interface. Expõe o objeto global UI. */
const UI = (() => {
  const ouvintes = [];
  let atual = null;
  let timerToast = null;
  let operacaoEmAndamento = false;

  const $ = (sel, raiz = document) => raiz.querySelector(sel);
  const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];

  function abrirMenu(abrir) { document.body.classList.toggle('menu-aberto', abrir); }

  /* Troca de tela sem recarregar */
  function mostrar(tela, { atualizarHash = true } = {}) {
    if (operacaoEmAndamento) {
      toast('Aguarde a conclusão do processamento em andamento.', true);
      return;
    }
    const alvo = $('#tela-' + tela);
    if (!alvo) return;
    $$('.tela').forEach(t => t.classList.toggle('ativa', t === alvo));
    $$('.nav-btn').forEach(b => b.classList.toggle('ativo', b.dataset.tela === tela));
    atual = tela;
    abrirMenu(false);
    if (atualizarHash) history.replaceState(null, '', '#' + tela);
    window.scrollTo(0, 0);
    ouvintes.forEach(fn => fn(tela));
  }

  function aoMudarTela(fn) { ouvintes.push(fn); }

  function iniciarNavegacao(telaPadrao = 'inicio') {
    $$('.nav-btn').forEach(b => b.addEventListener('click', () => mostrar(b.dataset.tela)));
    $('#btn-menu').addEventListener('click', () => abrirMenu(true));
    $('#overlay').addEventListener('click', () => abrirMenu(false));

    // Protege contra fechar a aba durante gravação em lote
    window.addEventListener('beforeunload', (e) => {
      if (operacaoEmAndamento) {
        e.preventDefault();
        e.returnValue = 'Há uma operação de gravação em andamento. Deseja realmente sair?';
        return e.returnValue;
      }
    });

    const inicial = location.hash.slice(1);
    mostrar($('#tela-' + inicial) ? inicial : telaPadrao);
  }

  function definirOperacaoEmAndamento(ativo) {
    operacaoEmAndamento = Boolean(ativo);
  }

  function toast(msg, erro = false) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('erro', erro);
    el.classList.add('show');
    clearTimeout(timerToast);
    timerToast = setTimeout(() => el.classList.remove('show'), 3400);
  }

  /* Sanitiza strings antes de inserir no HTML (Prevenção XSS) */
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  }

  /* Previne Formula Injection (DDE) ao exportar textos para Excel (preserva placeholder "-") */
  function sanitizarCelulaExcel(s) {
    const txt = String(s ?? '').trim();
    if (txt === '' || txt === '-') return txt;
    if (/^[=+\-@\t\r]/.test(txt)) {
      return "'" + txt;
    }
    return txt;
  }

  /* Normaliza EAN mantendo zeros à esquerda como string e removendo espaços/controles */
  function normalizarEan(valor) {
    return String(valor ?? '')
      .replace(/[\u0000-\u001F\u007F-\u009F\s]+/g, '')
      .toUpperCase();
  }

  /* Normaliza Código Interno (trim, sem espaços internos, maiúsculas) */
  function normalizarCodigo(valor) {
    return String(valor ?? '')
      .replace(/[\u0000-\u001F\u007F-\u009F]+/g, '')
      .trim()
      .replace(/\s+/g, '')
      .toUpperCase();
  }

  function formatarData(iso) {
    if (!iso) return '';
    const partes = String(iso).split('-');
    if (partes.length !== 3) return String(iso);
    const [a, m, d] = partes;
    return `${d}/${m}/${a}`;
  }

  /* Arredonda valor monetário para centavos sem erro binário IEEE-754 (ex.: 1.005 -> 1.01) */
  function arredondarCentavos(valor) {
    const n = Number(valor);
    if (!Number.isFinite(n) || n === 0) return 0;
    const sinal = n < 0 ? -1 : 1;
    const abs = Math.abs(n);
    const escalado = Number(`${abs}e+2`);
    const base = Number.isFinite(escalado) ? escalado : abs * 100;
    const centavos = Math.round(base + Number.EPSILON * Math.max(1, base) * 8);
    return centavos === 0 ? 0 : (sinal * centavos) / 100;
  }

  const fmtNum = (n) => Number(n || 0).toLocaleString('pt-BR');

  const fmtMoeda = (val) => Number(val || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });

  function debounce(fn, espera = 180) {
    let t = null;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), espera);
    };
  }

  return {
    $,
    $$,
    mostrar,
    aoMudarTela,
    iniciarNavegacao,
    definirOperacaoEmAndamento,
    toast,
    esc,
    sanitizarCelulaExcel,
    normalizarEan,
    normalizarCodigo,
    formatarData,
    arredondarCentavos,
    fmtNum,
    fmtMoeda,
    debounce,
    get telaAtual() { return atual; }
  };
})();

if (typeof module !== 'undefined') {
  module.exports = {
    ...UI,
    normalizarEan: UI.normalizarEan,
    normalizarCodigo: UI.normalizarCodigo,
    sanitizarCelulaExcel: UI.sanitizarCelulaExcel,
    arredondarCentavos: UI.arredondarCentavos
  };
}
