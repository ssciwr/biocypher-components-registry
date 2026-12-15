/*
 * Priority is to make it so we can interact with SSE functions over OpenAPI-TS
 * types without knowing the intricacies of repeated request structures.
 *
 *  This is largely a consequence of
 * OpenAPI-TS being oriented towards simpler HTTP calls whereas SSE has more
 * complexity and a little more boilerplate.
 */
import { eventsAgentApiV1SessionsSessionIdEventsGet } from '../../api/workspace'
import type { StreamEvent } from '../../api/workspace/core/serverSentEvents.gen'
import { sessionOptions, type WorkspaceAccess } from './workspaceHttpRequests'

type WorkspaceEventsOptions = Readonly<{
  onError: (error: unknown) => void
  onEvent: (event: StreamEvent<unknown>) => void
  signal: AbortSignal
}>

export async function consumeWorkspaceEvents(
  session: WorkspaceAccess,
  options: WorkspaceEventsOptions,
) {
  const { stream } = await eventsAgentApiV1SessionsSessionIdEventsGet({
    ...sessionOptions(session),
    onSseError: options.onError,
    onSseEvent: options.onEvent,
    signal: options.signal,
  })

  // This looks odd, but the openapi-ts SSE client is a "lazy" generated. Consuming the stream events makes onSseEvent fire as expected.
  const streamIterator = stream[Symbol.asyncIterator]()
  let streamResult = await streamIterator.next()

  while (!streamResult.done) {
    streamResult = await streamIterator.next()
  }
}
