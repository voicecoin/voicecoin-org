// Supply schedule, computed the way the node does it (integer base units,
// right shift per halving), so the table cannot drift from the rule.
// Draft parameters: 21,000,000,000 total, halving every 210,000 blocks,
// hence 50,000 coins per block in the first era.

export const COIN = 100_000_000n;
export const HALVING_INTERVAL = 210_000;
export const INITIAL_SUBSIDY = 50_000n * COIN;
export const TARGET_SPACING_MIN = 10; // draft; final value comes from chainparams
export const NAME_EXPIRY_BLOCKS = 52_560; // 365 days at 10 minutes

export interface Era {
  era: number;
  startHeight: number;
  endHeight: number;
  subsidy: bigint; // base units per block
  minted: bigint; // base units in this era
  cumulative: bigint;
}

export function subsidyAt(height: number): bigint {
  const halvings = Math.floor(height / HALVING_INTERVAL);
  if (halvings >= 64) return 0n;
  return INITIAL_SUBSIDY >> BigInt(halvings);
}

export function schedule(): Era[] {
  const eras: Era[] = [];
  let cumulative = 0n;
  for (let i = 0; ; i++) {
    const subsidy = i >= 64 ? 0n : INITIAL_SUBSIDY >> BigInt(i);
    if (subsidy === 0n) break;
    const minted = subsidy * BigInt(HALVING_INTERVAL);
    cumulative += minted;
    eras.push({
      era: i + 1,
      startHeight: i * HALVING_INTERVAL,
      endHeight: (i + 1) * HALVING_INTERVAL - 1,
      subsidy,
      minted,
      cumulative,
    });
  }
  return eras;
}

export function formatCoins(units: bigint): string {
  const whole = units / COIN;
  const frac = (units % COIN).toString().padStart(8, '0').replace(/0+$/, '');
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac ? `${w}.${frac}` : w;
}

/** Static HTML table: first `rows` eras, then a total row. */
export function renderSupplyTable(rows = 10): string {
  const eras = schedule();
  const last = eras[eras.length - 1];
  const years = (HALVING_INTERVAL * TARGET_SPACING_MIN) / (60 * 24 * 365);
  const body = eras
    .slice(0, rows)
    .map(
      (e) =>
        `<tr><td>${e.era}</td><td>${e.startHeight.toLocaleString('en-US')} – ${e.endHeight.toLocaleString('en-US')}</td><td>${formatCoins(e.subsidy)}</td><td>${formatCoins(e.minted)}</td><td>${formatCoins(e.cumulative)}</td></tr>`,
    )
    .join('\n');
  return `<table class="supply">
<thead><tr><th><span class="zh">周期</span><span class="en">Era</span></th><th><span class="zh">区块高度</span><span class="en">Block heights</span></th><th><span class="zh">每块奖励</span><span class="en">Reward per block</span></th><th><span class="zh">本周期产出</span><span class="en">Issued in era</span></th><th><span class="zh">累计</span><span class="en">Cumulative</span></th></tr></thead>
<tbody>
${body}
<tr class="more"><td colspan="5"><span class="zh">…… 共 ${eras.length} 个周期，第 ${last.era} 周期后奖励为 0</span><span class="en">… ${eras.length} eras in total; the reward is 0 after era ${last.era}</span></td></tr>
</tbody>
<tfoot><tr><td colspan="4"><span class="zh">总量上限（整数单位累计）</span><span class="en">Total cap (sum in base units)</span></td><td>${formatCoins(last.cumulative)}</td></tr></tfoot>
</table>
<p class="note"><span class="zh">每个周期约 ${years.toFixed(1)} 年（按 ${TARGET_SPACING_MIN} 分钟出块的草案参数）。按整数单位逐次减半，累计总量略低于 210 亿。</span><span class="en">Each era is about ${years.toFixed(1)} years at the draft ${TARGET_SPACING_MIN}-minute block target. Halving in whole base units makes the sum land just under 21 billion.</span></p>`;
}
