/* IndexedDB — API genérica. Expõe o objeto global DB. */
const DB = (() => {
  const NOME = 'inventario-db';
  const VERSAO = 4;
  let conexao = null;

  /* Migrações incrementais do schema por versão (preservando dados existentes) */
  function migrarEstrutura(db, oldVersion, tx) {
    if (oldVersion < 1) {
      if (!db.objectStoreNames.contains('inventarios')) {
        const inv = db.createObjectStore('inventarios', { keyPath: 'id', autoIncrement: true });
        inv.createIndex('status', 'status');
      }

      if (!db.objectStoreNames.contains('produtos')) {
        const prod = db.createObjectStore('produtos', { keyPath: 'id', autoIncrement: true });
        prod.createIndex('inventarioId', 'inventarioId');
        prod.createIndex('inv_ean', ['inventarioId', 'ean']);
        prod.createIndex('inv_codigo', ['inventarioId', 'codigo']);
      }

      if (!db.objectStoreNames.contains('bipagens')) {
        const bip = db.createObjectStore('bipagens', { keyPath: 'id', autoIncrement: true });
        bip.createIndex('inventarioId', 'inventarioId');
        bip.createIndex('inv_ean', ['inventarioId', 'ean']);
      }

      if (!db.objectStoreNames.contains('configuracoes')) {
        db.createObjectStore('configuracoes', { keyPath: 'chave' });
      }

      if (!db.objectStoreNames.contains('logs')) {
        const logs = db.createObjectStore('logs', { keyPath: 'id', autoIncrement: true });
        logs.createIndex('inventarioId', 'inventarioId');
      }
    }

    if (oldVersion < 2) {
      if (!db.objectStoreNames.contains('operadores')) {
        const op = db.createObjectStore('operadores', { keyPath: 'id', autoIncrement: true });
        op.createIndex('codigo', 'codigo', { unique: true });
        op.createIndex('status', 'status');
      }

      if (tx && db.objectStoreNames.contains('logs')) {
        const logsStore = tx.objectStore('logs');
        if (!logsStore.indexNames.contains('inv_ean')) {
          logsStore.createIndex('inv_ean', ['inventarioId', 'ean']);
        }
        if (!logsStore.indexNames.contains('operadorCodigo')) {
          logsStore.createIndex('operadorCodigo', 'operadorCodigo');
        }
      }
    }

    if (oldVersion < 3) {
      if (!db.objectStoreNames.contains('enderecos')) {
        const end = db.createObjectStore('enderecos', { keyPath: 'id', autoIncrement: true });
        end.createIndex('codigo', 'codigo', { unique: true });
        end.createIndex('chaveEstrutura', 'chaveEstrutura', { unique: true });
        end.createIndex('status', 'status');
      }

      if (!db.objectStoreNames.contains('vinculosEndereco')) {
        const vinc = db.createObjectStore('vinculosEndereco', { keyPath: 'id', autoIncrement: true });
        vinc.createIndex('inventarioId', 'inventarioId');
        vinc.createIndex('enderecoId', 'enderecoId');
        vinc.createIndex('inv_ean', ['inventarioId', 'ean']);
        vinc.createIndex('inv_endereco', ['inventarioId', 'enderecoId']);
        vinc.createIndex('inv_ean_end', ['inventarioId', 'ean', 'enderecoId'], { unique: true });
      }

      if (!db.objectStoreNames.contains('enderecosInventario')) {
        const escopo = db.createObjectStore('enderecosInventario', { keyPath: 'id', autoIncrement: true });
        escopo.createIndex('inventarioId', 'inventarioId');
        escopo.createIndex('enderecoId', 'enderecoId');
        escopo.createIndex('inv_endereco', ['inventarioId', 'enderecoId'], { unique: true });
      }
    }

    if (oldVersion < 4) {
      if (!db.objectStoreNames.contains('ajustesContagem')) {
        const aj = db.createObjectStore('ajustesContagem', { keyPath: 'id', autoIncrement: true });
        aj.createIndex('inventarioId', 'inventarioId');
        aj.createIndex('inv_ean', ['inventarioId', 'ean']);
        aj.createIndex('bipagemOriginalId', 'bipagemOriginalId');
        aj.createIndex('estornoBipagemId', 'estornoBipagemId', { unique: true });
        aj.createIndex('operadorCodigo', 'operadorCodigo');
        aj.createIndex('inv_endereco', ['inventarioId', 'enderecoId']);
      }
    }
  }

  function tratarErroBanco(err) {
    if (!err) return new Error('Erro desconhecido no banco de dados.');
    if (err.name === 'QuotaExceededError') {
      return new Error('Espaço em disco insuficiente no navegador (QuotaExceededError). Exporte um backup e limpe inventários antigos.');
    }
    return err;
  }

  function abrir() {
    if (conexao) return Promise.resolve(conexao);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(NOME, VERSAO);
      req.onupgradeneeded = (e) => migrarEstrutura(req.result, e.oldVersion, req.transaction);
      req.onsuccess = () => {
        conexao = req.result;
        conexao.onversionchange = () => {
          conexao.close();
          conexao = null;
          alert('O banco de dados foi atualizado em outra aba ou janela. Por favor, recarregue a página.');
        };
        conexao.onclose = () => {
          conexao = null;
        };
        resolve(conexao);
      };
      req.onerror = () => reject(tratarErroBanco(req.error));
      req.onblocked = () => reject(new Error('Banco de dados bloqueado por outra aba aberta. Feche as outras abas e tente novamente.'));
    });
  }

  const promessa = (req) => new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(tratarErroBanco(req.error));
  });

  /* Executa operação de escrita readwrite aguardando confirmação real da transação (tx.oncomplete) */
  async function escrever(nome, executarReq) {
    const db = await abrir();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(nome, 'readwrite');
      const st = tx.objectStore(nome);
      const req = executarReq(st);
      let resultado;
      let finalizado = false;
      const falhar = (err) => {
        if (finalizado) return;
        finalizado = true;
        reject(tratarErroBanco(err));
      };

      req.onsuccess = () => {
        resultado = req.result;
      };
      req.onerror = () => {
        falhar(req.error || tx.error || new Error(`Falha na operação de escrita em "${nome}".`));
      };
      tx.oncomplete = () => {
        if (finalizado) return;
        finalizado = true;
        resolve(resultado);
      };
      tx.onerror = () => {
        falhar(tx.error || req.error || new Error(`Erro na transação de escrita em "${nome}".`));
      };
      tx.onabort = () => {
        falhar(tx.error || req.error || new Error(`Transação de escrita em "${nome}" foi abortada.`));
      };
    });
  }

  async function store(nome, modo = 'readonly') {
    const db = await abrir();
    return db.transaction(nome, modo).objectStore(nome);
  }

  /* Seleciona a origem: o store ou um índice dele */
  function origem(st, indice) { return indice ? st.index(indice) : st; }

  const add = (nome, valor) => escrever(nome, (st) => st.add(valor));
  const put = (nome, valor) => escrever(nome, (st) => st.put(valor));
  const get = async (nome, chave) => promessa((await store(nome)).get(chave));
  const remover = (nome, chave) => escrever(nome, (st) => st.delete(chave));
  const clear = (nome) => escrever(nome, (st) => st.clear());

  /* Limpa várias stores em uma única transação atômica */
  async function clearMany(nomes) {
    if (!Array.isArray(nomes) || nomes.length === 0) return;
    const db = await abrir();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(nomes, 'readwrite');
      for (let i = 0; i < nomes.length; i++) {
        tx.objectStore(nomes[i]).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tratarErroBanco(tx.error));
      tx.onabort = () => reject(tratarErroBanco(tx.error || new Error('Transação de limpeza múltipla abortada')));
    });
  }

  /* getAll(nome) ou getAll(nome, 'indice', valorOuIntervalo) */
  async function getAll(nome, indice, consulta) {
    const st = await store(nome);
    return promessa(origem(st, indice).getAll(consulta));
  }

  /* getOne(nome, indice, consulta): busca o primeiro registro que atende ao índice */
  async function getOne(nome, indice, consulta) {
    const st = await store(nome);
    return promessa(origem(st, indice).get(consulta));
  }

  /* getLast(nome, indice, consulta, limite, filtroFn): busca os últimos N registros (com filtro opcional) via cursor reverso */
  async function getLast(nome, indice, consulta, limite = 20, filtroFn = null) {
    const db = await abrir();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(nome, 'readonly');
      const st = tx.objectStore(nome);
      const src = indice ? st.index(indice) : st;
      const intervalo = consulta !== undefined ? IDBKeyRange.only(consulta) : null;
      const req = src.openCursor(intervalo, 'prev');
      const resultado = [];

      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor && resultado.length < limite) {
          if (!filtroFn || filtroFn(cursor.value)) {
            resultado.push(cursor.value);
          }
          if (resultado.length < limite) {
            cursor.continue();
          } else {
            resolve(resultado);
          }
        } else {
          resolve(resultado);
        }
      };
      req.onerror = () => reject(tratarErroBanco(req.error));
    });
  }

  /* count(nome) ou count(nome, 'indice', valorOuIntervalo) */
  async function count(nome, indice, consulta) {
    const st = await store(nome);
    return promessa(origem(st, indice).count(consulta));
  }

  /* Remove múltiplos registros por chave primária em uma única transação atômica */
  async function deleteMany(nome, ids) {
    if (!Array.isArray(ids) || ids.length === 0) return 0;
    const db = await abrir();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(nome, 'readwrite');
      const st = tx.objectStore(nome);
      for (let i = 0; i < ids.length; i++) {
        st.delete(ids[i]);
      }
      tx.oncomplete = () => resolve(ids.length);
      tx.onerror = () => reject(tratarErroBanco(tx.error));
      tx.onabort = () => reject(tratarErroBanco(tx.error || new Error(`Transação de exclusão em lote em "${nome}" foi abortada.`)));
    });
  }

  /* Executa exclusões por índice, por chave e limpeza condicional de configurações em uma única transação atômica */
  async function deleteAtomic({ porIndice = [], porChave = [], limparConfigSeIgual = [] } = {}) {
    const storesSet = new Set();
    for (let i = 0; i < porIndice.length; i++) storesSet.add(porIndice[i].store);
    for (let i = 0; i < porChave.length; i++) storesSet.add(porChave[i].store);
    for (let i = 0; i < limparConfigSeIgual.length; i++) {
      storesSet.add(limparConfigSeIgual[i].store || 'configuracoes');
    }
    const stores = [...storesSet];
    if (stores.length === 0) return;

    const db = await abrir();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      let finalizado = false;
      const falhar = (err) => {
        if (finalizado) return;
        finalizado = true;
        reject(tratarErroBanco(err));
      };

      for (let i = 0; i < porIndice.length; i++) {
        const { store: nome, indice, valor } = porIndice[i];
        const st = tx.objectStore(nome);
        const intervalo = valor !== undefined ? IDBKeyRange.only(valor) : null;
        const req = (indice ? st.index(indice) : st).openKeyCursor(intervalo);
        req.onsuccess = (e) => {
          const cursor = e.target.result;
          if (cursor) {
            st.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
      }

      for (let i = 0; i < porChave.length; i++) {
        const { store: nome, chave } = porChave[i];
        tx.objectStore(nome).delete(chave);
      }

      for (let i = 0; i < limparConfigSeIgual.length; i++) {
        const { store: nome = 'configuracoes', chave, valorEsperado } = limparConfigSeIgual[i];
        const st = tx.objectStore(nome);
        const req = st.get(chave);
        req.onsuccess = () => {
          if (req.result && req.result.valor === valorEsperado) {
            st.delete(chave);
          }
        };
      }

      tx.oncomplete = () => {
        if (finalizado) return;
        finalizado = true;
        resolve();
      };
      tx.onerror = () => falhar(tx.error || new Error('Erro na transação atômica de exclusão.'));
      tx.onabort = () => falhar(tx.error || new Error('Transação atômica de exclusão foi abortada.'));
    });
  }

  /* Remove registros que atendem a um índice/consulta (ex.: todos de um inventário) */
  async function deleteWhere(nome, indice, consulta) {
    const db = await abrir();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(nome, 'readwrite');
      const st = tx.objectStore(nome);
      const intervalo = consulta !== undefined ? IDBKeyRange.only(consulta) : null;
      const req = (indice ? st.index(indice) : st).openKeyCursor(intervalo);
      let removidos = 0;
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          st.delete(cursor.primaryKey);
          removidos++;
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve(removidos);
      tx.onerror = () => reject(tratarErroBanco(tx.error));
      tx.onabort = () => reject(tratarErroBanco(tx.error || new Error('Transação de exclusão abortada')));
    });
  }

  /* Insere vários registros em lotes para não estourar a memória nem travar a UI.
     onProgresso(feitos, total) é chamado a cada lote concluído. */
  async function addMany(nome, lista, onProgresso) {
    if (!lista || lista.length === 0) {
      if (onProgresso) onProgresso(0, 0);
      return 0;
    }
    const db = await abrir();
    const TAM_LOTE = 5000;
    let feitos = 0;
    for (let i = 0; i < lista.length; i += TAM_LOTE) {
      const lote = lista.slice(i, i + TAM_LOTE);
      await new Promise((resolve, reject) => {
        const tx = db.transaction(nome, 'readwrite');
        const st = tx.objectStore(nome);
        for (let j = 0; j < lote.length; j++) {
          st.add(lote[j]);
        }
        tx.oncomplete = () => {
          feitos += lote.length;
          if (onProgresso) onProgresso(feitos, lista.length);
          resolve();
        };
        tx.onerror = () => reject(tratarErroBanco(tx.error));
        tx.onabort = () => reject(tratarErroBanco(tx.error || new Error('Transação em lote abortada')));
      });
      // Permite repintura da UI entre lotes
      await new Promise(r => setTimeout(r, 0));
    }
    return lista.length;
  }

  /* Substitui múltiplas stores em uma única transação atômica readwrite (limpa e grava tudo ou faz rollback automático) */
  async function replaceAllStores(mapaStores) {
    const nomes = Object.keys(mapaStores || {});
    if (nomes.length === 0) return;
    const db = await abrir();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(nomes, 'readwrite');
      for (let i = 0; i < nomes.length; i++) {
        const nome = nomes[i];
        const st = tx.objectStore(nome);
        st.clear();
        const lista = mapaStores[nome] || [];
        for (let j = 0; j < lista.length; j++) {
          st.add(lista[j]);
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tratarErroBanco(tx.error));
      tx.onabort = () => reject(tratarErroBanco(tx.error || new Error('Transação atômica de restauração abortada')));
    });
  }

  return {
    VERSAO,
    abrir,
    add,
    put,
    get,
    getOne,
    getLast,
    getAll,
    delete: remover,
    deleteMany,
    deleteAtomic,
    deleteWhere,
    clear,
    clearMany,
    count,
    addMany,
    replaceAllStores
  };
})();
