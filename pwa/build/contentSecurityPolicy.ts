import { createHash } from 'node:crypto'
import type { Plugin } from 'vite'

/** Any origin, to tell absolute URLs from paths on the app's own origin. */
const SAME_ORIGIN = 'https://same-origin.invalid'

/** The origins of these URLs that are not the app's own, e.g. a separate API domain. */
function otherOrigins(urls: string[]): string[] {
  const origins = urls.map((url) => new URL(url, SAME_ORIGIN).origin)

  return [...new Set(origins.filter((origin) => origin !== SAME_ORIGIN))]
}

function sha256(text: string): string {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`
}

/**
 * Adds the web app's Content-Security-Policy to the built index.html, as a
 * <meta> tag rather than a header: the page doesn't always come from Laravel.
 * The web server answers /app/ itself, and without signal the service worker
 * serves the copy it saved. The policy lets the page load only the app's own
 * files and talk only to the API, so injected HTML can't run scripts or send
 * data elsewhere.
 *
 * The inline <style> that shows "Cargando Montana…" is allowed by its hash,
 * worked out from the page as built. Inline scripts are not allowed at all,
 * so the build fails if one appears.
 *
 * Laravel adds what a <meta> tag can't, such as refusing to be shown in a
 * frame (App\Http\Middleware\SecurityHeaders).
 */
export function contentSecurityPolicy(apiUrls: string[]): Plugin {
  return {
    name: 'montana:content-security-policy',
    apply: 'build',
    transformIndexHtml: {
      // After Vite has minified the inline style and added its own tags.
      order: 'post',
      handler(html) {
        const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1]!)
        const inlineScript = /<script\b(?![^>]*\bsrc=)[^>]*>/.exec(html)

        if (inlineScript) {
          throw new Error(
            `index.html has an inline script, which the Content-Security-Policy blocks: ${inlineScript[0]}`,
          )
        }

        const policy = [
          "default-src 'self'",
          "script-src 'self'",
          ["style-src 'self'", ...styles.map(sha256)].join(' '),
          "img-src 'self'",
          ["connect-src 'self'", ...otherOrigins(apiUrls)].join(' '),
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join('; ')

        const charset = '<meta charset="UTF-8" />'

        if (!html.includes(charset)) {
          throw new Error(
            `index.html needs ${charset} for the Content-Security-Policy to follow it`,
          )
        }

        // Right after the charset, so it covers every tag that loads something.
        return html.replace(
          charset,
          `${charset}\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
        )
      },
    },
  }
}
