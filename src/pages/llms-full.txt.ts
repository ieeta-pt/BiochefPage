// Served at /llms-full.txt. The text lives in src/templates/llms-full.txt; the
// catalogue numbers are filled in from the registry at build time.
import type { APIRoute } from 'astro';
import template from '../templates/llms-full.txt?raw';
import { getCatalogStats } from '../utils/catalog';

export const GET: APIRoute = async () => {
  const catalog = await getCatalogStats();
  const tools = catalog.tools.length
    ? catalog.tools
        .map((t) => `- **${t.id}** ${t.version}${t.native ? ' (WebAssembly, native)' : ' (WebAssembly)'}: ${t.operations.map((o) => o.name).join('; ')}`)
        .join('\n')
    : 'The catalogue could not be read when this file was built; see https://biochef.app/.';
  const body = template
    .replaceAll('{{RECIPES}}', String(catalog.recipes))
    .replaceAll('{{NATIVE}}', String(catalog.native))
    .replaceAll('{{GTO_OPS}}', String(catalog.operationsByRecipe.gto ?? 57))
    .replaceAll('{{OPERATIONS}}', String(catalog.operations))
    .replaceAll('{{VERIFIED}}', String(catalog.verified))
    .replaceAll('{{TYPES}}', catalog.types.length ? catalog.types.join(', ') : 'FASTA, FASTQ, BAM, SAM, CRAM, VCF, BCF, BED, GFF, JSON, LIST and more')
    .replaceAll('{{TOOLS}}', tools);
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
