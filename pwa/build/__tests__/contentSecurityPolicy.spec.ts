import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { contentSecurityPolicy } from '../contentSecurityPolicy'

const STYLE = '.boot{color:#0b6e4f}'

const PAGE = `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <title>Montana</title>
    <style>${STYLE}</style>
    <script type="module" crossorigin src="/app/assets/index-abc.js"></script>
  </head>
  <body><div id="app"></div></body>
</html>`

function build(html: string, apiUrls = ['/api/v1', '/up']): string {
  const hook = contentSecurityPolicy(apiUrls).transformIndexHtml as {
    handler: (html: string) => string
  }

  return hook.handler(html)
}

function policyOf(html: string): string {
  const match = /<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/.exec(html)

  expect(match).not.toBeNull()

  return match![1]!
}

describe('contentSecurityPolicy', () => {
  it('only runs when building, not on the dev server', () => {
    expect(contentSecurityPolicy([]).apply).toBe('build')
  })

  it('lets the page load only its own files, and its inline style by hash', () => {
    const hash = createHash('sha256').update(STYLE).digest('base64')

    expect(policyOf(build(PAGE)).split('; ')).toEqual([
      "default-src 'self'",
      "script-src 'self'",
      `style-src 'self' 'sha256-${hash}'`,
      "img-src 'self'",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ])
  })

  it('comes right after the charset, before anything it covers', () => {
    const lines = build(PAGE).split('\n')

    expect(lines[3]).toContain('<meta charset="UTF-8" />')
    expect(lines[4]).toContain('http-equiv="Content-Security-Policy"')
  })

  it('lets the app reach an API on another domain', () => {
    const policy = policyOf(
      build(PAGE, ['https://api.example.com/api/v1', 'https://api.example.com/up']),
    )

    expect(policy).toContain("connect-src 'self' https://api.example.com;")
  })

  it('stops the build if the page gets an inline script', () => {
    const inline = PAGE.replace('</body>', '<script>alert(1)</script></body>')

    expect(() => build(inline)).toThrow('index.html has an inline script')
  })

  it('stops the build if the page has no charset to follow', () => {
    expect(() => build(PAGE.replace('<meta charset="UTF-8" />', ''))).toThrow('needs <meta charset')
  })
})
