import { describe, it, expect } from 'vitest'
import { normalizeGateway, EXAMPLE_GATEWAY } from '../../src/lib/gateway'
import { NO_NODE_TEXT, NO_NODE_TITLE } from '../../src/components/NeedsNode'

describe('user gateway setting', () => {
  it('accepts http(s) base URLs and normalises them', () => {
    expect(normalizeGateway(EXAMPLE_GATEWAY)).toBe('http://127.0.0.1:8787')
    expect(normalizeGateway(' http://127.0.0.1:8787/ ')).toBe('http://127.0.0.1:8787')
    expect(normalizeGateway('https://node.example/gw/')).toBe('https://node.example/gw')
  })
  it('rejects other schemes, credentials, queries and junk', () => {
    for (const v of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'ftp://x', 'http://u:p@127.0.0.1:8787', 'http://x/?a=1', 'not a url']) {
      expect(normalizeGateway(v)).toBeNull()
    }
  })
})

describe('no-node message', () => {
  it('is calm, names both ways to get a node, never says Offline, keeps the brand spelling', () => {
    const all = NO_NODE_TITLE + ' ' + NO_NODE_TEXT
    expect(all).not.toMatch(/offline/i)
    expect(all).toMatch(/desktop wallet \(Voicecoin Qt\)/)
    expect(all).toMatch(/your own local gateway/)
    expect(all).not.toMatch(/VoiceCoin/)
  })
})
