import { randomUUID } from 'node:crypto'

import { generateNKeysBetween } from './vendor/fractional-indexing/index.js'

type Fields = Record<string, unknown>
type Method = 'GET' | 'POST' | 'DELETE'
export type Operation = {
  path: string
  method?: Method
  body?: Fields
  form?: Record<string, string>
  reportScheduledIds?: boolean
}

export class Notice extends Error {}

export function required(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Notice('Enter a value first.')
  return value.trim()
}

function id(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(value)) throw new Notice('Refresh and try again.')
  return value
}

function color(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 30 || value > 49)
    throw new Notice('Select a project color.')
  return value
}

type Command = { type: string; args: Fields }
function sync(commands: Command[]): Operation {
  const batch = commands.map((cmd) => ({ ...cmd, uuid: randomUUID() }))
  return { path: 'sync', method: 'POST', form: { commands: JSON.stringify(batch) } }
}

function orderKey(key: unknown) {
  if (key === null) return null
  if (typeof key !== 'string' || !/^[A-Za-z][0-9A-Za-z]{1,99}$/.test(key))
    throw new Notice('Refresh the list before you move this item.')
  return key
}

function position(data: Fields) {
  const item = id(data.id)
  const { kind, seed } = data
  const type =
    kind === 'day'
      ? 'user_item_order_update'
      : kind === 'task'
        ? 'item_update'
        : kind === 'project'
          ? 'project_update'
          : kind === 'section'
            ? 'section_update'
            : null
  if (!type || !Array.isArray(seed) || seed.length >= 100)
    throw new Notice('Move this item closer to the start of the list first.')
  // A new list can have rows without positions. Give only unplaced predecessors
  // a key on the first drop. Later moves normally update one row.
  const ids = [...seed.map(id), item]
  if (new Set(ids).size !== ids.length) throw new Notice('Refresh the list before you try again.')
  const prev = orderKey(data.prev)
  const next = orderKey(data.next)
  let keys: string[]
  try {
    keys = generateNKeysBetween(prev, next, ids.length)
  } catch {
    throw new Notice('The order changed. Refresh the list.')
  }
  return sync(
    ids.map((id, i) => {
      const order_key = orderKey(keys[i])
      return { type, args: kind === 'day' ? { item_id: id, scope: 'day', order_key } : { id, order_key } }
    }),
  )
}

function scheduleCommand(data: Fields) {
  const due = data.due as Fields | undefined
  const date = required(due?.date)
  if (!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d+)?Z?)?$/.test(date) || !Number.isFinite(Date.parse(date)))
    throw new Notice('Select a valid date.')
  const fields: Fields = { date }
  if (due?.timezone) fields.timezone = required(due.timezone)
  if (due?.is_recurring === true) {
    fields.is_recurring = true
    fields.string = required(due.string)
    if (due.lang) fields.lang = required(due.lang)
  }
  return { type: 'item_update', args: { id: id(data.id), due: fields } }
}

