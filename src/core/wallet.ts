/**
 * Wallet service: address discovery, balances, history, and the user-facing
 * operations. UI code calls this; it calls only the Backend interface.
 * Every operation returns a signed Draft for preview; nothing is broadcast
 * until the caller passes the Draft to broadcast().
 */
import type { Backend, NameRecord } from './backend';
import { Account, GAP_LIMIT, type DerivedKey } from './keys';
import { addressToScript, scriptToAddress } from './address';
import { addressScript, parseNameScript } from './script';
import { parseTx, type TxOut } from './tx';
import { bytesToHex, equalBytes, hexToBytes, utf8Decode, utf8ToBytes } from './bytes';
import {
  build,
  buildNameFirstUpdate,
  buildNameNew,
  buildNameUpdate,
  buildSubdomainFirstUpdate,
  SUBDOMAIN_PROOF_AMOUNT,
  isNameCoin,
  isImmature,
  BuildError,
  acceptHighFee,
  checkFeeRate,
  type Draft,
  type WalletCoin,
} from './builder';
import { NAME_LOCKED_AMOUNT, type Network } from './networks';
import { SALT_BYTES, expiry, isVoiceprintName, parseDomain, type Expiry } from './names';
import { attribute, buildInscription, parseVoiceID, serializeVoiceID, type Attribution, type Inscription, type Mark } from './voiceprint';
import { cachedLookup, checkSubdomain, parentOf, parseNameOutput, type ChainTx, type SubdomainCheck, type TxLookup } from './subdomains';
import { Kind, MAX_WALLET_PARTS, attribute3, build3, encodeSound, encodeText, isV3, joinSound, joinText, parse3, planParts, walk3, type Built3, type Codec, type Resolved3, type Sound } from './inscription3';

/** A name registration between commit and reveal. Stored inside the encrypted vault. */
export interface PendingName {
  name: string;
  /** hex, 20 bytes. Secret until the reveal; losing it means the commit is wasted. */
  salt: string;
  /** hex value to reveal. */
  value: string;
  newTxid: string;
  newVout: number;
  kind: 'domain' | 'subdomain' | 'voiceprint';
  createdAt: number;
  /** Set once name_firstupdate is broadcast. */
  revealTxid?: string;
  /** For a voiceprint: link it from this domain after the reveal. */
  linkDomain?: string;
  /** Shown in the pending list, e.g. "Text, part 2 of 3". */
  label?: string;
  /** For a subdomain: output of the commit tx that pays the parent's owner script (the reveal spends it as proof). */
  proofVout?: number;
}

export interface OwnedName {
  name: string;
  value: Uint8Array;
  coin: WalletCoin;
  confirmed: boolean;
  expiry: Expiry | null;
}

export interface HistoryItem {
  txid: string;
  height: number | null;
  /** Net effect on spendable balance (outputs to us minus inputs from us). */
  delta: bigint;
  fee: bigint | null;
  label: string;
}

export interface Balance {
  confirmed: bigint;
  unconfirmed: bigint;
  /** Coins locked in name outputs (NAME_LOCKED_AMOUNT each). */
  lockedInNames: bigint;
  /** Block rewards with fewer than COINBASE_MATURITY confirmations: shown, not spendable, not in `confirmed`. */
  immature: bigint;
}

/** A subdomain under a parent, with the D3-B resolver verdict (src/subdomains.ts). */
export interface SubdomainView {
  name: string;
  /** Held by this wallet. */
  ours: boolean;
  expired: boolean;
  check: SubdomainCheck | null;
  /** Set when the check could not run (history unavailable): treated as hidden. */
  error?: string;
}

export interface VoiceIDView {
  domain: string;
  record: NameRecord | null;
  vi?: string;
  addr: Record<string, string>;
  voiceprint?: { name: string; inscription: Inscription; attribution: Attribution; height: number; expired: boolean };
  /** When the VoiceID points at a v3 text or sound inscription. */
  inscription?: InscriptionView;
  error?: string;
  /** Set for a subdomain the resolver hides (D3-B): no records are resolved from it. */
  hidden?: SubdomainCheck;
}

