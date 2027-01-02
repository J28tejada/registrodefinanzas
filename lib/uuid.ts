/**
 * ¿Es un id de la base? Aparte y sin importar nada, para que lo use cualquier
 * validación sin armar un círculo entre ellas.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const esUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