// Accept named operations only. No caller can supply an endpoint or a request header.
export function operation(action: string, data: Fields): Operation {
  const post = (path: string, body?: Fields): Operation => ({ path, body, method: 'POST' })
  switch (action) {
    case 'list': {
      const resource = required(data.resource)
      if (
        ![
          'tasks',
          'projects',
          'labels',
          'sections',
          'comments',
          'tasks/filter',
          'tasks/completed/by_completion_date',
        ].includes(resource)
      )
        throw new Notice('Unknown list.')
      const query = new URLSearchParams({ limit: '50' })
      if (data.cursor) query.set('cursor', required(data.cursor))
      if (resource === 'comments') query.set('task_id', id(data.id))
      if (resource === 'tasks/filter') query.set('query', required(data.query))
      if (resource === 'tasks/completed/by_completion_date') {
        query.set('since', required(data.since))
        query.set('until', required(data.until))
      }
      return { path: resource + '?' + query }
    }
    case 'quick':
      return post('tasks/quick', { text: required(data.text) })
    case 'project':
      return post('projects', { name: required(data.name), color: color(data.color) })
    case 'projectColor':
      return post('projects/' + id(data.id), { color: color(data.color) })
    case 'position':
      return position(data)
    case 'schedule':
      return sync([scheduleCommand(data)])
    case 'scheduleMany': {
      const { tasks } = data
      if (!Array.isArray(tasks) || !tasks.length || tasks.length > 100)
        throw new Notice('Select 1 to 100 tasks.')
      const commands = tasks.map(scheduleCommand)
      if (new Set(commands.map((cmd) => cmd.args.id)).size !== tasks.length)
        throw new Notice('Refresh the list before you try again.')
      return { ...sync(commands), reportScheduledIds: true }
    }
    case 'section':
      return post('sections', { name: required(data.name), project_id: id(data.project_id) })
    case 'label':
      return post('labels', { name: required(data.name) })
    case 'comment':
      return post('comments', { task_id: id(data.id), content: required(data.content) })
    case 'close':
    case 'reopen':
      return post('tasks/' + id(data.id) + '/' + action)
    case 'delete':
      if (data.confirm !== true) throw new Notice('Confirm the deletion first.')
      return { path: 'tasks/' + id(data.id), method: 'DELETE' }
    case 'move':
      return post(
        'tasks/' + id(data.id) + '/move',
        data.section_id ? { section_id: id(data.section_id) } : { project_id: id(data.project_id) },
      )
    case 'add':
    case 'edit': {
      const body: Fields = {}
      if (action === 'add' || 'content' in data) body.content = required(data.content)
      if (typeof data.description === 'string') body.description = data.description
      if (typeof data.priority === 'number' && [1, 2, 3, 4].includes(data.priority))
        body.priority = data.priority
      if (Array.isArray(data.labels)) body.labels = data.labels.map(required)
      if (data.due_string) body.due_string = required(data.due_string)
      if (data.due_date) body.due_date = required(data.due_date)
      if ('deadline_date' in data)
        body.deadline_date = data.deadline_date === null ? null : required(data.deadline_date)
      if (action === 'add') {
        for (const key of ['project_id', 'section_id', 'parent_id']) if (data[key]) body[key] = id(data[key])
        return post('tasks', body)
      }
      if (!Object.keys(body).length) throw new Notice('No changes to save.')
      return post('tasks/' + id(data.id), body)
    }
    default:
      throw new Notice('Unknown action.')
  }
}

export async function send(token: string, op: Operation, signal: AbortSignal, request = fetch) {
  const headers: Record<string, string> = { Authorization: 'Bearer ' + token }
  if (op.method === 'POST') headers['X-Request-Id'] = randomUUID()
  if (op.body) headers['Content-Type'] = 'application/json'
  if (op.form) headers['Content-Type'] = 'application/x-www-form-urlencoded'
  const response = await request('https://api.todoist.com/api/v1/' + op.path, {
    method: op.method ?? 'GET',
    headers,
    redirect: 'error',
    body: op.form ? new URLSearchParams(op.form).toString() : op.body ? JSON.stringify(op.body) : undefined,
    signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
  })
  if (response.status === 401) throw new Notice('Check your Todoist API token.')
  if (response.status === 403) throw new Notice('Todoist denied access. Check your permissions.')
  if (response.status === 429) throw new Notice('Too many requests. Wait a minute, then refresh.')
  if (response.status === 404) throw new Notice('Todoist could not find this item. Refresh the list.')
  if (response.status === 400 || response.status === 422)
    throw new Notice('Check the task details and date format.')
  if (!response.ok) throw new Notice('Todoist is unavailable. Refresh before you try again.')
  const text = await response.text()
  const result = text ? JSON.parse(text) : null
  if (op.form?.commands) {
    const batch: { uuid: string; args: Fields }[] = JSON.parse(op.form.commands)
    const applied = batch.filter((cmd) => result?.sync_status?.[cmd.uuid] === 'ok')
    // A batch can succeed for only some tasks, even with HTTP 200.
    if (op.reportScheduledIds && result?.sync_status) return { scheduled: applied.map((cmd) => cmd.args.id) }
    if (applied.length !== batch.length)
      throw new Notice('Todoist could not apply the full change. Check the list.')
  }
  return result
}
