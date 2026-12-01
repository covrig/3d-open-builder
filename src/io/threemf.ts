import { strToU8, zipSync } from 'fflate';
import { bakeMesh, type PlacedMesh } from '../geometry/meshData';

export interface ColoredPlacedMesh extends PlacedMesh {
  name: string;
  /** #rrggbb */
  color: string;
}

export const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;

export const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

/** Characters XML 1.0 does not allow at all: control codes, U+FFFE, U+FFFF and unpaired surrogates. */
const XML_FORBIDDEN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function escapeXml(s: string): string {
  return s.replace(XML_FORBIDDEN, '').replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Trim float noise: 6 decimals is 1 nm at mm scale. */
function num(v: number): string {
  return String(Math.round(v * 1e6) / 1e6);
}

/**
 * The 3D/3dmodel.model XML as UTF-8 byte chunks (one object per item, colour via basematerials).
 * One JS string cannot hold a model of millions of triangles, so the lines are encoded
 * `chunkLines` at a time; the chunks joined are the whole file.
 */
export function build3mfModelBytes(items: ColoredPlacedMesh[], chunkLines = 100_000): Uint8Array[] {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let lines: string[] = [];
  const flush = () => {
    if (lines.length === 0) return;
    // Lines are separated by a newline, also from the end of the chunk before.
    chunks.push(encoder.encode((chunks.length > 0 ? '\n' : '') + lines.join('\n')));
    lines = [];
  };
  const out = { push: (line: string) => { lines.push(line); if (lines.length >= chunkLines) flush(); } };
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push(
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
  );
  out.push('<metadata name="Application">3D Open Builder</metadata>');
  out.push('<resources>');
  out.push('<basematerials id="1">');
  for (const item of items) {
    out.push(`<base name="${escapeXml(item.name)}" displaycolor="${escapeXml(item.color.toUpperCase())}FF"/>`);
  }
  out.push('</basematerials>');
  items.forEach((item, index) => {
    const { positions: p, indices } = bakeMesh(item);
    out.push(
      `<object id="${index + 2}" type="model" name="${escapeXml(item.name)}" pid="1" pindex="${index}"><mesh><vertices>`,
    );
    for (let i = 0; i < p.length; i += 3) {
      out.push(`<vertex x="${num(p[i])}" y="${num(p[i + 1])}" z="${num(p[i + 2])}"/>`);
    }
    out.push('</vertices><triangles>');
    for (let i = 0; i < indices.length; i += 3) {
      out.push(`<triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"/>`);
    }
    out.push('</triangles></mesh></object>');
  });
  out.push('</resources>');
  out.push('<build>');
  items.forEach((_, index) => out.push(`<item objectid="${index + 2}"/>`));
  out.push('</build>');
  out.push('</model>');
  flush();
  return chunks;
}

/** The model XML as one string (for tests and small models; export3mf uses the byte chunks). */
export function build3mfModel(items: ColoredPlacedMesh[]): string {
  return build3mfModelBytes(items).map((c) => new TextDecoder().decode(c)).join('');
}

/** 3MF is a zip (OPC package) holding the model XML plus two small index files. */
export function export3mf(items: ColoredPlacedMesh[]): Uint8Array {
  const chunks = build3mfModelBytes(items);
  const model = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    model.set(c, at);
    at += c.length;
  }
  return zipSync({
    '[Content_Types].xml': strToU8(CONTENT_TYPES),
    '_rels/.rels': strToU8(RELS),
    '3D/3dmodel.model': model,
  });
}
