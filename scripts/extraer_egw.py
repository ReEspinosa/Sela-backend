"""
scripts/extraer_egw.py
Convierte los PDFs de Elena G. de White (descargados de EGW Writings) en
fragmentos limpios con su referencia, listos para subir con ingest-egw.js.

Uso (desde la carpeta Sela-backend):
    pip install pymupdf wordfreq
    python scripts/extraer_egw.py            # procesa todos los libros de LIBROS
    python scripts/extraer_egw.py CC DTG     # solo esos

Pon los PDFs en rag/pdfs/ con el nombre que dice LIBROS (ej. rag/pdfs/CC.pdf).
Salida: rag/data/egw/<SIGLA>.jsonl  (una línea por fragmento)

Qué limpia:
  - Ligaduras rotas ("conado" -> "confiado"): se adivina por libro si el
    carácter raro es "fi" o "fl" comparando contra las palabras del mismo libro.
  - Encabezados de página, números de página, índice, notas al pie.
  - Guiones de fin de línea ("co-\nrazón" -> "corazón").
  - Llamadas a notas ("amor.”16" -> "amor.”).
Qué conserva:
  - Las marcas de página original [123], que se convierten en la referencia
    para citar: "DTG 123" o "DTG 123-124".
"""

import json
import re
import sys
import unicodedata
from collections import Counter
from functools import lru_cache
from pathlib import Path

import pymupdf

RAIZ = Path(__file__).resolve().parent.parent
PDFS = RAIZ / "rag" / "pdfs"
SALIDA = RAIZ / "rag" / "data" / "egw"

# sigla -> título. La sigla es la abreviatura oficial en español.
LIBROS = {
    "CC": "El camino a Cristo",
    "DTG": "El Deseado de todas las gentes",
    "CS": "El conflicto de los siglos",
    "PP": "Patriarcas y profetas",
    "MC": "El ministerio de curación",
    "Ed": "La educación",
    "HC": "El hogar cristiano",
}

PALABRAS_POR_FRAGMENTO = 220   # objetivo; se corta en fin de párrafo
MAX_PALABRAS = 380

MARCA = re.compile(r"\[(\d{1,4})\]")
CAPITULO = re.compile(r"^\s*Cap[íi]tulo\s+(\d+)\s*[—–-]\s*(.+)$", re.S)
PUA = re.compile(r"[-]")


# ---------------------------------------------------------------------------
# Ligaduras
# ---------------------------------------------------------------------------
LIGADURAS = ("fi", "fl", "ff", "ffi", "ffl")
PALABRA_PUA = re.compile(r"[a-záéíóúüñ]*[-][a-záéíóúüñ-]*", re.I)


@lru_cache(maxsize=None)
def arreglar_palabra(rota: str) -> str:
    """Una palabra con carácter raro -> la versión con fi/fl/ff... más común en español.

    Así "con\ue04bicto" -> "conflicto" aunque el mismo libro use otro carácter
    para "fi". Usa las frecuencias de wordfreq.
    """
    from wordfreq import zipf_frequency

    candidatas = [rota]
    for ch in sorted(set(PUA.findall(rota))):
        candidatas = [c.replace(ch, lig) for c in candidatas for lig in LIGADURAS]
    return max(candidatas, key=lambda c: zipf_frequency(c.lower(), "es"))


# ---------------------------------------------------------------------------
# Lectura de bloques
# ---------------------------------------------------------------------------
def bloques_del_pdf(doc):
    """Devuelve [(texto_bloque, tamaño_letra)] en orden de lectura, sin encabezados."""
    # Tamaño de letra del cuerpo = el más común.
    tamanos = Counter()
    for pag in doc:
        for b in pag.get_text("dict")["blocks"]:
            for l in b.get("lines", []):
                for s in l["spans"]:
                    tamanos[round(s["size"])] += len(s["text"])
    cuerpo = tamanos.most_common(1)[0][0]

    salida = []
    for pag in doc:
        alto = pag.rect.height
        for b in pag.get_text("dict")["blocks"]:
            if "lines" not in b:
                continue
            spans = [s for l in b["lines"] for s in l["spans"] if s["text"].strip()]
            if not spans:
                continue
            texto = "\n".join(
                "".join(s["text"] for s in l["spans"]) for l in b["lines"]
            ).strip()
            tam = max(round(s["size"]) for s in spans)
            y0 = b["bbox"][1]

            if re.fullmatch(r"[\d\s]+", texto):            # número de página
                continue
            if MARCA.fullmatch(texto.strip()):              # marca sola en el margen
                salida.append((texto, cuerpo))
                continue
            if y0 < 0.08 * alto and len(texto) < 90:        # encabezado corrido
                continue
            if re.search(r"(\. ){4,}|\.{6,}", texto):       # índice
                continue
            if tam < cuerpo - 1 and not MARCA.search(texto):  # notas al pie
                continue
            salida.append((texto, tam))
    return salida


