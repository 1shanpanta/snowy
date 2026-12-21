import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import type { ConnectPrompt } from '../shared/types'
import ConnectCard from './ConnectCard'
import './prompt.css'

function readData(): ConnectPrompt | null {
  try {
    return JSON.parse(new URLSearchParams(location.search).get('data') ?? '') as ConnectPrompt
  } catch {
    return null
  }
}

const data = readData()

createRoot(document.getElementById('root')!).render(
  <StrictMode>{data ? <ConnectCard data={data} /> : null}</StrictMode>
)
