#!/usr/bin/env python3
"""Gera dados de teste para o sistema de inventário.

Saídas (pasta ../dados_teste, ou o diretório passado como 1º argumento):
  estoque_teste_500.xlsx    500 produtos válidos
  estoque_teste_50000.xlsx  50.000 produtos válidos (performance)
  estoque_com_erros.xlsx    100 produtos com erros propositais
  gabarito_erros.txt        (extra) lista dos erros propositais do arquivo acima
  bipagens_teste.txt        um EAN por linha (contagem simulada do estoque de 500)
  gabarito.txt              divergências criadas nas bipagens

Uso: python gerar_dados_teste.py [pasta_saida] [--seed N]
"""
import random
import sys
from pathlib import Path

import pandas as pd
from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

COLUNAS = ["Código Interno", "EAN", "Descrição", "Categoria",
           "Localização", "Qtd Estoque", "Custo Unitário"]

# categoria -> (produtos, (min, max) custo, corredor)
CATALOGO = {
    "Mercearia": (["Arroz Branco", "Arroz Integral", "Feijão Carioca", "Feijão Preto", "Macarrão Espaguete",
                   "Macarrão Parafuso", "Açúcar Refinado", "Açúcar Cristal", "Sal Refinado", "Farinha de Trigo",
                   "Farinha de Mandioca", "Óleo de Soja", "Azeite de Oliva", "Molho de Tomate", "Extrato de Tomate",
                   "Milho Verde", "Ervilha em Conserva", "Sardinha em Lata", "Atum em Lata", "Café Torrado",
                   "Achocolatado em Pó", "Biscoito Cream Cracker", "Biscoito Recheado", "Aveia em Flocos"],
                  (2.5, 38.0), "A"),
    "Bebidas": (["Refrigerante Cola", "Refrigerante Guaraná", "Suco de Laranja", "Suco de Uva", "Água Mineral",
                 "Água com Gás", "Cerveja Pilsen", "Energético", "Chá Gelado", "Água de Coco", "Isotônico",
                 "Vinho Tinto Suave", "Néctar de Pêssego"],
                (2.0, 45.0), "B"),
    "Laticínios": (["Leite Integral", "Leite Desnatado", "Iogurte Natural", "Iogurte de Morango", "Queijo Mussarela",
                    "Queijo Prato", "Requeijão Cremoso", "Manteiga", "Margarina", "Creme de Leite", "Leite Condensado",
                    "Cream Cheese", "Bebida Láctea"],
                   (3.0, 42.0), "C"),
    "Limpeza": (["Detergente Líquido", "Sabão em Pó", "Sabão em Barra", "Amaciante", "Desinfetante", "Água Sanitária",
                 "Limpador Multiuso", "Esponja de Cozinha", "Saco de Lixo", "Lustra Móveis", "Limpa Vidros",
                 "Desengordurante"],
                (1.8, 30.0), "D"),
    "Higiene Pessoal": (["Sabonete", "Shampoo", "Condicionador", "Creme Dental", "Escova Dental", "Desodorante Aerosol",
                         "Papel Higiênico", "Absorvente", "Fio Dental", "Enxaguante Bucal", "Cotonete"],
                        (2.0, 28.0), "E"),
    "Hortifruti": (["Banana Prata", "Maçã Fuji", "Tomate Italiano", "Batata Inglesa", "Cebola", "Cenoura",
                    "Alface Crespa", "Laranja Pera", "Limão Tahiti", "Mamão Formosa"],
                   (1.5, 15.0), "F"),
    "Carnes e Frios": (["Presunto Fatiado", "Mortadela", "Linguiça Calabresa", "Salsicha", "Bacon", "Peito de Frango",
                        "Carne Moída", "Hambúrguer Bovino", "Salame"],
                       (6.0, 55.0), "G"),
    "Padaria": (["Pão de Forma", "Pão Francês", "Bolo de Cenoura", "Torrada", "Pão de Queijo Congelado", "Bisnaguinha"],
                (3.0, 20.0), "H"),
    "Congelados": (["Lasanha Congelada", "Pizza Congelada", "Sorvete", "Batata Frita Congelada", "Nuggets de Frango",
                    "Polpa de Fruta"],
                   (6.0, 40.0), "I"),
}
MARCAS = ["Sabor Caseiro", "Campo Verde", "Dona Maria", "Bom Gosto", "Nutrimax", "Fazenda Real", "Vale Doce",
          "Pura Vida", "Tio João", "Santa Clara", "Brilhante", "Serra Azul", "Mais Sabor", "Gran Casa"]
