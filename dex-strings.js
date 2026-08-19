// Minimal DEX string-pool reader. We only need every string in the dex file
// (which naturally includes every class/package name) so tracker signature
// regexes have something to match against -- no full class/method parsing needed.

function readUleb128(view, offset) {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (true) {
    const byte = view.getUint8(pos++);
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result >>> 0, next: pos };
}

// Simplified MUTF-8 decode: correct for the overwhelmingly common case of
// plain-ASCII Java identifiers (which is all we need for class/package name
// matching). Does not special-case embedded NUL or 4-byte CESU-8 surrogate
// pairs -- those never appear in class/package names by Java's own
// identifier rules, only potentially in arbitrary string constants we don't
// care about here.
function decodeMutf8(bytes) {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 === 0) break; // null terminator
    if ((b0 & 0x80) === 0) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      const b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else {
      i += 3; // skip unexpected 4-byte sequence rather than mis-decode
    }
  }
  return out;
}

export function extractDexStrings(dexBytes) {
  const view = new DataView(dexBytes.buffer, dexBytes.byteOffset, dexBytes.byteLength);
  const magic = new TextDecoder().decode(dexBytes.slice(0, 4));
  if (magic !== 'dex\n') {
    throw new Error(`Not a dex file (magic was "${magic}")`);
  }

  const stringIdsSize = view.getUint32(56, true);
  const stringIdsOff = view.getUint32(60, true);

  const strings = [];
  for (let i = 0; i < stringIdsSize; i++) {
    const stringDataOff = view.getUint32(stringIdsOff + i * 4, true);
    const { next } = readUleb128(view, stringDataOff); // utf16_size, we don't need the value
    let end = next;
    while (dexBytes[end] !== 0) end++; // MUTF-8 data is null-terminated
    strings.push(decodeMutf8(dexBytes.slice(next, end)));
  }
  return strings;
}
