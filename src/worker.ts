import type { OrcaWorkerApi } from 'orca/worker'
import { Notice, operation, required, send } from './api'
import { quickAdd, showPanel } from './desktop'

const key = 'todoistToken'

export function register(orca: OrcaWorkerApi, request = fetch, open = showPanel, add = quickAdd) {
  // Keep the incremental read cursor in memory. It belongs to one connection.
  let days = { cursor: '*', keys: new Map<string, string>() }
  orca.commands.register('todoist.open', (_, { signal }) => open(signal))
  orca.commands.register('todoist.quickAdd', (_, { signal }) => add(signal))

  orca.panels.handle('todoist', async (input, { signal }) => {
    const data = (input ?? {}) as Record<string, unknown>
    try {
      const action = required(data.action)
      if (action === 'disconnect') {
        await orca.secrets.delete(key)
        days = { cursor: '*', keys: new Map() }
        orca.panels.post('disconnected', null)
        return { ok: true }
      }
      if (action === 'connect') {
        const token = required(data.token)
        if (/\s/.test(token)) throw new Notice('Check your Todoist API token.')
        const protection = await orca.host.call('secrets.protection')
        if (protection.status !== 'os-keyring') throw new Notice('Unlock the Mac keychain to connect.')
        await send(token, { path: 'projects?limit=1' }, signal, request)
        await orca.secrets.set(key, token)
        days = { cursor: '*', keys: new Map() }
        return { ok: true }
      }
      const token = await orca.secrets.get(key)
      if (action === 'status') return { ok: true, value: Boolean(token) }
      if (!token) throw new Notice('Connect Todoist first.')
      if (action === 'dayOrder') {
        const previous = days
        const response = await send(
          token,
          {
            path: 'sync',
            method: 'POST',
            form: { sync_token: previous.cursor, resource_types: '["user_item_orders"]' },
          },
          signal,
          request,
        )
        const rows = response?.user_item_orders ?? []
        if (
          !Array.isArray(rows) ||
          !response?.sync_token ||
          (previous.cursor === '*' && !response.user_item_orders)
        )
          throw new Notice('Refresh to load the daily order.')
        const keys = response.full_sync ? new Map<string, string>() : new Map(previous.keys)
        for (const row of rows) {
          if (row.scope !== 'day' || typeof row.item_id !== 'string') continue
          if (row.is_deleted || !row.order_key) keys.delete(row.item_id)
          else keys.set(row.item_id, row.order_key)
        }
        if (previous === days) days = { cursor: response.sync_token, keys }
        return { ok: true, value: [...keys] }
      }
      const result = await send(token, operation(action, data), signal, request)
      // Never return account or token data.
      if (action === 'scheduleMany') return { ok: true, value: result.scheduled }
      if (action === 'list') {
        const items = result?.results ?? result?.items
        if (!Array.isArray(items)) throw new Notice('Todoist returned an invalid list. Refresh the panel.')
        return { ok: true, value: { items, cursor: result.next_cursor ?? null } }
      }
      // A list read can lag behind a successful create. Return the confirmed row immediately.
      if ((action === 'add' || action === 'quick') && result?.id && result.content && result.project_id) {
        const fields = [
          'id',
          'content',
          'project_id',
          'section_id',
          'parent_id',
          'description',
          'labels',
          'priority',
          'due',
          'deadline',
          'added_at',
          'day_order',
          'child_order',
          'order_key',
          'note_count',
        ]
        const task = Object.fromEntries(
          fields.filter((field) => field in result).map((field) => [field, result[field]]),
        )
        task.labels ??= []
        task.priority ??= 1
        return { ok: true, value: task }
      }
      return { ok: true, value: result?.id ?? null }
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof Notice
            ? error.message
            : 'Cannot reach Todoist or the keychain. Check your connection and refresh.',
      }
    }
  })
}

export default function activate(orca: OrcaWorkerApi) {
  register(orca)
}
