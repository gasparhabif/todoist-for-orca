import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { operation, send } from './api'
import { register } from './worker'

async function setup(status = 200, encrypted = true, sync: unknown[] = [], created?: unknown) {
  const calls: { url: string; options: RequestInit }[] = []
  const commands: string[] = []
  const host = mockHost({
    results: { 'secrets.protection': { status: encrypted ? 'os-keyring' : 'unavailable' } },
  })
  const request: typeof fetch = async (url, options) => {
    calls.push({ url: String(url), options: options! })
    if (String(url).endsWith('/sync')) {
      const next = sync.shift()
      if (typeof next !== 'function') return Response.json(next)
      const commands = new URLSearchParams(String(options?.body)).get('commands')
      return Response.json(next(JSON.parse(commands!)))
    }
    if (created && /\/tasks(?:\/quick)?$/.test(String(url))) return Response.json(created, { status })
    return Response.json(
      { results: [{ id: 't1' }], next_cursor: 'next', private: 'do not pass through' },
      { status },
    )
  }
  const worker = await mountWorker(
    {
      default: (orca) =>
        register(
          orca,
          request,
          async () => {
            commands.push('panel')
          },
          async () => {
            commands.push('mac')
          },
        ),
    },
    { host },
  )
  const connect = () => worker.request('todoist', { action: 'connect', token: ' sample ' })
  return { calls, host, worker, connect, commands }
}

test('opens the sidebar and keeps native Quick Add independent', async () => {
  const { worker, commands, calls } = await setup()
  await worker.command('todoist.open')
  await worker.command('todoist.quickAdd')
  assert.deepEqual(commands, ['panel', 'mac'])
  assert.deepEqual(calls, [])
  assert.deepEqual(worker.refusals, [])
})

test('never saves a token without encrypted storage', async () => {
  const { connect, host, calls } = await setup(200, false)
  assert.match(JSON.stringify(await connect()), /keychain/)
  assert.deepEqual(host.data().secrets, {})
  assert.deepEqual(calls, [])
})

test('rejects an invalid token without returning it', async () => {
  const { connect, host } = await setup(401)
  const reply = await connect()
  assert.deepEqual(reply, { ok: false, message: 'Check your Todoist API token.' })
  assert.deepEqual(host.data().secrets, {})
})

test('validates by reading projects and keeps the token out of the panel', async () => {
  const { connect, host, calls, worker } = await setup()
  assert.deepEqual(await connect(), { ok: true })
  assert.equal(calls[0].url, 'https://api.todoist.com/api/v1/projects?limit=1')
  assert.equal(calls[0].options.method, 'GET')
  assert.equal(calls[0].options.redirect, 'error')
  assert.deepEqual(host.data().secrets, { todoistToken: 'sample' })
  assert.deepEqual(await worker.request('todoist', { action: 'status' }), { ok: true, value: true })
  assert.deepEqual(await worker.request('todoist', { action: 'list', resource: 'tasks', cursor: 'x+y' }), {
    ok: true,
    value: { items: [{ id: 't1' }], cursor: 'next' },
  })
  assert.equal(calls[1].url, 'https://api.todoist.com/api/v1/tasks?limit=50&cursor=x%2By')
  assert.deepEqual(worker.logs, [])
  assert.deepEqual(host.data().storage, {})
  await worker.request('todoist', { action: 'disconnect' })
  assert.deepEqual(host.data().secrets, {})
  assert.deepEqual(await worker.request('todoist', { action: 'status' }), { ok: true, value: false })
})

test('requests no task data before connection', async () => {
  const { calls, worker } = await setup()
  assert.deepEqual(await worker.request('todoist', { action: 'list', resource: 'tasks' }), {
    ok: false,
    message: 'Connect Todoist first.',
  })
  assert.deepEqual(calls, [])
})

test('limits network calls to known Todoist actions and encodes searches', () => {
  assert.throws(() => operation('list', { resource: 'user' }))
  assert.throws(() => operation('edit', { id: '..', content: 'test' }))
  assert.throws(() => operation('delete', { id: 'abc' }))
  assert.equal(
    operation('list', { resource: 'tasks/filter', query: 'today & p1' }).path,
    'tasks/filter?limit=50&query=today+%26+p1',
  )
})

test('delegates natural language to Todoist', () => {
  assert.deepEqual(operation('quick', { text: ' Test tomorrow p1 ' }), {
    method: 'POST',
    path: 'tasks/quick',
    body: { text: 'Test tomorrow p1' },
  })
})