/** A resolved v3 inscription (text or sound), all parts. */
export interface InscriptionView {
  name: string;
  resolved: Resolved3;
  text?: string;
  sound?: Sound;
  domain: string;
  /** Attribution of the head (its one signature covers the whole work); null when the work is incomplete. */
  attribution: Attribution | null;
  height: number;
  expired: boolean;
  problem?: string;
}

/** Content for a v3 inscription before it is split into parts. */
export type Content3 = { kind: Kind.TEXT; text: string } | { kind: Kind.SOUND; codec: Codec; frames: Uint8Array[] };

/** Bytes inscribed for `c`: NFC text with LF line ends, or a sound body (codec byte + data). */
export const content3Bytes = (c: Content3): Uint8Array => (c.kind === Kind.TEXT ? encodeText(c.text) : encodeSound({ codec: c.codec, frames: c.frames }));

export interface WalletEvents {
  /** Called when pending names change; the caller re-encrypts the vault. */
  savePending(p: PendingName[]): Promise<void>;
}

export class Wallet {
  readonly net: Network;
  tip = 0;
  coins: WalletCoin[] = [];
  history: HistoryItem[] = [];
  private used = new Set<string>(); // "chain/index"
  private scanned: Record<0 | 1, number> = { 0: 0, 1: 0 };

  constructor(
    readonly account: Account,
    readonly backend: Backend,
    public pending: PendingName[] = [],
    private readonly events: WalletEvents = { savePending: async () => {} },
  ) {
    this.net = account.net;
  }

  /* ---------------- discovery ---------------- */

  private async keyUsed(k: DerivedKey): Promise<boolean> {
    for (const s of [k.scripts.p2wpkh, k.scripts.p2pkh]) if ((await this.backend.getHistory(s)).length) return true;
    return false;
  }

  /** BIP44 gap-limit scan of both chains, then coins and history. */
  async sync(): Promise<void> {
    this.tip = (await this.backend.getTip()).height;
    const keys: DerivedKey[] = [];
    for (const chain of [0, 1] as const) {
      let gap = 0;
      for (let i = 0; gap < GAP_LIMIT; i++) {
        const k = this.account.key(chain, i);
        keys.push(k);
        if (this.used.has(`${chain}/${i}`) || (await this.keyUsed(k))) {
          this.used.add(`${chain}/${i}`);
          gap = 0;
        } else gap++;
        this.scanned[chain] = i + 1;
      }
    }
    const coins: WalletCoin[] = [];
    const txids = new Map<string, number | null>();
    for (const k of keys) {
      if (!this.used.has(`${k.chain}/${k.index}`)) continue;
      for (const s of [k.scripts.p2wpkh, k.scripts.p2pkh]) {
        for (const u of await this.backend.listUnspent(s)) coins.push({ ...u, keyRef: { chain: k.chain, index: k.index } });
        for (const h of await this.backend.getHistory(s)) txids.set(h.txid, h.height);
      }
    }
    this.coins = coins;
    this.history = await this.buildHistory(txids);
  }

  private ownKey(script: Uint8Array): DerivedKey | null {
    const a = addressScript(script);
    for (const chain of [0, 1] as const)
      for (let i = 0; i < this.scanned[chain]; i++) {
        const k = this.account.key(chain, i);
        if (equalBytes(a, k.scripts.p2wpkh) || equalBytes(a, k.scripts.p2pkh)) return k;
      }
    return null;
  }

