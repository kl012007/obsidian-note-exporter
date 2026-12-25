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