test('returns the created task for Quick Add and the full form without account data', async () => {
  const row = { id: 't1', project_id: 'i', priority: 4, content: 'Plan trip', due: { date: '2026-12-11' } }
  const { worker, calls, connect } = await setup(200, true, [], {
    ...row,
    user_id: 'private',
    meta: { unused: true },
  })
  await connect()
  const expected = { ok: true, value: { ...row, labels: [] } }
  assert.deepEqual(
    await worker.request('todoist', { action: 'quick', text: 'Plan trip tomorrow P1' }),
    expected,
  )
  assert.deepEqual(
    await worker.request('todoist', {
      action: 'add',
      content: 'Plan trip',
      due_date: '2026-12-11',
      priority: 4,
    }),
    expected,
  )
  assert.equal(calls.length, 3)
  assert.equal(calls[1].url, 'https://api.todoist.com/api/v1/tasks/quick')
  assert.equal(calls[2].url, 'https://api.todoist.com/api/v1/tasks')
})

test('sends only edited fields and preserves explicit clearing', () => {
  assert.deepEqual(operation('edit', { id: 't1', description: '', deadline_date: null, labels: [] }), {
    method: 'POST',
    path: 'tasks/t1',
    body: { description: '', deadline_date: null, labels: [] },
  })
  assert.deepEqual(operation('edit', { id: 't1', priority: 4 }).body, { priority: 4 })
})

test('sets the project, section, parent and due date on a new sub-task', () => {
  const fields = { content: 'Test', project_id: 'p', section_id: 's', parent_id: 't', due_string: 'tomorrow' }
  assert.deepEqual(operation('add', fields).body, fields)
})
test('moves to one destination and supports comments', () => {
  assert.deepEqual(operation('move', { id: 't1', project_id: 'p', section_id: 's' }).body, {
    section_id: 's',
  })
  assert.deepEqual(operation('comment', { id: 't1', content: 'ok' }).body, { content: 'ok', task_id: 't1' })
})
test('completes, reopens or deletes only the requested task', () => {
  for (const action of ['close', 'reopen'])
    assert.equal(operation(action, { id: 't' }).path, 'tasks/t/' + action)
  assert.deepEqual(operation('delete', { id: 't', confirm: true }), { method: 'DELETE', path: 'tasks/t' })
})

test('creates and recolors projects using only valid Todoist colors', () => {
  for (let color = 30; color <= 49; color++) {
    assert.deepEqual(operation('project', { name: ' Work ', color }).body, { name: 'Work', color })
    assert.deepEqual(operation('projectColor', { id: 'home', name: 'Private', color }), {
      method: 'POST',
      path: 'projects/home',
      body: { color },
    })
  }
  for (const color of [29, 50, 45.2, 'blue', null])
    assert.throws(() => operation('projectColor', { id: 'home', color }))
  assert.throws(() => operation('projectColor', { id: '../a', color: 31 }))
})

test('reads private daily positions incrementally and ignores other scopes', async () => {
  const { worker, calls, connect } = await setup(200, true, [
    {
      sync_token: 'next',
      full_sync: true,
      user_item_orders: [
        { item_id: 'a', scope: 'day', order_key: 'a0' },
        { item_id: 'b', scope: 'other', order_key: 'a1' },
      ],
    },
    {
      sync_token: 'more',
      user_item_orders: [
        { item_id: 'a', scope: 'day', is_deleted: true },
        { item_id: 'c', scope: 'day', order_key: 'a2' },
      ],
    },
    { sync_token: 'reset', user_item_orders: [] },
  ])
  await connect()
  const read = () => worker.request('todoist', { action: 'dayOrder' })
  assert.deepEqual(await read(), { ok: true, value: [['a', 'a0']] })
  assert.deepEqual(await read(), { ok: true, value: [['c', 'a2']] })
  await worker.request('todoist', { action: 'disconnect' })
  await connect()
  assert.deepEqual(await read(), { ok: true, value: [] })
  const reads = calls
    .filter((c) => c.url.endsWith('/sync'))
    .map((c) => Object.fromEntries(new URLSearchParams(String(c.options.body))))
  assert.deepEqual(
    reads,
    ['*', 'next', '*'].map((sync_token) => ({ resource_types: '["user_item_orders"]', sync_token })),
  )
})

