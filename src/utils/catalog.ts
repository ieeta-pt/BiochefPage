// Catalogue read from the public BioChef Registry at build time, so the site
// never drifts from what the app actually offers. The registry serves the
// signed catalogue the app loads (biochef-plugins-index:latest), and this file
// checks its ES256 signature with the same public key the app pins, so the
// site only prints a catalogue the app would accept.
//
// If the catalogue cannot be read or does not check out, a local build falls
// back to the last known numbers below, and a CI build fails instead: the
// daily deploy then leaves the last good site online rather than replacing it
// with a page that claims numbers it did not read.

const REGISTRY = 'https://registry.biochef.app/v2';
const INDEX = 'biochef-plugins-index';
const CATALOG_MEDIA_TYPE = 'application/vnd.biochef.verified-catalog+json';
const SIGNATURE_MEDIA_TYPE = 'application/vnd.biochef.catalog-signature+json';
const SIGNATURE_SCHEMA = 'biochef.catalog-signature.v1';
const CATALOG_SCHEMA = 'biochef.verified-catalog.v1';

// The key the web app pins (ieeta-pt/biochef-app, src/utils/catalogTrust.js).
const CATALOG_PUBLIC_JWK = {
  kty: 'EC',
  crv: 'P-256',
  kid: 'biochef-catalog-key',
  x: '96FNjTbbBMsn0LpaFDTJFToaxfBsCZcCTKkEjNJi_js',
  y: 'mwG_hO5F6omiyrCD73nj4A4JCnaGheVHj9PuxpGHdf4'
};

export interface CatalogStats {
  /** Recipes (tools), e.g. samtools, minimap2. */
  recipes: number;
  /** Operations across all recipes; one recipe can expose several. */
  operations: number;
  /** Recipes with a native build the agent can run. */
  native: number;
  /** Operations per recipe id. */
  operationsByRecipe: Record<string, number>;
  /** Every recipe with its operations, sorted by id; empty on fallback. */
  tools: CatalogTool[];
  /** Every data type an operation reads or writes. */
  types: string[];
  /** Operations whose signature, SBOM and provenance the Hub checked and passed. */
  verified: number;
  /** When the Hub generated the catalogue (ISO date), if known. */
  generatedAt?: string;
  /** Catalogue version, e.g. catalog-46458992310-1-b8a8006f96d4. */
  version?: string;
  /** Commit of biochef-recipes the catalogue was built from. */
  recipesCommit?: string;
  /** Where the numbers came from. */
  source: 'registry' | 'fallback';
}

export interface CatalogOperation {
  id: string;
  name: string;
  category?: string;
  description?: string;
  inputTypes: string[];
  outputTypes: string[];
  /** Immutable reference, registry.biochef.app/biochef-plugins-<id>@sha256:... */
  digestReference?: string;
}

export interface CatalogTool {
  /** Recipe id, e.g. samtools. */
  id: string;
  version: string;
  native: boolean;
  operations: CatalogOperation[];
}

const FALLBACK: CatalogStats = {
  recipes: 37,
  operations: 222,
  native: 34,
  operationsByRecipe: { gto: 57 },
  tools: [],
  types: [],
  verified: 0,
  source: 'fallback'
};

interface CatalogEntry {
  package?: string;
  id?: string;
  name?: string;
  category?: string | null;
  description?: string;
  version?: string;
  inputTypes?: string[];
  outputTypes?: string[];
  runtime?: { modes?: string[] };
  verification?: { status?: string };
  digest_reference?: string;
}

async function fetchBytes(url: string, accept: string): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { Accept: accept }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function fetchJson(url: string, accept: string): Promise<unknown> {
  return JSON.parse(new TextDecoder().decode(await fetchBytes(url, accept)));
}