TAMANHOS = ["200g", "250g", "400g", "500g", "1kg", "2kg", "5kg", "350ml", "500ml", "900ml", "1L", "1,5L", "2L",
            "12 un", "6 un", "Pct 10 un"]


def digito_ean13(base12: str) -> str:
    soma = sum(int(d) * (1 if i % 2 == 0 else 3) for i, d in enumerate(base12))
    return str((10 - soma % 10) % 10)


def ean_valido(rng: random.Random, zero: bool = False) -> str:
    if zero:
        base = "0" + "".join(rng.choice("0123456789") for _ in range(11))
    else:
        base = "789" + "".join(rng.choice("0123456789") for _ in range(9))
        if rng.random() < 0.3:  # outros prefixos GS1
            base = rng.choice(["789", "790", "560", "400", "500", "978"]) + base[3:]
    return base + digito_ean13(base)


def gerar_produtos(n: int, rng: random.Random, eans_usados: set | None = None) -> pd.DataFrame:
    usados = eans_usados if eans_usados is not None else set()
    descricoes, linhas = set(), []
    cats = list(CATALOGO)
    for i in range(1, n + 1):
        cat = rng.choices(cats, weights=[len(CATALOGO[c][0]) for c in cats])[0]
        produtos, (cmin, cmax), corredor = CATALOGO[cat]
        # descrição única
        for tentativa in range(50):
            desc = f"{rng.choice(produtos)} {rng.choice(MARCAS)} {rng.choice(TAMANHOS)}"
            if desc not in descricoes:
                break
        else:
            desc = f"{desc} V{i}"
        descricoes.add(desc)

        zero = rng.random() < 0.12
        ean = ean_valido(rng, zero)
        while ean in usados:
            ean = ean_valido(rng, zero)
        usados.add(ean)

        loc = f"{corredor}-{rng.randint(1, 20):02d}-{rng.randint(1, 5)}"
        linhas.append({
            "Código Interno": f"P{i:06d}",
            "EAN": ean,
            "Descrição": desc,
            "Categoria": cat,
            "Localização": loc,
            "Qtd Estoque": rng.randint(3, 60),
            "Custo Unitário": round(rng.uniform(cmin, cmax), 2),
        })
    return pd.DataFrame(linhas, columns=COLUNAS)


def salvar_xlsx(df: pd.DataFrame, caminho: Path) -> None:
    """Salva garantindo Código/EAN como texto ('@')."""
    with pd.ExcelWriter(caminho, engine="openpyxl") as w:
        df.to_excel(w, index=False, sheet_name="Estoque")
        ws = w.sheets["Estoque"]
        larguras = [16, 16, 48, 18, 14, 13, 15]
        for i, larg in enumerate(larguras, 1):
            ws.column_dimensions[get_column_letter(i)].width = larg
        for col in (1, 2):
            for row in ws.iter_rows(min_row=2, min_col=col, max_col=col):
                for c in row:
                    c.number_format = "@"
        for row in ws.iter_rows(min_row=2, min_col=7, max_col=7):
            for c in row:
                c.number_format = "0.00"
        ws.freeze_panes = "A2"