  private async buildHistory(txids: Map<string, number | null>): Promise<HistoryItem[]> {
    const items: HistoryItem[] = [];
    for (const [txid, height] of txids) {
      let raw: Uint8Array;
      try {
        raw = await this.backend.getTransaction(txid);
      } catch {
        // Funding pseudo-transactions of the mock have no raw form.
        const value = this.coins.filter((c) => c.txid === txid).reduce((a, c) => a + c.value, 0n);
        items.push({ txid, height, delta: value, fee: null, label: 'Received' });
        continue;
      }
      const tx = parseTx(raw);
      let inMine = 0n;
      let inAll = 0n;
      let known = true;
      for (const inp of tx.inputs) {
        let prev: TxOut | undefined;
        try {
          prev = parseTx(await this.backend.getTransaction(inp.txid)).outputs[inp.vout];
        } catch {
          const c = this.coins.find((x) => x.txid === inp.txid && x.vout === inp.vout);
          prev = c ? { value: c.value, script: c.script } : undefined;
          if (!prev) {
            // mock funding outputs that we spent
            known = false;
            continue;
          }
        }
        inAll += prev.value;
        if (this.ownKey(prev.script)) inMine += prev.value;
      }
      let outMine = 0n;
      let outAll = 0n;
      let label = '';
      for (const o of tx.outputs) {
        outAll += o.value;
        if (this.ownKey(o.script)) outMine += o.value;
        const n = parseNameScript(o.script);
        if (n) {
          const nm = n.op.op === 'name_new' ? '' : utf8Decode(n.op.name);
          label =
            n.op.op === 'name_new'
              ? 'Name commit'
              : n.op.op === 'name_firstupdate'
                ? `Registered ${nm.replace(/^dns:/, '')}`
                : this.ownKey(o.script)
                  ? `Updated ${nm.replace(/^dns:/, '')}`
                  : `Transferred ${nm.replace(/^dns:/, '')}`;
        }
      }
      const delta = outMine - inMine;
      if (!label) label = delta >= 0n ? 'Received' : 'Sent';
      items.push({ txid, height, delta, fee: inMine > 0n && known ? inAll - outAll : null, label });
    }
    return items.sort((a, b) => (b.height ?? Infinity) - (a.height ?? Infinity));
  }

  /* ---------------- balances and addresses ---------------- */

  get balance(): Balance {
    const b: Balance = { confirmed: 0n, unconfirmed: 0n, lockedInNames: 0n, immature: 0n };
    for (const c of this.coins) {
      if (isNameCoin(c)) b.lockedInNames += c.value;
      else if (isImmature(c, this.tip)) b.immature += c.value;
      else if (c.height === null) b.unconfirmed += c.value;
      else b.confirmed += c.value;
    }
    return b;
  }

  /** Coins that may be spent as money: never name outputs, never immature block rewards. Own unconfirmed change is allowed. */
  get spendable(): WalletCoin[] {
    return this.coins.filter((c) => !isNameCoin(c) && !isImmature(c, this.tip));
  }

  private firstUnused(chain: 0 | 1, skip = 0): DerivedKey {
    for (let i = 0, s = 0; ; i++) {
      if (this.used.has(`${chain}/${i}`)) continue;
      if (s++ === skip) return this.account.key(chain, i);
    }
  }

  receiveKey(): DerivedKey {
    return this.firstUnused(0);
  }

  private changeScript(): Uint8Array {
    return this.firstUnused(1).scripts.p2wpkh;
  }

  /** Fresh receive script for a new name output (not reused for money). */
  private nameOwnerScript(skip = 0): Uint8Array {
    return this.firstUnused(0, skip).scripts.p2wpkh;
  }

  private signer = (ref: { chain: 0 | 1; index: number }) => this.account.privateKey(ref.chain, ref.index);

  async feeRates(): Promise<{ slow: bigint; normal: bigint; fast: bigint }> {
    const [slow, normal, fast] = (await Promise.all([12, 6, 2].map((t) => this.backend.estimateFeeRate(t)))).map(checkFeeRate);
    return { slow, normal, fast };
  }

  /* ---------------- send ---------------- */

