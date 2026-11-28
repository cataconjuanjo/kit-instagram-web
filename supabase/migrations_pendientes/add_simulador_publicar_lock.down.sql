-- Rollback de add_simulador_publicar_lock.up.sql.
--
-- Drop las funciones y la tabla. El código de /api/simulador/publicar
-- degrada automáticamente al Set en memoria si las funciones no existen
-- (error PGRST202 / 42883), así que el rollback no deja la API en estado
-- inconsistente.
--
-- Datos: si hay filas en public.simulador_publicar_locks son locks
-- activos; perderlos equivale a liberar todas las publicaciones en
-- curso, lo cual es seguro porque /api/simulador/publicar las re-intenta.

DROP FUNCTION IF EXISTS public.release_publicar_lock(uuid);
DROP FUNCTION IF EXISTS public.claim_publicar_lock(uuid, int, text);
DROP TABLE    IF EXISTS public.simulador_publicar_locks;