# ---------------------------------------------------------------- erros
def gerar_com_erros(rng: random.Random, caminho: Path, caminho_gab: Path) -> None:
    df = gerar_produtos(100, rng).astype(object)
    idx = list(range(100))
    rng.shuffle(idx)
    fatias = {}
    pos = 0
    for nome, q in [("EAN vazio", 15), ("EAN duplicado", 15), ("Quantidade com texto", 15),
                    ("Custo negativo", 15), ("Espaços nos códigos", 20), ("EAN em notação científica", 10)]:
        fatias[nome] = idx[pos:pos + q]
        pos += q
    # 10 restantes ficam válidos (controle)
    gab = []

    def reg(tipo, i, detalhe):
        gab.append(f"{tipo:<28} linha Excel {i + 2:>3} | {df.at[i, 'Código Interno'].strip():<8} | {detalhe}")

    for i in fatias["EAN vazio"]:
        df.at[i, "EAN"] = None if rng.random() < 0.5 else ""
        reg("EAN vazio", i, "EAN em branco")

    validos = [i for i in idx[pos:]]  # fonte de EANs para duplicar
    for i in fatias["EAN duplicado"]:
        origem = rng.choice(validos)
        df.at[i, "EAN"] = df.at[origem, "EAN"]
        reg("EAN duplicado", i, f"EAN {df.at[i, 'EAN']} igual ao de {df.at[origem, 'Código Interno']} (linha {origem + 2})")

    for i in fatias["Quantidade com texto"]:
        txt = rng.choice(["dez", "abc", "12 un", "N/D", "vinte e cinco", "--", "5,5x", "caixa"])
        df.at[i, "Qtd Estoque"] = txt
        reg("Quantidade com texto", i, f"Qtd = '{txt}'")

    for i in fatias["Custo negativo"]:
        df.at[i, "Custo Unitário"] = -abs(df.at[i, "Custo Unitário"])
        reg("Custo negativo", i, f"Custo = {df.at[i, 'Custo Unitário']}")

    for i in fatias["Espaços nos códigos"]:
        cod, ean = df.at[i, "Código Interno"], df.at[i, "EAN"]
        modo = rng.choice(["cod", "ean", "ambos"])
        if modo in ("cod", "ambos"):
            df.at[i, "Código Interno"] = rng.choice([f" {cod}", f"{cod} ", f" {cod} ", f"{cod[:3]} {cod[3:]}"])
        if modo in ("ean", "ambos"):
            df.at[i, "EAN"] = rng.choice([f" {ean}", f"{ean} ", f" {ean} "])
        reg("Espaços nos códigos", i, f"Código='{df.at[i, 'Código Interno']}' EAN='{df.at[i, 'EAN']}'")

    cientificas = []
    for i in fatias["EAN em notação científica"]:
        ean = df.at[i, "EAN"]
        df.at[i, "EAN"] = float(ean)  # número: Excel exibe 7,89E+12, perdendo dígitos
        cientificas.append(i)
        reg("EAN em notação científica", i, f"EAN original {ean} gravado como número {float(ean):.5E}")

    salvar_xlsx(df, caminho)
    # células científicas: formato numérico científico real
    wb = load_workbook(caminho)
    ws = wb["Estoque"]
    for i in cientificas:
        c = ws.cell(row=i + 2, column=2)
        c.number_format = "0.00E+00"
    wb.save(caminho)

    gab.sort(key=lambda s: (s.split("linha Excel")[0], int(s.split("linha Excel")[1].split("|")[0])))
    resumo = [f"{k}: {len(v)}" for k, v in fatias.items()] + [f"Linhas sem erro (controle): {100 - pos}"]
    caminho_gab.write_text("GABARITO DE ERROS - estoque_com_erros.xlsx\n" + "\n".join(resumo) +
                           "\n\n" + "\n".join(gab) + "\n", encoding="utf-8")


