-- ─────────────────────────────────────────────────────────────────────────
-- F4 — Versiones guardadas del PDF del servidor (carta_pdf_versiones)
-- ─────────────────────────────────────────────────────────────────────────
--
-- MOTIVO
--   La F4 añade un endpoint POST /api/carta-pdf/[slug]/generar que renderiza
--   el PDF en servidor con Chromium headless y devuelve application/pdf.
--   Cada generación exitosa queda archivada como "versión" (metadatos +
--   objeto en el bucket privado `cartas-pdf`) para que el restaurante pueda
--   descargar o reimprimir cartas pasadas sin regenerarlas. Se usa también
--   como fuente del rate limit (10/h, 40/día por restaurante).
--
-- CARACTERÍSTICAS
--   - Aditiva. No toca `restaurantes` ni `carta_pdf_opciones`.
--   - RLS activada. Lecturas: dueño del restaurante (resuelto por
--     `restaurantes.email = auth.jwt() ->> 'email'`, mismo patrón que
--     las políticas existentes de `parametros_explotacion` y
--     `historico_mensual` — ver fix_rls_with_check_admin_email.sql) o
--     admin (email literal cataconjuanjo@gmail.com, mismo patrón que
--     add_dashboard_policies.sql). NO usamos role/app_metadata ni
--     auth.uid() porque este proyecto identifica al dueño por email.
--   - Escrituras y borrados: SOLO service_role (el endpoint usa
--     supabaseAdmin con la service key). No hay policies de
--     INSERT/UPDATE/DELETE para authenticated/anon — Supabase bloquea
--     por defecto.
--   - Bucket privado `cartas-pdf`: insertado aquí con `file_size_limit`
--     de 5 MiB (el PDF típico pesa 200–800 KB; 5 MiB es colchón amplio).
--     NO lleva policies de storage.objects: todo acceso pasa por
--     service_role. Los clientes descargan por URL firmada de 60 s.
--   - IDEMPOTENTE: `CREATE TABLE IF NOT EXISTS`, `DROP POLICY IF EXISTS`
--     antes de `CREATE POLICY`, `INSERT ... ON CONFLICT DO NOTHING` en
--     el bucket. Re-ejecutar no cambia nada tras el primer paso.
--   - Si la migración NO está aplicada, el endpoint de generación sigue
--     devolviendo el PDF y añade la cabecera `X-Pdf-Version-Saved: 0`
--     (degradación con elegancia, patrón F2 del lock de publicar).
--
-- BACKUP PREVIO (obligatorio, se guarda en `backup_privado`):
--
--     CREATE SCHEMA IF NOT EXISTS backup_privado;
--     -- No hay nada que copiar: la tabla es nueva. Se deja el schema
--     -- creado por consistencia con migraciones previas.
--
-- COMPROBACIÓN PREVIA (debe devolver cero filas / no existir):
--     SELECT to_regclass('public.carta_pdf_versiones'); -- esperado: NULL
--     SELECT id FROM storage.buckets WHERE id = 'cartas-pdf'; -- 0 filas
--
-- COMPROBACIÓN POSTERIOR:
--     SELECT to_regclass('public.carta_pdf_versiones');
--     -- esperado: carta_pdf_versiones
--     SELECT id, public, file_size_limit
--       FROM storage.buckets
--      WHERE id = 'cartas-pdf';
--     -- esperado: (cartas-pdf, false, 5242880)
--     -- RLS activa:
--     SELECT relrowsecurity FROM pg_class
--      WHERE relname = 'carta_pdf_versiones';  -- esperado: t
--     -- Política presente (con el patrón email del proyecto):
--     SELECT policyname, cmd
--       FROM pg_policies
--      WHERE tablename = 'carta_pdf_versiones';
--     -- esperado: (carta_pdf_versiones_select, SELECT)
-- ─────────────────────────────────────────────────────────────────────────

CREATE SCHEMA IF NOT EXISTS backup_privado;

