export interface ZipEntry { name: string; data: Uint8Array | string }

const TABLE = (() => {
	const t = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[i] = c >>> 0;
	}
	return t;
})();
function crc32(b: Uint8Array): number {
	let c = 0xffffffff;
	for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/** Writes an uncompressed ZIP file, which is also the container for .docx. */
export function makeZip(entries: ZipEntry[], type = "application/zip"): Blob {
	const enc = new TextEncoder();
	const out: Uint8Array[] = [];
	const central: Uint8Array[] = [];
	let off = 0, cdSize = 0;
	const date = ((2024 - 1980) << 9) | (1 << 5) | 1;
	for (const e of entries) {
		const data = typeof e.data === "string" ? enc.encode(e.data) : e.data;
		const name = enc.encode(e.name);
		const crc = crc32(data);
		const h = new DataView(new ArrayBuffer(30));
		h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
		h.setUint16(12, date, true); h.setUint32(14, crc, true);
		h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
		out.push(new Uint8Array(h.buffer), name, data);
		const c = new DataView(new ArrayBuffer(46));
		c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
		c.setUint16(14, date, true); c.setUint32(16, crc, true);
		c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
		c.setUint32(42, off, true);
		central.push(new Uint8Array(c.buffer), name);
		off += 30 + name.length + data.length;
		cdSize += 46 + name.length;
	}
	const end = new DataView(new ArrayBuffer(22));
	end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
	end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
	return new Blob([...out, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type });
}

/** Reads a ZIP file. `wanted` decides by name which files to unpack. */
export async function readZip(b: Uint8Array, wanted: (name: string) => boolean): Promise<{ name: string; data: Uint8Array }[]> {
	const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
	let end = b.length - 22;
	while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
	if (end < 0) throw new Error("This is not a ZIP file, or it is damaged.");
	const out: { name: string; data: Uint8Array }[] = [];
	let at = v.getUint32(end + 16, true), total = 0;
	for (let n = v.getUint16(end + 10, true); n > 0; n--) {
		if (v.getUint32(at, true) !== 0x02014b50) throw new Error("The ZIP file is damaged.");
		const flags = v.getUint16(at + 8, true), method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), full = v.getUint32(at + 24, true);
		const len = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true);
		const name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + len)).replace(/\\/g, "/");
		at += 46 + len + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
		if (name.endsWith("/") || !wanted(name)) continue;
		if (flags & 1) throw new Error("The ZIP file has a password.");
		if ((total += full) > 100e6) throw new Error("The ZIP file is too large.");
		const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
		const raw = b.slice(from, from + size);
		if (method === 0) out.push({ name, data: raw });
		else if (method === 8) {
			if (typeof DecompressionStream === "undefined") throw new Error("This device can't open ZIP files here. Unzip it first and add the files.");
			out.push({ name, data: new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()) });
		} else throw new Error(`The ZIP file uses a compression that can't be read: ${name}`);
	}
	return out;
}
