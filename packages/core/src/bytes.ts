/** True when the payload starts with the gzip magic bytes (1f 8b). */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * Decodes a downloaded playlist/guide to text, transparently gunzipping `.gz` payloads
 * (XMLTV guides are commonly served as `guide.xml.gz`). Uses the platform DecompressionStream.
 */
export async function decodePayload(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!isGzip(bytes)) return new TextDecoder().decode(bytes);
  if (typeof DecompressionStream === 'undefined') throw new Error('This platform cannot decompress gzip guides.');
  // Response.body is a ReadableStream on every platform (Blob.stream() is missing in some runtimes).
  const stream = new Response(bytes as BodyInit).body!.pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}
