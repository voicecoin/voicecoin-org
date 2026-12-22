/** Script building and Namecoin name-script parsing. */
import { Reader, Writer, bytesToHex, concatBytes, utf8ToBytes } from './bytes';

export const OP = {
  OP_0: 0x00,
  OP_PUSHDATA1: 0x4c,
  OP_PUSHDATA2: 0x4d,
  OP_PUSHDATA4: 0x4e,
  OP_1: 0x51,
  OP_2: 0x52,
  OP_3: 0x53,
  OP_RETURN: 0x6a,
  OP_2DROP: 0x6d,
  OP_DROP: 0x75,
  OP_DUP: 0x76,
  OP_EQUAL: 0x87,
  OP_EQUALVERIFY: 0x88,
  OP_HASH160: 0xa9,
  OP_CHECKSIG: 0xac,
  OP_NOP: 0x61,
} as const;

/** Namecoin name opcodes reuse OP_1..OP_3 (script.h). */
export const OP_NAME_NEW = OP.OP_1;
export const OP_NAME_FIRSTUPDATE = OP.OP_2;
export const OP_NAME_UPDATE = OP.OP_3;

/** Minimal push, as CScript << std::vector<unsigned char> does (empty -> OP_0). */
export function pushData(data: Uint8Array): Uint8Array {
  const n = data.length;
  if (n === 0) return Uint8Array.of(OP.OP_0);
  const w = new Writer();
  if (n < OP.OP_PUSHDATA1) w.u8(n);
  else if (n <= 0xff) w.u8(OP.OP_PUSHDATA1).u8(n);
  else if (n <= 0xffff) w.u8(OP.OP_PUSHDATA2).bytes(Uint8Array.of(n & 0xff, n >> 8));
  else w.u8(OP.OP_PUSHDATA4).u32(n);
  return w.bytes(data).done();
}

export const p2wpkhScript = (pkh: Uint8Array): Uint8Array => concatBytes(Uint8Array.of(OP.OP_0, 20), pkh);
export const p2pkhScript = (pkh: Uint8Array): Uint8Array =>
  concatBytes(Uint8Array.of(OP.OP_DUP, OP.OP_HASH160, 20), pkh, Uint8Array.of(OP.OP_EQUALVERIFY, OP.OP_CHECKSIG));

export type ScriptKind = 'p2wpkh' | 'p2pkh' | 'other';

export function classify(script: Uint8Array): { kind: ScriptKind; hash?: Uint8Array } {
  if (script.length === 22 && script[0] === OP.OP_0 && script[1] === 20) return { kind: 'p2wpkh', hash: script.slice(2) };
  if (
    script.length === 25 &&
    script[0] === OP.OP_DUP &&
    script[1] === OP.OP_HASH160 &&
    script[2] === 20 &&
    script[23] === OP.OP_EQUALVERIFY &&
    script[24] === OP.OP_CHECKSIG
  )
    return { kind: 'p2pkh', hash: script.slice(3, 23) };
  return { kind: 'other' };
}

export type NameOp =
  | { op: 'name_new'; hash: Uint8Array }
  | { op: 'name_firstupdate'; name: Uint8Array; rand: Uint8Array; value: Uint8Array }
  | { op: 'name_update'; name: Uint8Array; value: Uint8Array };

/** Name prefix (CNameScript::GetPrefix). */
export function namePrefix(op: NameOp): Uint8Array {
  switch (op.op) {
    case 'name_new':
      return concatBytes(Uint8Array.of(OP_NAME_NEW), pushData(op.hash), Uint8Array.of(OP.OP_2DROP));
    case 'name_firstupdate':
      return concatBytes(
        Uint8Array.of(OP_NAME_FIRSTUPDATE),
        pushData(op.name),
        pushData(op.rand),
        pushData(op.value),
        Uint8Array.of(OP.OP_2DROP, OP.OP_2DROP),
      );
    case 'name_update':
      return concatBytes(
        Uint8Array.of(OP_NAME_UPDATE),
        pushData(op.name),
        pushData(op.value),
        Uint8Array.of(OP.OP_2DROP, OP.OP_DROP),
      );
  }
}

export const nameScript = (op: NameOp, address: Uint8Array): Uint8Array => concatBytes(namePrefix(op), address);

interface ParsedOp {
  opcode: number;
  data?: Uint8Array;
}

function readOp(r: Reader): ParsedOp {
  const opcode = r.u8();
  if (opcode > 0 && opcode < OP.OP_PUSHDATA1) return { opcode, data: r.bytes(opcode) };
  if (opcode === OP.OP_PUSHDATA1) return { opcode, data: r.bytes(r.u8()) };
  if (opcode === OP.OP_PUSHDATA2) {
    const b = r.bytes(2);
    return { opcode, data: r.bytes(b[0] | (b[1] << 8)) };
  }
  if (opcode === OP.OP_PUSHDATA4) return { opcode, data: r.bytes(r.u32()) };
  if (opcode === OP.OP_0) return { opcode, data: new Uint8Array() };
  return { opcode };
}

/** Mirrors CNameScript's constructor: name op + args, then DROPs, then the address script. */
export function parseNameScript(script: Uint8Array): { op: NameOp; address: Uint8Array } | null {
  if (script.length === 0) return null;
  const first = script[0];
  if (first !== OP_NAME_NEW && first !== OP_NAME_FIRSTUPDATE && first !== OP_NAME_UPDATE) return null;
  try {
    const r = new Reader(script);
    r.u8();
    const args: Uint8Array[] = [];
    let op: ParsedOp;
    for (;;) {
      op = readOp(r);
      if (op.opcode === OP.OP_DROP || op.opcode === OP.OP_2DROP || op.opcode === OP.OP_NOP) break;
      if (op.data === undefined) return null;
      args.push(op.data);
    }
    let start = r.pos;
    while (r.remaining > 0) {
      const save = r.pos;
      const o = readOp(r);
      if (o.opcode !== OP.OP_DROP && o.opcode !== OP.OP_2DROP && o.opcode !== OP.OP_NOP) {
        start = save;
        break;
      }
      start = r.pos;
    }
    const address = script.slice(start);
    if (first === OP_NAME_NEW && args.length === 1) return { op: { op: 'name_new', hash: args[0] }, address };
    if (first === OP_NAME_FIRSTUPDATE && args.length === 3)
      return { op: { op: 'name_firstupdate', name: args[0], rand: args[1], value: args[2] }, address };
    if (first === OP_NAME_UPDATE && args.length === 2)
      return { op: { op: 'name_update', name: args[0], value: args[1] }, address };
    return null;
  } catch {
    return null;
  }
}

/** The address part of a script (strips a name prefix if there is one). */
export function addressScript(script: Uint8Array): Uint8Array {
  return parseNameScript(script)?.address ?? script;
}

/**
 * Script that Namecoin ElectrumX indexes a name under:
 * OP_NAME_UPDATE <name> <empty> OP_2DROP OP_DROP OP_RETURN. Its scripthash
 * (reversed SHA-256, hex) is what blockchain.scripthash.* takes for a name.
 * [unverified against a live server; see docs/BACKEND.md]
 */
export function nameIndexScript(name: string): Uint8Array {
  return concatBytes(
    Uint8Array.of(OP_NAME_UPDATE),
    pushData(utf8ToBytes(name)),
    pushData(new Uint8Array()),
    Uint8Array.of(OP.OP_2DROP, OP.OP_DROP, OP.OP_RETURN),
  );
}

export const scriptHex = (s: Uint8Array): string => bytesToHex(s);
