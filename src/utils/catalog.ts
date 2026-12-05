// Catalogue numbers read from the public BioChef Registry at build time, so the
// site never drifts from what the app actually offers. The registry serves the
// verified catalogue the app loads (biochef-plugins-index:latest). If it cannot
// be reached, the build falls back to the last known numbers below instead of
// failing.

const REGISTRY = 'https://registry.biochef.app/v2';
const INDEX = 'biochef-plugins-index';
const CATALOG_MEDIA_TYPE = 'application/vnd.biochef.verified-catalog+json';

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
}

async function fetchJson(url: string, accept: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: accept }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

async function load(): Promise<CatalogStats> {
  try {
    const manifest = (await fetchJson(
      `${REGISTRY}/${INDEX}/manifests/latest`,
      'application/vnd.oci.image.manifest.v1+json'
    )) as { layers?: { mediaType: string; digest: string }[] };
    const layer = manifest.layers?.find((l) => l.mediaType === CATALOG_MEDIA_TYPE);
    if (!layer) throw new Error('catalogue layer missing from the index manifest');

    const catalog = (await fetchJson(`${REGISTRY}/${INDEX}/blobs/${layer.digest}`, CATALOG_MEDIA_TYPE)) as {
      generated_at?: string;
      package_prefix?: string;
      packages?: Record<string, CatalogEntry>;
    };
    const prefix = catalog.package_prefix ?? 'biochef-plugins-';
    const entries = Object.entries(catalog.packages ?? {});
    if (entries.length === 0) throw new Error('catalogue has no packages');

    const operationsByRecipe: Record<string, number> = {};
    const native = new Set<string>();
    const byRecipe = new Map<string, CatalogTool>();
    const types = new Set<string>();
    let verified = 0;
    for (const [key, entry] of entries) {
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
        outputTypes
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
      source: 'registry'
    };
  } catch (error) {
    console.warn(`[catalog] using fallback numbers: ${(error as Error).message}`);
    return FALLBACK;
  }
}

let cached: Promise<CatalogStats> | undefined;

/** Fetched once per build and shared by every page that asks. */
export function getCatalogStats(): Promise<CatalogStats> {
  cached ??= load();
  return cached;
}
