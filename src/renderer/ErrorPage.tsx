import { useState } from 'react'
import type { Problem } from '../shared/types'
import { localPort } from '../shared/local'

const hostOf = (url: string): string => (URL.canParse(url) && new URL(url).host) || 'This page'

/** What went wrong and what to do about it. `code` is a Chromium error name, or the reason of a crash. */
export function explain({ code, url, crashed, hung }: Problem): [title: string, advice: string] {
  const host = hostOf(url)
  if (hung) {
    return ['This page does not respond', 'If you reload or close it, text you typed in it may be lost.']
  }
  if (crashed) {
    return ['This page crashed', code === 'oom' ? 'It used too much memory.' : 'Text you typed in it may be lost.']
  }
  if (code.startsWith('ERR_CERT')) {
    return [`The certificate of ${host} is not trusted`, 'Another machine could pretend to be this site, so snowy did not open it.']
  }
  switch (code) {
    case 'ERR_NAME_NOT_RESOLVED':
      return [`${host} was not found`, 'Check the address for a typing mistake.']
    case 'ERR_INTERNET_DISCONNECTED':
      return ['You are offline', 'Check your network connection.']
    case 'ERR_CONNECTION_REFUSED':
      return [`${host} refused the connection`, localPort(url) === null ? 'The site may be down.' : 'Check that your server runs on this port.']
    case 'ERR_CONNECTION_TIMED_OUT':
    case 'ERR_TIMED_OUT':
      return [`${host} took too long to answer`, 'The site may be busy or down.']
    case 'ERR_FILE_NOT_FOUND':
      return ['This file was not found', 'It may have moved, or it was deleted.']
    default:
      return [`${host} did not open`, 'Something went wrong while the page loaded.']
  }
}

/** Fills the page area of a tab whose page did not load, crashed or does not respond. */
export default function ErrorPage({ problem, tabId }: { problem: Problem; tabId: string }) {
  const [tried, setTried] = useState(0)
  const [title, advice] = explain(problem)
  return (
    <main className="home error-page">
      <h1>{title}</h1>
      <p>{advice}</p>
      {problem.hung ? (
        <div className="choices">
          <button onClick={() => window.snowy.waitForPage(tabId)}>Wait</button>
          <button title="Reload (Cmd+R)" onClick={() => window.snowy.reload(tabId)}>
            Reload
          </button>
          <button title="Close Tab (Cmd+W)" onClick={() => window.snowy.close(tabId)}>
            Close Tab
          </button>
        </div>
      ) : (
        <>
          <button
            title="Try again (Cmd+R)"
            onClick={() => {
              setTried(problem.id)
              window.snowy.reload(tabId)
            }}
          >
            {tried === problem.id ? 'Trying...' : 'Try again'}
          </button>
          <p className="code">{problem.code}</p>
        </>
      )}
    </main>
  )
}