-- 1) Tabla de versiones --------------------------------------------------
CREATE TABLE IF NOT EXISTS public.carta_pdf_versiones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurante_id uuid NOT NULL
    REFERENCES public.restaurantes(id) ON DELETE CASCADE,
  idioma text NOT NULL CHECK (idioma IN ('es', 'en')),
  plantilla text NULL,
  opciones_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  storage_path text NOT NULL,
  bytes integer NOT NULL CHECK (bytes > 0),
  paginas integer NULL CHECK (paginas IS NULL OR paginas > 0),
  nota text NULL,
  created_by text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Índice para listado por restaurante ordenado por fecha (lista en el
-- editor) y para la poda a 20 por restaurante.
CREATE INDEX IF NOT EXISTS carta_pdf_versiones_rest_fecha_idx
  ON public.carta_pdf_versiones (restaurante_id, created_at DESC);

-- Índice para el rate limit: cuentas por restaurante en ventanas de
-- hora/día. Filtra por created_at reciente.
CREATE INDEX IF NOT EXISTS carta_pdf_versiones_rest_ratelimit_idx
  ON public.carta_pdf_versiones (restaurante_id, created_at);

-- 2) RLS -----------------------------------------------------------------
ALTER TABLE public.carta_pdf_versiones ENABLE ROW LEVEL SECURITY;

-- Policy SELECT: dueño del restaurante (restaurantes.email = email del
-- JWT) o admin (email literal). Mismo patrón exacto que las políticas
-- vigentes del proyecto en parametros_explotacion / historico_mensual
-- (ver fix_rls_with_check_admin_email.sql) y add_dashboard_policies.sql.
-- El endpoint ya pasa por supabaseAdmin (service_role) y aplica su propio
-- check vía requireRestaurantAccess; esta política es la red de seguridad
-- para accesos directos desde el cliente autenticado.
DROP POLICY IF EXISTS carta_pdf_versiones_select ON public.carta_pdf_versiones;
CREATE POLICY carta_pdf_versiones_select
  ON public.carta_pdf_versiones
  FOR SELECT
  TO authenticated
  USING (
    ((auth.jwt() ->> 'email'::text) = 'cataconjuanjo@gmail.com'::text)
    OR EXISTS (
      SELECT 1
        FROM public.restaurantes r
       WHERE r.id = carta_pdf_versiones.restaurante_id
         AND r.email = (auth.jwt() ->> 'email'::text)
    )
  );

-- No se define policy de INSERT/UPDATE/DELETE para authenticated/anon:
-- esos permisos quedan bloqueados por RLS y solo service_role (que
-- bypasea RLS) puede escribir. Esto es intencional: los PDF los crea
-- el endpoint, nunca el cliente.

-- 3) Bucket privado 'cartas-pdf' ----------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('cartas-pdf', 'cartas-pdf', false, 5242880, ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;

-- Sin policies de storage.objects para 'cartas-pdf': todo acceso al
-- bucket pasa por service_role. El cliente recibe URLs firmadas de
-- 60 s desde el endpoint GET /versiones/[id].

-- 4) Comentarios de esquema (documentación en línea) --------------------
COMMENT ON TABLE public.carta_pdf_versiones IS
  'F4 — Versiones archivadas del PDF del servidor. Las lecturas pasan por RLS (dueño por email del JWT o admin); las escrituras solo por service_role desde el endpoint /api/carta-pdf/[slug]/generar.';
COMMENT ON COLUMN public.carta_pdf_versiones.opciones_snapshot IS
  'Copia inmutable de carta_pdf_opciones + color_fondo/acento efectivos en el momento de la generación. Permite "Cargar esta configuración" en el editor.';
COMMENT ON COLUMN public.carta_pdf_versiones.storage_path IS
  'Ruta relativa al bucket cartas-pdf (ej: "casa-marisma/2026-11-30/abc123.pdf").';