const commands = (action: string, data: Record<string, unknown>) =>
  JSON.parse(operation(action, data).form!.commands)
const gap = { id: 't', prev: 'a0', next: 'a1', seed: [] }

test('uses private positions for Today and sibling keys for tasks, projects and sections', () => {
  const [day] = commands('position', { kind: 'day', ...gap })
  assert.equal(day.type, 'user_item_order_update')
  assert.deepEqual(day.args, { item_id: 't', scope: 'day', order_key: 'a0V' })
  for (const kind of ['task', 'section', 'project']) {
    const [cmd] = commands('position', { kind, ...gap })
    assert.equal(cmd.type, kind === 'task' ? 'item_update' : kind + '_update')
    assert.deepEqual(cmd.args, { id: 't', order_key: 'a0V' })
  }
  const first = commands('position', { kind: 'day', prev: null, next: null, seed: ['u', 'v'], id: 't' })
  assert.deepEqual(
    first.map((cmd: any) => cmd.args.order_key),
    ['a0', 'a1', 'a2'],
  )
  assert.equal(new Set(first.map((cmd: any) => cmd.uuid)).size, 3)
  assert.throws(() => operation('position', { kind: 'task', ...gap, next: 'Zz' }))
  assert.throws(() => operation('position', { kind: 'task', ...gap, seed: ['t'] }))
  assert.throws(() => operation('position', { kind: 'unknown', ...gap }))
})

test('reschedules a task without overwriting its recurrence, time zone or other fields', () => {
  const due = {
    date: '2026-12-25T18:30:00Z',
    timezone: 'America/Los_Angeles',
    string: 'every day at 10:30',
    lang: 'en',
    is_recurring: true,
  }
  const [cmd] = commands('schedule', { id: 't', due: { ...due, other: 42 }, content: 'Change' })
  assert.equal(cmd.type, 'item_update')
  assert.deepEqual(cmd.args, { id: 't', due })
  assert.deepEqual(
    commands('schedule', { id: 't', due: { date: '2026-12-12', string: 'yesterday' } })[0].args.due,
    { date: '2026-12-12' },
  )
  assert.throws(() => operation('schedule', { id: 't', due: { date: 'tomorrow' } }))
})

test('bulk scheduling returns only confirmed task IDs and sends only due fields', async () => {
  const recurring = { date: '2026-12-10T12:00:00', is_recurring: true, string: 'every day', lang: 'en' }
  const tasks = [
    { id: 'one', due: recurring, priority: 2, deadline_date: null },
    { id: 'two', due: { date: '2026-12-10', string: 'yesterday' }, priority: 4, deadline_date: null },
  ]
  const { connect, worker, calls } = await setup(200, true, [
    ([first, second]: { uuid: string }[]) => ({
      sync_status: { [first.uuid]: 'ok', [second.uuid]: { error: 'private' } },
      user: 'private',
    }),
  ])
  await connect()
  const result = await worker.request('todoist', { action: 'scheduleMany', tasks })
  assert.deepEqual(result, { ok: true, value: ['one'] })
  assert.equal(calls.length, 2)
  const sent = JSON.parse(new URLSearchParams(String(calls[1].options.body)).get('commands')!)
  assert.deepEqual(
    sent.map((cmd: { args: unknown }) => cmd.args),
    [
      { id: 'one', due: recurring },
      { id: 'two', due: { date: '2026-12-10' } },
    ],
  )
  for (const invalid of [
    [],
    [tasks[0], tasks[0]],
    [...tasks, { id: 'x', due: {} }],
    Array(101).fill(tasks[0]),
  ])
    assert.throws(() => operation('scheduleMany', { tasks: invalid }))
})

test('checks individual sync statuses even when Todoist returns HTTP 200', async () => {
  const op = operation('position', { kind: 'day', ...gap, seed: ['x'] })
  const [first, second] = JSON.parse(op.form!.commands)
  const signal = new AbortController().signal
  let failed = false
  try {
    await send('sample', op, signal, async (_url, opts) => {
      assert.equal(new URLSearchParams(String(opts?.body)).get('commands'), op.form!.commands)
      return Response.json({ sync_status: { [first.uuid]: 'ok', [second.uuid]: { error: 'private' } } })
    })
  } catch (err) {
    failed = true
    assert.match(String(err), /could not apply/)
  }
  assert.equal(failed, true)
})