function base64UrlToBytes(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return 'sha256:' + [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// The same checks the app makes before it trusts the catalogue.
async function verifyCatalog(bytes: Uint8Array, layerDigest: string, signature: Record<string, unknown>): Promise<void> {
  const digest = await sha256(bytes);
  if (digest !== layerDigest) throw new Error('catalogue bytes do not match the layer digest');
  if (signature.schema !== SIGNATURE_SCHEMA) throw new Error('catalogue signature schema is not supported');
  if (signature.alg !== 'ES256') throw new Error('catalogue signature algorithm is not ES256');
  if (signature.signed_media_type !== CATALOG_MEDIA_TYPE) throw new Error('catalogue signature covers another media type');
  if (signature.keyid !== CATALOG_PUBLIC_JWK.kid) throw new Error('catalogue signed with another key');
  if (String(signature.signed_digest).toLowerCase() !== digest) throw new Error('catalogue signature covers other bytes');
  const key = await crypto.subtle.importKey('jwk', CATALOG_PUBLIC_JWK, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    base64UrlToBytes(String(signature.signature)),
    bytes
  );
  if (!ok) throw new Error('catalogue signature does not verify');
}

async function load(): Promise<CatalogStats> {
  try {
    const manifest = (await fetchJson(
      `${REGISTRY}/${INDEX}/manifests/latest`,
      'application/vnd.oci.image.manifest.v1+json'
    )) as { layers?: { mediaType: string; digest: string }[] };
    const layer = manifest.layers?.find((l) => l.mediaType === CATALOG_MEDIA_TYPE);
    if (!layer) throw new Error('catalogue layer missing from the index manifest');
    const sigLayer = manifest.layers?.find((l) => l.mediaType === SIGNATURE_MEDIA_TYPE);
    if (!sigLayer) throw new Error('catalogue signature missing from the index manifest');

    const bytes = await fetchBytes(`${REGISTRY}/${INDEX}/blobs/${layer.digest}`, CATALOG_MEDIA_TYPE);
    const signature = (await fetchJson(`${REGISTRY}/${INDEX}/blobs/${sigLayer.digest}`, SIGNATURE_MEDIA_TYPE)) as Record<string, unknown>;
    await verifyCatalog(bytes, layer.digest, signature);

    const catalog = JSON.parse(new TextDecoder().decode(bytes)) as {
      schema?: string;
      generated_at?: string;
      version?: string;
      source?: { recipes_sha?: string };
      package_prefix?: string;
      packages?: Record<string, CatalogEntry>;
    };
    if (catalog.schema !== CATALOG_SCHEMA) throw new Error(`catalogue schema ${catalog.schema} is not supported`);
    const prefix = catalog.package_prefix ?? 'biochef-plugins-';
    const entries = Object.entries(catalog.packages ?? {});
    if (entries.length === 0) throw new Error('catalogue has no packages');

    const operationsByRecipe: Record<string, number> = {};
    const native = new Set<string>();
    const byRecipe = new Map<string, CatalogTool>();
    const types = new Set<string>();
    let verified = 0;
    for (const [key, entry] of entries) {
      // The app refuses the whole catalogue if one entry did not pass; so do we.
      if (entry.verification?.status !== 'passed') throw new Error(`${key} did not pass the publication checks`);
      const opId = (entry.package ?? key).replace(prefix, '');
      const recipe = opId.split('.')[0];
      operationsByRecipe[recipe] = (operationsByRecipe[recipe] ?? 0) + 1;
      const isNative = entry.runtime?.modes?.includes('native') ?? false;
      if (isNative) native.add(recipe);
      if (entry.verification?.status === 'passed') verified += 1;
      const tool = byRecipe.get(recipe) ?? { id: recipe, version: entry.version ?? '', native: false, operations: [] };
      tool.native ||= isNative;
      const inputTypes = entry.inputTypes ?? [];
      const outputTypes = entry.outputTypes ?? [];
      inputTypes.concat(outputTypes).forEach((x) => types.add(x));
      tool.operations.push({
        id: entry.id ?? opId,
        name: entry.name ?? opId,
        category: entry.category ?? undefined,
        description: entry.description,
        inputTypes,
        outputTypes,
        digestReference: entry.digest_reference
      });
      byRecipe.set(recipe, tool);
    }
    const tools = [...byRecipe.values()].sort((a, b) => a.id.localeCompare(b.id));
    tools.forEach((tool) => tool.operations.sort((a, b) => a.name.localeCompare(b.name)));

    return {
      recipes: Object.keys(operationsByRecipe).length,
      operations: entries.length,
      native: native.size,
      operationsByRecipe,
      tools,
      types: [...types].sort((a, b) => a.localeCompare(b)),
      verified,
      generatedAt: catalog.generated_at?.slice(0, 10),
      version: catalog.version,
      recipesCommit: catalog.source?.recipes_sha,
      source: 'registry'
    };
  } catch (error) {
    const message = `[catalog] could not read a valid signed catalogue: ${(error as Error).message}`;
    if (process.env.CI) throw new Error(message);
    console.warn(`${message}; using fallback numbers (local build only)`);
    return FALLBACK;
  }
}

let cached: Promise<CatalogStats> | undefined;

/** Fetched once per build and shared by every page that asks. */
export function getCatalogStats(): Promise<CatalogStats> {
  cached ??= load();
  return cached;
}
