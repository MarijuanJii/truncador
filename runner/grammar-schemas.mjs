/**
 * Truncador — v0.6.2 grammar-constrained JSON schemas (runner/grammar-schemas.mjs)
 *
 * llama-server can be forced to emit schema-valid JSON via `response_format:
 * {type:"json_schema", json_schema:{...}}` + a GBNF grammar compiled from the
 * same schema. The internal Distiller/Scribe calls are the only consumers, so
 * we keep exactly two schemas (summary, structured verdict) plus a tiny
 * compiler that renders a schema into an equivalent GBNF fragment for local
 * builds without server-side schema support. Zero npm deps.
 */

export const SCHEMA_VERSION = "1";

/** Distiller: compress a transcript chunk into a bounded summary + tags. */
export const DISTILLER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "tags"],
  properties: {
    summary: { type: "string", maxLength: 600, description: "Redacted, ≤600-char summary of the chunk." },
    tags: { type: "array", items: { type: "string", maxLength: 40 }, maxItems: 8, description: "Short topic tags." },
  },
};

/** Scribe: structured verdict for one step (Sentinel-facing receipt). */
export const SCRIBE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["verdict", "confidence", "evidence"],
  properties: {
    verdict: { type: "string", enum: ["pass", "fail", "retry"] },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    evidence: { type: "string", maxLength: 300 },
  },
};

export const INTERNAL_SCHEMAS = { distiller: DISTILLER_SCHEMA, scribe: SCRIBE_SCHEMA };

/** llama-server response_format payload for a named internal schema. */
export function responseFormat(name) {
  const schema = INTERNAL_SCHEMAS[name];
  if (!schema) throw new Error(`unknown internal schema: ${name}`);
  return { type: "json_schema", json_schema: { name, strict: true, schema } };
}

const GBNF_TYPES = { string: "gstring", number: "gnumber", boolean: "\"true\" | \"false\"", integer: "-?[0-9]+" };

/** Render one JSON-schema property into a GBNF rule (flat objects only). */
function propToGbnf(key, prop) {
  const name = key.replace(/[^A-Za-z0-9]/g, "_");
  if (prop.type === "array") return `item_${name} := "\\"" [^\\"]* "\\""\n${name} := "[" ws (item_${name} (ws "," ws item_${name})*)? ws "]"`;
  return `${name} := ${GBNF_TYPES[prop.type] || GBNF_TYPES.string}`;
}

/**
 * Compile a flat object schema to a GBNF fragment suitable for llama-server's
 * --grammar flag. Nested objects are intentionally unsupported (strict mode
 * forbids additionalProperties, so two flat schemas cover all internal use).
 */
export function compileGrammar(schema) {
  if (!schema || schema.type !== "object" || !schema.properties) throw new Error("compileGrammar: expected a flat object schema");
  const keys = Object.keys(schema.properties);
  const rules = keys.map((k) => propToGbnf(k, schema.properties[k])).join("\n");
  const fields = keys.map((k) => `"\\\"${k}\\\"" ws ":" ws ${k.replace(/[^A-Za-z0-9]/g, "_")}`).join(' ws "," ws ');
  return `root := ws "{" ws ${fields} ws "}"\nws := [ \\t\\n]*\ngstring := "\\"" [^\\"]* "\\""\ngnumber := -?([0-9]+|[0-9]*\\.[0-9]+)\n${rules}\n`;
}

/** Validate a candidate object against an internal schema (subset of JSON Schema). */
export function validateAgainstSchema(name, obj) {
  const schema = INTERNAL_SCHEMAS[name];
  if (!schema) return { ok: false, errors: [`unknown schema: ${name}`] };
  const errors = [];
  for (const req of schema.required || []) if (!(req in (obj || {}))) errors.push(`missing required field: ${req}`);
  for (const [k, v] of Object.entries(obj || {})) {
    const prop = schema.properties[k];
    if (!prop) { errors.push(`unexpected field: ${k}`); continue; }
    if (prop.type === "string" && typeof v !== "string") errors.push(`${k}: expected string`);
    if (prop.type === "number" && typeof v !== "number") errors.push(`${k}: expected number`);
    if (prop.enum && !prop.enum.includes(v)) errors.push(`${k}: not in enum`);
    if (prop.type === "array" && !Array.isArray(v)) errors.push(`${k}: expected array`);
  }
  return { ok: errors.length === 0, errors };
}