# ------------------------------------------------------------- bipagens
def gerar_bipagens(df: pd.DataFrame, rng: random.Random, caminho: Path, caminho_gab: Path) -> None:
    n = len(df)
    ordem = list(range(n))
    rng.shuffle(ordem)
    n_falta, n_sobra, n_nunca = round(n * .10), round(n * .10), round(n * .05)
    n_inexist = round(n * .05)
    n_ok = n - n_falta - n_sobra - n_nunca
    grupos = {"falta": ordem[:n_falta], "sobra": ordem[n_falta:n_falta + n_sobra],
              "nunca": ordem[n_falta + n_sobra:n_falta + n_sobra + n_nunca]}

    bips, gab_linhas = [], {"falta": [], "sobra": [], "nunca": []}
    eans_base = set(df["EAN"])
    tipo_de = {i: t for t, g in grupos.items() for i in g}
    for i in range(n):
        r = df.iloc[i]
        ean, qtd = r["EAN"], int(r["Qtd Estoque"])
        tipo = tipo_de.get(i, "ok")
        if tipo == "ok":
            cont = qtd
        elif tipo == "falta":
            cont = rng.randint(1, qtd - 1)
        elif tipo == "sobra":
            cont = qtd + rng.randint(1, max(2, qtd // 3))
        else:
            cont = 0
        bips += [ean] * cont
        if tipo != "ok":
            gab_linhas[tipo].append((r["Código Interno"], ean, r["Descrição"], qtd, cont))

    inexistentes = []
    while len(inexistentes) < n_inexist:
        e = ean_valido(rng, rng.random() < .2)
        if e not in eans_base and e not in {x for x, _ in inexistentes}:
            inexistentes.append((e, rng.randint(1, 3)))
    for e, q in inexistentes:
        bips += [e] * q
    rng.shuffle(bips)
    caminho.write_text("\n".join(bips) + "\n", encoding="utf-8")

    def bloco(titulo, itens, fmt):
        out = [f"=== {titulo} ({len(itens)}) ==="]
        out += [fmt(x) for x in sorted(itens)]
        return out + [""]

    linhas = [f"GABARITO - bipagens_teste.txt ({len(bips)} bipagens, {n} produtos no estoque)",
              f"Corretos: {n_ok} | Faltando unidades: {n_falta} | Sobrando: {n_sobra} | "
              f"Nunca bipados: {n_nunca} | EANs inexistentes: {n_inexist}", ""]
    linhas += bloco("FALTANDO UNIDADES (bipado < estoque)", gab_linhas["falta"],
                    lambda x: f"{x[0]} | EAN {x[1]} | {x[2]} | estoque {x[3]} | bipado {x[4]} | diferença {x[4]-x[3]}")
    linhas += bloco("SOBRANDO UNIDADES (bipado > estoque)", gab_linhas["sobra"],
                    lambda x: f"{x[0]} | EAN {x[1]} | {x[2]} | estoque {x[3]} | bipado {x[4]} | diferença +{x[4]-x[3]}")
    linhas += bloco("NUNCA BIPADOS (bipado = 0)", gab_linhas["nunca"],
                    lambda x: f"{x[0]} | EAN {x[1]} | {x[2]} | estoque {x[3]} | bipado 0 | diferença -{x[3]}")
    linhas += bloco("EANs INEXISTENTES NO CADASTRO", inexistentes, lambda x: f"EAN {x[0]} | bipado {x[1]}x")
    caminho_gab.write_text("\n".join(linhas), encoding="utf-8")


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    seed = 42
    if "--seed" in sys.argv:
        seed = int(sys.argv[sys.argv.index("--seed") + 1])
        args = [a for a in args if a != str(seed)]
    saida = Path(args[0]) if args else Path(__file__).resolve().parent.parent / "dados_teste"
    saida.mkdir(parents=True, exist_ok=True)
    rng = random.Random(seed)

    df500 = gerar_produtos(500, rng)
    salvar_xlsx(df500, saida / "estoque_teste_500.xlsx")
    salvar_xlsx(gerar_produtos(50000, rng), saida / "estoque_teste_50000.xlsx")
    gerar_com_erros(rng, saida / "estoque_com_erros.xlsx", saida / "gabarito_erros.txt")
    gerar_bipagens(df500, rng, saida / "bipagens_teste.txt", saida / "gabarito.txt")

    for f in sorted(saida.iterdir()):
        print(f"{f.name:<28} {f.stat().st_size:>10,} bytes")


if __name__ == "__main__":
    main()