  draftSend(address: string, amount: bigint | 'max', feeRate: bigint): Draft {
    const script = addressToScript(address, this.net);
    if (amount !== 'max' && amount <= 0n) throw new BuildError('Amount must be more than zero.');
    return build(
      {
        outputs: [{ value: amount === 'max' ? 0n : amount, script }],
        coins: this.spendable,
        feeRate,
        changeScript: this.changeScript(),
        sweep: amount === 'max',
      },
      this.signer,
    );
  }

  async broadcast(d: Draft): Promise<string> {
    if (d.highFee && !d.highFeeAccepted) throw new BuildError(`${d.highFee} Confirm the fee explicitly before sending.`);
    const id = await this.backend.broadcast(d.raw);
    for (const c of d.inputs) this.used.add(`${c.keyRef.chain}/${c.keyRef.index}`);
    await this.sync();
    return id;
  }

  /* ---------------- names ---------------- */

  get names(): OwnedName[] {
    const out: OwnedName[] = [];
    for (const c of this.coins) {
      const p = parseNameScript(c.script);
      if (!p || p.op.op === 'name_new') continue;
      const name = utf8Decode(p.op.name);
      out.push({
        name,
        value: p.op.value,
        coin: c,
        confirmed: c.height !== null,
        expiry: c.height === null ? null : expiry(c.height, this.tip, this.net),
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  ownedName(name: string): OwnedName | undefined {
    return this.names.find((n) => n.name === name);
  }

  async isAvailable(name: string): Promise<boolean> {
    const r = await this.backend.nameShow(name);
    if (r && !r.expired) return false;
    return !this.pending.some((p) => p.name === name && !p.revealTxid);
  }

  private nameNewCoin(p: PendingName): WalletCoin | undefined {
    return this.coins.find((c) => c.txid === p.newTxid && c.vout === p.newVout);
  }

  /** Confirmations still needed before the reveal, or 0 if it can go now. */
  revealWait(p: PendingName): number {
    const c = this.nameNewCoin(p);
    if (!c) return Infinity;
    if (c.height === null) return this.net.minFirstUpdateDepth;
    return Math.max(0, this.net.minFirstUpdateDepth - (this.tip + 1 - c.height));
  }

  /** Step 1. The salt is created here and saved (encrypted) before anything is broadcast. */
  async draftRegister(input: string, value: Uint8Array, feeRate: bigint, kind?: PendingName['kind'], linkDomain?: string): Promise<{ draft: Draft; pending: PendingName }> {
    let name: string;
    let k: PendingName['kind'];
    if (kind === 'voiceprint' || isVoiceprintName(input)) {
      if (!isVoiceprintName(input)) throw new BuildError('Not a voiceprint name.');
      name = input;
      k = 'voiceprint';
    } else {
      const d = parseDomain(input);
      name = d.name;
      k = d.parent ? 'subdomain' : 'domain';
      if (d.parent) {
        const parent = this.ownedName(d.parent);
        if (!parent) throw new BuildError(`You need to hold ${d.parent.slice(4)} to create its subdomain.`);
        if (!parent.confirmed || parent.expiry?.expired) throw new BuildError(`${d.parent.slice(4)} must be confirmed and not expired.`);
      }
    }
    if (value.length > 520) throw new BuildError('Value is over 520 bytes.');
    if (!(await this.isAvailable(name))) throw new BuildError(`${name.replace(/^dns:/, '')} is already taken.`);
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const ownerScript = this.nameOwnerScript();
    // A subdomain reveal must spend a plain coin of the parent's owner (node rule); create it with the commit.
    const parentName = k === 'subdomain' ? parseDomain(name).parent! : null;
    const proofScript = parentName ? addressScript(this.ownedName(parentName)!.coin.script) : null;
    const extraOutputs = proofScript ? [{ value: SUBDOMAIN_PROOF_AMOUNT, script: proofScript }] : [];
    const draft = buildNameNew({ name, salt, ownerScript, coins: this.spendable, feeRate, changeScript: this.changeScript(), extraOutputs }, this.signer);
    const vout = draft.tx.outputs.findIndex((o) => parseNameScript(o.script)?.op.op === 'name_new');
    const pending: PendingName = {
      name,
      salt: bytesToHex(salt),
      value: bytesToHex(value),
      newTxid: draft.txid,
      newVout: vout,
      kind: k,
      createdAt: Date.now(),
      linkDomain,
      ...(proofScript ? { proofVout: draft.tx.outputs.findIndex((o, i) => i !== vout && equalBytes(o.script, proofScript)) } : {}),
    };
    return { draft, pending };
  }

  /** Broadcast step 1 only after the salt is safely stored. */
  async commitRegister(draft: Draft, pending: PendingName): Promise<string> {
    this.pending = [...this.pending, pending];
    await this.events.savePending(this.pending);
    try {
      return await this.broadcast(draft);
    } catch (e) {
      this.pending = this.pending.filter((p) => p !== pending);
      await this.events.savePending(this.pending);
      throw e;
    }
  }

  /** Step 2: reveal. For a subdomain, the tx also spends a plain coin of the parent's owner (proof, node rule). */
  draftReveal(p: PendingName, feeRate: bigint): Draft {
    const nameNewCoin = this.nameNewCoin(p);
    if (!nameNewCoin) throw new BuildError('The commit transaction is not in this wallet (yet).');
    const wait = this.revealWait(p);
    if (wait > 0) throw new BuildError(`Wait ${wait} more block${wait === 1 ? '' : 's'} before revealing.`);
    const common = {
      name: p.name,
      salt: hexToBytes(p.salt),
      value: hexToBytes(p.value),
      nameNewCoin,
      ownerScript: addressScript(nameNewCoin.script),
      coins: this.spendable,
      feeRate,
      changeScript: this.changeScript(),
    };
    if (p.kind === 'subdomain') {
      const parentName = parseDomain(p.name).parent!;
      const parent = this.ownedName(parentName);
      if (!parent) throw new BuildError(`You no longer hold ${parentName.slice(4)}.`);
      const owner = addressScript(parent.coin.script);
      const proofCoin =
        this.spendable.find((c) => c.txid === p.newTxid && c.vout === p.proofVout && equalBytes(c.script, owner)) ??
        this.spendable.find((c) => equalBytes(c.script, owner));
      if (!proofCoin) throw new BuildError(`No coin at the address that holds ${parentName.slice(4)} to prove you hold it. Send a small amount to ${scriptToAddress(owner, this.net) ?? 'that address'} first.`);
      return buildSubdomainFirstUpdate({ ...common, proofCoin }, this.signer);
    }
    return buildNameFirstUpdate(common, this.signer);
  }

  async commitReveal(p: PendingName, draft: Draft): Promise<string> {
    const id = await this.broadcast(draft);
    this.pending = this.pending.map((x) => (x === p ? { ...x, revealTxid: id } : x));
    await this.events.savePending(this.pending);
    return id;
  }

  /** Drop finished reveals once confirmed. */
  async prunePending(): Promise<void> {
    const keep = this.pending.filter((p) => {
      if (!p.revealTxid) return true;
      const own = this.ownedName(p.name);
      return !(own && own.confirmed && own.coin.txid === p.revealTxid);
    });
    if (keep.length !== this.pending.length) {
      this.pending = keep;
      await this.events.savePending(keep);
    }
  }

  private requireName(name: string): OwnedName {
    const n = this.ownedName(name);
    if (!n) throw new BuildError(`${name.replace(/^dns:/, '')} is not in this wallet.`);
    if (n.expiry?.expired) throw new BuildError(`${name.replace(/^dns:/, '')} has expired and can no longer be renewed.`);
    return n;
  }

  /** Renew: name_update with the same value to the same owner. Restarts the 1-year validity. */
  draftRenew(name: string, feeRate: bigint): Draft {
    const n = this.requireName(name);
    return buildNameUpdate(
      { name, value: n.value, nameCoin: n.coin, toScript: addressScript(n.coin.script), coins: this.spendable, feeRate, changeScript: this.changeScript() },
      this.signer,
    );
  }

  draftTransfer(name: string, address: string, feeRate: bigint): Draft {
    const n = this.requireName(name);
    const to = addressToScript(address, this.net);
    return buildNameUpdate({ name, value: n.value, nameCoin: n.coin, toScript: to, coins: this.spendable, feeRate, changeScript: this.changeScript() }, this.signer);
  }

  draftSetValue(name: string, value: Uint8Array, feeRate: bigint): Draft {
    const n = this.requireName(name);
    return buildNameUpdate(
      { name, value, nameCoin: n.coin, toScript: addressScript(n.coin.script), coins: this.spendable, feeRate, changeScript: this.changeScript() },
      this.signer,
    );
  }

  /* ---------------- subdomains (D3 option B) ---------------- */

  /** Transactions for the resolver: raw tx from the backend, height from the owner script's history. */
  private txLookup(): TxLookup {
    const hist = new Map<string, Promise<Map<string, number | null>>>();
    const heightOf = async (script: string, txid: string): Promise<number | null> => {
      let p = hist.get(script);
      if (!p) {
        p = this.backend.getHistory(hexToBytes(script)).then((l) => new Map(l.map((e) => [e.txid, e.height] as const)));
        hist.set(script, p);
      }
      const m = await p;
      if (!m.has(txid)) throw new BuildError(`The backend has no history entry for ${txid}.`);
      return m.get(txid) ?? null;
    };
    return cachedLookup(async (txid): Promise<ChainTx> => {
      const tx = parseTx(await this.backend.getTransaction(txid));
      const vout = tx.outputs.map((o) => bytesToHex(o.script));
      const named = vout.map(parseNameOutput).find((o) => o && o.op !== 'name_new');
      // Heights are only needed for name operations; a plain proof coin's tx gets null.
      const height = named ? await heightOf(named.owner, txid) : null;
      const vin = tx.inputs.map((i) => (/^0{64}$/.test(i.txid) ? {} : { txid: i.txid, vout: i.vout }));
      return { height, vin, vout };
    });
  }

  /** The D3-B verdict for subdomain `name` (record `rec`, fetched if omitted). */
  async subdomainCheck(name: string, rec?: NameRecord | null): Promise<SubdomainCheck> {
    const parent = parentOf(name);
    if (!parent) throw new BuildError(`${name} is not a subdomain.`);
    const r = rec ?? (await this.backend.nameShow(name));
    if (!r) throw new BuildError(`${name.replace(/^dns:/, '')} is not registered.`);
    const pr = await this.backend.nameShow(parent);
    return checkSubdomain(name, r, pr, this.txLookup());
  }

  /** Owner script a resolver uses for `name`: null when unregistered, expired, or a hidden subdomain. */
  async resolvedOwner(name: string): Promise<Uint8Array | null> {
    const r = await this.backend.nameShow(name);
    if (!r || r.expired) return null;
    if (parentOf(name)) {
      try {
        if ((await this.subdomainCheck(name, r)).status !== 'live') return null;
      } catch {
        return null;
      }
    }
    return addressScript(r.script);
  }

  /**
   * Existing (unexpired) subdomains of `parent`, with the resolver verdict. For a buyer
   * this is the warning list: they belong to someone else and will be hidden once the
   * buyer holds the parent. Needs a backend that can list names (gateway, mock).
   */
  async subdomainsOf(parent: string): Promise<SubdomainView[] | null> {
    if (!this.backend.subdomainsOf) return null;
    const p = parseDomain(parent);
    if (p.parent) throw new BuildError('Subdomains have no subdomains.');
    const list = await this.backend.subdomainsOf(p.name);
    const get = this.txLookup();
    const pr = await this.backend.nameShow(p.name);
    const out: SubdomainView[] = [];
    for (const r of list) {
      if (r.expired) continue;
      const v: SubdomainView = { name: r.name, ours: this.coins.some((c) => c.txid === r.txid && c.vout === r.vout), expired: r.expired, check: null };
      try {
        v.check = await checkSubdomain(r.name, r, pr, get);
      } catch (e) {
        v.error = (e as Error).message;
      }
      out.push(v);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /* ---------------- VoiceID ---------------- */

  async voiceID(domain: string): Promise<VoiceIDView> {
    const d = parseDomain(domain);
    const record = await this.backend.nameShow(d.name);
    const view: VoiceIDView = { domain: d.domain, record, addr: {} };
    if (!record) return view;
    if (d.parent) {
      // Fail closed: a subdomain whose parent history cannot be checked resolves to nothing.
      let c: SubdomainCheck;
      try {
        c = await this.subdomainCheck(d.name, record);
      } catch (e) {
        view.error = `Cannot check ${d.domain} against its parent: ${(e as Error).message}`;
        return view;
      }
      if (c.status !== 'live') {
        view.hidden = c;
        return view;
      }
    }
    try {
      const id = parseVoiceID(record.value);
      view.vi = id.vi;
      view.addr = id.addr;
      if (!id.vi) return view;
      const viName = 'vi:' + id.vi;
      const vr = await this.backend.nameShow(viName);
      if (!vr) {
        view.error = 'The linked voiceprint is not on chain yet.';
        return view;
      }
      if (isV3(vr.value)) {
        view.inscription = await this.inscription(viName);
        if (view.inscription.domain !== d.domain && view.inscription.attribution && view.inscription.attribution !== 'UNSIGNED') view.inscription.attribution = 'OTHER_DOMAIN';
        return view;
      }
      const a = attribute(this.net.chain, d.domain, viName, vr.value, addressScript(record.script));
      view.voiceprint = { name: viName, ...a, height: vr.height, expired: vr.expired };
    } catch (e) {
      view.error = (e as Error).message;
    }
    return view;
  }

  /**
   * Prepares a voiceprint inscription. Signs (and may set the self-published
   * flag) only when `domain` is held by this wallet: the signing key is the
   * key of the address that holds the domain.
   */
  prepareVoiceprint(template: Uint8Array, domain: string, mark: Mark | boolean): { name: string; value: Uint8Array; signed: boolean; inscription: Inscription } {
    const m: Mark = mark === true ? 'self' : mark === false ? 'none' : mark;
    const { domain: d, domainKey } = this.domainKey(domain);
    // Unheld domain: unsigned, so no domain either (the node refuses a domain without a signature).
    const r = buildInscription({ chain: this.net.chain, embedding: template, domain: domainKey ? d : '', domainKey, selfPublished: m === 'self' && !!domainKey, permission: m === 'permission' && !!domainKey });
    return { ...r, signed: !!domainKey };
  }

  /** The key that holds `domain` in this wallet, if any. */
  private domainKey(domain: string): { domain: string; domainKey?: Uint8Array } {
    if (!domain) return { domain: '' };
    const pd = parseDomain(domain);
    const n = this.ownedName(pd.name);
    return { domain: pd.domain, domainKey: n ? this.signer(n.coin.keyRef) : undefined };
  }

  /** Whether an inscription for `domain` would be signed (this wallet holds it). */
  canSign(domain: string): boolean {
    return !!this.domainKey(domain).domainKey;
  }

  /** Number of parts `content` needs when attached to `domain` (signed only if this wallet holds it). */
  countParts(content: Content3, domain: string): number {
    const { domain: d, domainKey } = this.domainKey(domain);
    return planParts(content.kind, content3Bytes(content), domainKey ? d : '', 0).length;
  }

  /**
   * Splits and builds a v3 text or sound inscription. Only the last part (the
   * head) is signed and carries the name and the flag the user chose, and only
   * when this wallet holds `domain`; its key covers every earlier part.
   */
  prepareInscription(content: Content3, domain: string, mark: Mark): { parts: Built3[]; signed: boolean } {
    const { domain: d, domainKey } = this.domainKey(domain);
    const parts = build3({ chain: this.net.chain, kind: content.kind, content: content3Bytes(content), domain: d, domainKey, mark });
    if (parts.length > MAX_WALLET_PARTS) throw new BuildError(`That needs ${parts.length} parts; this wallet publishes at most ${MAX_WALLET_PARTS}. Make it shorter.`);
    return { parts, signed: !!domainKey };
  }

  /** Rough reveal fee for a value of `valueLength` bytes (two P2WPKH inputs, the name output, change). */
  estimateRevealFee(valueLength: number, feeRate: bigint): bigint {
    return feeRate * BigInt(11 + 2 * 68 + 31 + 9 + 3 + 67 + 3 + 20 + 3 + valueLength + 25);
  }

  /** Commits every part, one transaction each; each salt is saved before its broadcast. */
  async commitParts(parts: Built3[], feeRate: bigint, labelOf: (i: number) => string, opts: { acceptHighFee?: boolean } = {}): Promise<string[]> {
    const ids: string[] = [];
    for (const [i, p] of parts.entries()) {
      const { draft, pending } = await this.draftRegister(p.name, p.value, feeRate, 'voiceprint');
      ids.push(await this.commitRegister(opts.acceptHighFee ? acceptHighFee(draft) : draft, { ...pending, label: labelOf(i) }));
    }
    return ids;
  }

  /** Resolves a v3 work from its head's vi: name, walking back to part 1. The head's signature attributes the whole work. */
  async inscription(name: string): Promise<InscriptionView> {
    const rec = await this.backend.nameShow(name);
    if (!rec) throw new BuildError('Inscription not found.');
    const resolved = await walk3(name, async (n) => (n === name ? rec.value : ((await this.backend.nameShow(n))?.value ?? null)));
    const head = resolved.parts[resolved.parts.length - 1];
    const domain = head.inscription.domain;
    let attribution: Attribution | null = null;
    if (resolved.complete) {
      const owner = domain ? await this.resolvedOwner(parseDomain(domain).name) : null;
      attribution = attribute3(this.net.chain, head.name, head.inscription, owner && addressScript(owner));
    }
    const view: InscriptionView = { name, resolved, domain, attribution, height: rec.height, expired: rec.expired, problem: resolved.problem };
    try {
      if (resolved.kind === Kind.TEXT) view.text = joinText(resolved);
      else view.sound = joinSound(resolved);
    } catch (e) {
      view.problem = (e as Error).message;
    }
    return view;
  }

  /** After the vi: reveal: point the domain's VoiceID value at the voiceprint (keeps other members). */
  draftLinkVoiceprint(domain: string, viName: string, feeRate: bigint): Draft {
    const d = parseDomain(domain);
    const n = this.requireName(d.name);
    const own = this.names.find((x) => x.name === viName);
    if (own && isV3(own.value)) {
      const i = parse3(own.value);
      if (i.part + 1 !== i.parts) throw new BuildError(`That is part ${i.part + 1} of ${i.parts}. Link the last part: it covers the whole work.`);
    }
    const id = parseVoiceID(n.value);
    id.vi = viName.slice(3);
    if (!id.addr.vc) id.addr.vc = scriptToAddress(addressScript(n.coin.script), this.net) ?? this.receiveKey().address;
    return this.draftSetValue(d.name, serializeVoiceID(id), feeRate);
  }

  /** The VoiceID value of a newly registered domain (pay-to address only). */
  initialDomainValue(): Uint8Array {
    return serializeVoiceID({ addr: { vc: this.receiveKey().address }, other: {} });
  }
}

export { NAME_LOCKED_AMOUNT, utf8ToBytes };
