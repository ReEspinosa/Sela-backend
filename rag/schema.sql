-- rag/schema.sql
-- Pega todo este archivo en Supabase > SQL Editor > Run. Solo se corre una vez.
--
-- Dos tablas:
--   versiculos  -> la Biblia versículo por versículo, SIN embeddings. Sirve para
--                  buscar una cita exacta ("Juan 3:16") y para que el bot cite
--                  el texto literal.
--   fragmentos  -> pedazos de texto (Biblia en grupos de versículos, libros de
--                  Elena G. de White por párrafo) CON embedding. Sirve para la
--                  búsqueda por significado ("¿qué pasa cuando morimos?").

create extension if not exists vector;

-- ---------------------------------------------------------------------------
-- Versículos (búsqueda exacta)
-- ---------------------------------------------------------------------------
create table if not exists versiculos (
  id          bigint generated always as identity primary key,
  version     text    not null default 'RV1909',
  libro_num   smallint not null,          -- 1 = Génesis ... 66 = Apocalipsis
  libro       text    not null,           -- 'Juan'
  capitulo    smallint not null,
  versiculo   smallint not null,
  texto       text    not null,
  unique (version, libro_num, capitulo, versiculo)
);

-- ---------------------------------------------------------------------------
-- Fragmentos (búsqueda semántica)
-- ---------------------------------------------------------------------------
create table if not exists fragmentos (
  id          bigint generated always as identity primary key,
  fuente      text not null,              -- 'biblia' | 'egw'
  obra        text not null,              -- 'RV1909' | 'El Deseado de todas las gentes'
  referencia  text not null,              -- 'Juan 3:14-18' | 'DTG 123.4'
  texto       text not null,
  metadata    jsonb not null default '{}',
  embedding   vector(1536),               -- text-embedding-3-small
  busqueda    tsvector generated always as (to_tsvector('spanish', texto)) stored,
  unique (fuente, obra, referencia)
);

-- Índice para búsqueda por vector (coseno)
create index if not exists fragmentos_embedding_idx
  on fragmentos using hnsw (embedding vector_cosine_ops);

-- Índice para búsqueda por palabras (complementa a la de vectores)
create index if not exists fragmentos_busqueda_idx
  on fragmentos using gin (busqueda);

-- ---------------------------------------------------------------------------
-- Función de búsqueda híbrida: mezcla similitud por significado + palabras.
-- El backend la llama con supabase.rpc('buscar_fragmentos', {...}).
-- ---------------------------------------------------------------------------
create or replace function buscar_fragmentos(
  query_embedding vector(1536),
  query_texto     text,
  cantidad        int  default 8,
  solo_fuente     text default null      -- null = todas, o 'biblia' / 'egw'
)
returns table (
  id bigint, fuente text, obra text, referencia text, texto text, similitud float
)
language sql stable
as $$
  with semantica as (
    select f.id, 1 - (f.embedding <=> query_embedding) as sim
    from fragmentos f
    where solo_fuente is null or f.fuente = solo_fuente
    order by f.embedding <=> query_embedding
    limit cantidad * 4
  ),
  palabras as (
    select f.id, ts_rank(f.busqueda, websearch_to_tsquery('spanish', query_texto)) as rank
    from fragmentos f
    where (solo_fuente is null or f.fuente = solo_fuente)
      and f.busqueda @@ websearch_to_tsquery('spanish', query_texto)
    order by rank desc
    limit cantidad * 4
  ),
  combinados as (
    select coalesce(s.id, p.id) as id,
           coalesce(s.sim, 0) * 0.8 + least(coalesce(p.rank, 0), 1) * 0.2 as puntaje
    from semantica s
    full outer join palabras p on p.id = s.id
  )
  select f.id, f.fuente, f.obra, f.referencia, f.texto, c.puntaje as similitud
  from combinados c
  join fragmentos f on f.id = c.id
  order by c.puntaje desc
  limit cantidad;
$$;

-- Solo el backend (con la service_role key) puede leer/escribir.
alter table versiculos enable row level security;
alter table fragmentos enable row level security;

-- Permisos explícitos para la API (por si el proyecto no expone tablas nuevas
-- automáticamente). anon/authenticated NO reciben acceso.
grant usage on schema public to service_role;
grant all on table versiculos, fragmentos to service_role;
grant execute on function buscar_fragmentos(vector, text, int, text) to service_role;
revoke all on table versiculos, fragmentos from anon, authenticated;
revoke execute on function buscar_fragmentos(vector, text, int, text) from anon, authenticated, public;
