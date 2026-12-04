# RAG de Selá

Base de conocimiento del Asistente Bíblico: Biblia RV1909 + libros de Elena G. de White,
guardados en Supabase (pgvector) para que el bot cite textos reales en vez de responder de memoria.

## Una sola vez: preparar Supabase

1. Crea un proyecto en https://supabase.com (plan gratis).
2. Ve a **SQL Editor**, pega todo `rag/schema.sql` y dale **Run**.
3. En **Project Settings > API** copia la *Project URL* y la *service_role key*.
4. Agrega al `.env` del backend (nunca lo subas a GitHub):

```
SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJ...
OPENAI_API_KEY=sk-...
```

## Cargar los textos (desde tu compu, no en Render)

```bash
npm install

# Biblia RV1909 (dominio público, se descarga sola)
npm run ingest:biblia

# Libros de Elena G. de White
# 1. Pon los PDFs de EGW Writings en rag/pdfs/ con su sigla: CC.pdf, DTG.pdf, CS.pdf,
#    PP.pdf, MC.pdf, Ed.pdf, HC.pdf   (la lista está en scripts/extraer_egw.py)
pip install -r scripts/requirements.txt
python scripts/extraer_egw.py      # PDFs -> rag/data/egw/*.jsonl (limpios, con referencia)
npm run ingest:egw                 # sube a Supabase
```

Ambos scripts aceptan `--dry-run` para ver cuántos fragmentos hay y cuánto cuesta sin
necesitar llaves. Si un script se corta, vuelve a correrlo: continúa donde se quedó.

Costo aproximado de los embeddings: Biblia ~US$0.02, los 7 libros ~US$0.04.

## Agregar otro libro

1. Agrega su sigla y título a `LIBROS` en `scripts/extraer_egw.py`.
2. Pon el PDF como `rag/pdfs/<SIGLA>.pdf`.
3. `python scripts/extraer_egw.py <SIGLA>` y `node scripts/ingest-egw.js <SIGLA>`.

## Derechos

- La RV1909 es de dominio público.
- Los escritos de Elena G. de White tienen copyright del White Estate. Los PDFs y los
  `.jsonl` NO se suben al repo (están en `.gitignore`). Antes de abrir Selá al público
  con estos libros, la Asociación debe confirmar el permiso de uso.
