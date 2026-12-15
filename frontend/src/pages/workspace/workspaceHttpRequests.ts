import {
  createSessionAgentApiV1SessionsPost,
  deleteSessionAgentApiV1SessionsSessionIdDelete,
  downloadFilesAgentApiV1SessionsSessionIdDownloadGet,
  getSessionAgentApiV1SessionsSessionIdGet,
  interruptAgentApiV1SessionsSessionIdInterruptPost,
  listFilesAgentApiV1SessionsSessionIdFilesGet,
  postMessageAgentApiV1SessionsSessionIdMessagesPost,
  readFileAgentApiV1SessionsSessionIdFileGet,
  setKeyAgentApiV1SessionsSessionIdKeyPost,
} from '../../api/workspace'
import type {
  WorkspaceFile,
  WorkspaceSession,
  WorkspaceViewSession,
} from './types'
import type { SessionStateResponse } from '../../api/workspace'

export type WorkspaceAccess = Pick<WorkspaceViewSession, 'id' | 'token'>

type WorkspaceSessionOptions = Readonly<{
  headers: Readonly<{ authorization: string }>
  path: Readonly<{ session_id: string }>
  throwOnError: true
}>

export function workspaceErrorMessage(error: unknown) {
  if (typeof error === 'object' && error !== null) {
    const detail = (error as { detail?: unknown }).detail
    if (typeof detail === 'string') return detail
  }
  return error instanceof Error ? error.message : 'Workspace request failed.'
}

export function sessionOptions(session: WorkspaceAccess): WorkspaceSessionOptions {
  return {
    headers: { authorization: `Bearer ${session.token}` },
    path: { session_id: session.id },
    throwOnError: true,
  }
}

export async function createWorkspaceSession(): Promise<WorkspaceSession> {
  const { data } = await createSessionAgentApiV1SessionsPost({
    throwOnError: true,
  })
  return data
}

export async function getWorkspaceSessionState(
  session: WorkspaceAccess,
): Promise<SessionStateResponse> {
  const { data } = await getSessionAgentApiV1SessionsSessionIdGet(sessionOptions(session))
  return data
}

export async function listWorkspaceFiles(session: WorkspaceAccess, path = '') {
  const { data } = await listFilesAgentApiV1SessionsSessionIdFilesGet({
    ...sessionOptions(session),
    query: { path },
  })
  return data
}

export async function downloadWorkspaceFiles(session: WorkspaceAccess): Promise<void> {
  const { data } = await downloadFilesAgentApiV1SessionsSessionIdDownloadGet({
    ...sessionOptions(session),
    parseAs: 'blob',
  })
  const downloadUrl = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.download = 'workspace.zip'
  link.href = downloadUrl
  link.click()
  URL.revokeObjectURL(downloadUrl)
}

export async function attachWorkspaceKey(session: WorkspaceAccess, apiKey: string) {
  await setKeyAgentApiV1SessionsSessionIdKeyPost({
    ...sessionOptions(session),
    body: { api_key: apiKey },
  })
  // This is the BYOK key nor our key.
}

export async function endWorkspaceSession(session: WorkspaceAccess) {
  await deleteSessionAgentApiV1SessionsSessionIdDelete({
    ...sessionOptions(session),
    keepalive: true,
  })
}

export async function sendWorkspaceMessage(
  session: WorkspaceAccess,
  content: string,
) {
  await postMessageAgentApiV1SessionsSessionIdMessagesPost({
    ...sessionOptions(session),
    body: { content },
  })
}

export async function interruptWorkspaceTurn(session: WorkspaceAccess) {
  await interruptAgentApiV1SessionsSessionIdInterruptPost(sessionOptions(session))
}

export async function readWorkspaceFile(
  session: WorkspaceAccess,
  path: string,
): Promise<WorkspaceFile> {
  const { data } = await readFileAgentApiV1SessionsSessionIdFileGet({
    ...sessionOptions(session),
    query: { path },
  })
  return data
}