def limpiar(t: str) -> str:
    t = unicodedata.normalize("NFKC", t)                # "ﬁ" -> "fi", etc.
    t = re.sub(r"(\w)-\n(\w)", r"\1\2", t)             # guion de fin de línea
    t = PALABRA_PUA.sub(lambda m: arreglar_palabra(m.group(0)), t)  # ligaduras
    t = t.replace("\n", " ")
    t = re.sub(r"(?<=[”\"\.,;:!?])\d{1,3}(?=\s|$)", "", t)  # llamadas a notas
    t = re.sub(r"\s+", " ", t)
    return t.strip()


# ---------------------------------------------------------------------------
# Párrafos -> fragmentos
# ---------------------------------------------------------------------------
def extraer_libro(sigla: str, ruta: Path):
    doc = pymupdf.open(ruta)
    bloques = bloques_del_pdf(doc)

    # Página inicial: la anterior a la primera marca que aparezca.
    primera = next((int(m.group(1)) for b, _ in bloques for m in [MARCA.search(b)] if m), 1)
    pagina = max(primera - 1, 1)

    parrafos = []          # dicts: texto, pag_ini, pag_fin, capitulo
    capitulo = None
    empezo = False         # ignoramos todo antes del primer capítulo/intro

    for bruto, _ in bloques:
        txt = limpiar(bruto)
        m = CAPITULO.match(txt)
        if m and len(txt) < 140:
            capitulo = f"Capítulo {m.group(1)}—{m.group(2).strip()}"
            empezo = True
            continue
        if not empezo and re.match(r"^(Introducci[óo]n|Prefacio|Prólogo)", txt):
            capitulo = txt[:40]
            empezo = True
            continue
        if not empezo:
            continue

        # Separa el texto en trozos por las marcas [n] para saber en qué página empieza.
        pag_ini = pagina
        partes = MARCA.split(txt)
        limpio = partes[0]
        for i in range(1, len(partes), 2):
            pagina = int(partes[i])
            if not limpio.strip():
                pag_ini = pagina
            limpio += " " + partes[i + 1]
        limpio = re.sub(r"\s+", " ", limpio).strip()
        if len(limpio) < 3:
            continue

        # Continuación de un párrafo partido por cambio de página.
        if parrafos and (
            limpio[0].islower()
            or not re.search(r"[\.\?!”»\"\)…:]$", parrafos[-1]["texto"])
        ) and parrafos[-1]["capitulo"] == capitulo:
            parrafos[-1]["texto"] += " " + limpio
            parrafos[-1]["pag_fin"] = pagina
        else:
            parrafos.append(
                {"texto": limpio, "pag_ini": pag_ini, "pag_fin": pagina, "capitulo": capitulo}
            )

    # Agrupa párrafos en fragmentos de ~220 palabras sin cruzar capítulos.
    fragmentos, actual = [], []
    def cerrar():
        if not actual:
            return
        ini, fin = actual[0]["pag_ini"], actual[-1]["pag_fin"]
        ref = f"{sigla} {ini}" + (f"-{fin}" if fin != ini else "")
        texto = "\n\n".join(p["texto"] for p in actual)
        fragmentos.append({
            "fuente": "egw",
            "obra": LIBROS[sigla],
            "referencia": ref,
            "texto": texto,
            "metadata": {"sigla": sigla, "capitulo": actual[0]["capitulo"], "pag_ini": ini, "pag_fin": fin},
        })
        actual.clear()

    for p in parrafos:
        palabras = sum(len(x["texto"].split()) for x in actual)
        if actual and (
            p["capitulo"] != actual[-1]["capitulo"]
            or palabras >= PALABRAS_POR_FRAGMENTO
            or palabras + len(p["texto"].split()) > MAX_PALABRAS
        ):
            cerrar()
        actual.append(p)
    cerrar()

    # Referencias únicas (dos fragmentos en la misma página -> "DTG 23", "DTG 23b").
    vistos = Counter()
    for f in fragmentos:
        vistos[f["referencia"]] += 1
        if vistos[f["referencia"]] > 1:
            f["referencia"] += "abcdefghijklmnopqrstuvwxyz"[vistos[f["referencia"]] - 1]

    return fragmentos


def main():
    siglas = sys.argv[1:] or list(LIBROS)
    SALIDA.mkdir(parents=True, exist_ok=True)
    for sigla in siglas:
        ruta = PDFS / f"{sigla}.pdf"
        if not ruta.exists():
            print(f"[{sigla}] falta {ruta}, me lo salto")
            continue
        frags = extraer_libro(sigla, ruta)
        with open(SALIDA / f"{sigla}.jsonl", "w", encoding="utf-8") as f:
            for fr in frags:
                f.write(json.dumps(fr, ensure_ascii=False) + "\n")
        palabras = sum(len(x["texto"].split()) for x in frags)
        restos = sum(bool(PUA.search(x["texto"])) for x in frags)
        print(f"[{sigla}] {len(frags)} fragmentos, {palabras:,} palabras, "
              f"caracteres raros sin arreglar: {restos}")


if __name__ == "__main__":
    main()
