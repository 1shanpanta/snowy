import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import type { PromptData } from '../shared/types'
import AttachCard from './AttachCard'
import ConnectCard from './ConnectCard'
import SecretCard from './SecretCard'
import SignInCard from './SignInCard'
import WriteCard from './WriteCard'
import './prompt.css'

function readData(): PromptData | null {
  try {
    return JSON.parse(new URLSearchParams(location.search).get('data') ?? '') as PromptData
  } catch {
    return null
  }
}

const data = readData()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {data?.kind === 'connect' ? (
      <ConnectCard data={data} />
    ) : data?.kind === 'write' ? (
      <WriteCard data={data} />
    ) : data?.kind === 'secret' ? (
      <SecretCard data={data} />
    ) : data?.kind === 'attach' ? (
      <AttachCard data={data} />
    ) : data?.kind === 'sign-in' ? (
      <SignInCard data={data} />
    ) : null}
  </StrictMode>
)
