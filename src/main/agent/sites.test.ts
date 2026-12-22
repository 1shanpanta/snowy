import { describe, expect, it } from 'vitest'
import { carriesData, siteFacts } from './sites'

describe('siteFacts', () => {
  it.each([
    ['https://www.threads.net/', 'Meta'],
    ['https://www.threads.com/@someone', 'Meta'],
    ['https://www.tiktok.com./upload', 'TikTok'],
    ['https://www.instagram.com/p/1', 'Instagram'],
    ['https://x.com/home', 'X'],
    ['https://accounts.google.com/signin', 'Google account'],
    ['https://appleid.apple.com/', 'Apple ID'],
    ['https://notx.com/', null],
    ['https://instagram.com.evil.example/', null],
    ['https://www.google.com/search?q=a', null]
  ])('guards %s as %s', (url, guard) => {
    expect(siteFacts(url).guard).toBe(guard)
  })

  it('returns no host for text that is not a URL', () => {
    expect(siteFacts('not a url')).toEqual({ host: '', guard: null, sensitive: null })
  })
})

describe('a sensitive site', () => {
  it.each([
    ['https://chase.com/', 'chase.com', 'bank or payment'],
    ['https://Secure.CHASE.com./login', 'chase.com', 'bank or payment'],
    ['blob:https://www.paypal.com/1f2e', 'paypal.com', 'bank or payment'],
    ['https://my.bank/', 'my.bank', 'bank or payment'],
    ['https://netbanking.hdfc.example/', 'netbanking.hdfc.example', 'bank or payment'],
    ['https://login.nhs.uk/', 'login.nhs.uk', 'health'],
    ['https://mychart.clinic.org/', 'mychart.clinic.org', 'health'],
    ['https://ucmychart.example/', 'ucmychart.example', 'health'],
    ['https://vault.bitwarden.com/', 'bitwarden.com', 'password manager'],
    ['https://passwords.google.com/', 'passwords.google.com', 'password manager'],
    ['https://www.irs.gov/', 'www.irs.gov', 'government'],
    ['https://www.army.mil/', 'www.army.mil', 'government'],
    ['https://www.gov.au/', 'www.gov.au', 'government'],
    ['https://impots.gouv.fr/', 'impots.gouv.fr', 'government'],
    ['https://www.sat.gob.mx/', 'www.sat.gob.mx', 'government'],
    ['https://www.canada.gc.ca/', 'www.canada.gc.ca', 'government'],
    ['https://e-tax.nta.go.jp/', 'e-tax.nta.go.jp', 'government'],
    ['https://service.gov.uk/', 'service.gov.uk', 'government']
  ])('%s is %s, %s', (url, site, kind) => {
    expect(siteFacts(url).sensitive).toEqual({ site, kind })
  })

  it.each([
    'https://chase.com.evil.example/',
    'https://notchase.com/',
    'https://databank.example/',
    'https://fairbanks.example/',
    'https://gov.example.com/',
    'https://go.dev/',
    'https://www.google.com/',
    'https://nvd.nist.gov/',
    'https://pubmed.ncbi.nlm.nih.gov/',
    'https://www.gov.uk/guidance',
    'http://localhost:3000/banking',
    'not a url'
  ])('%s is not', (url) => {
    expect(siteFacts(url).sensitive).toBeNull()
  })
})

describe('carriesData', () => {
  it.each([
    ['https://a.test/', false],
    ['https://a.test/commit/4f1c2a9b8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a', false],
    ['https://a.test/?', false],
    [`https://a.test/${'a'.repeat(199)}`, false],
    [`https://a.test/${'a'.repeat(200)}`, true],
    ['https://a.test/?q=1', true],
    ['https://a.test/#part', true],
    ['https://name@a.test/', true],
    ['https://:word@a.test/', true]
  ])('%s is %s', (url, carries) => {
    expect(carriesData(url)).toBe(carries)
  })
})
