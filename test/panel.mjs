import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { operation } from '../src/api.ts'

const today = '2026-12-10'
function sample() {
  const task = (id, content, order_key, project_id = 'p', section_id = 's') => ({
    id,
    content,
    order_key,
    project_id,
    section_id,
    due: { date: today },
    priority: 1,
    labels: [],
  })
  return {
    projects: [
      { id: 'i', name: 'Inbox', inbox_project: true },
      { id: 'p', name: 'Studio', color: 'blue', order_key: 'a0' },
      { id: 'h', name: 'Home', color: 36, order_key: 'a1' },
      { id: 'a', name: 'Travel', color: 'orange', order_key: 'a2' },
    ],
    sections: [
      { id: 's', name: 'In progress', project_id: 'p', order_key: 'a0' },
      { id: 'r', name: 'Review', project_id: 'p', order_key: 'a1' },
      { id: 'z', name: 'Review', project_id: 'p', order_key: 'a2' },
    ],
    tasks: [
      { ...task('one', 'Check the proofs', 'a0'), priority: 4 },
      { ...task('two', 'Send the print files', 'a1'), description: 'Include the cover and spine.' },
      {
        ...task('three', 'Water the herbs', 'a0', 'h', null),
        due: { date: today + 'T08:30:00', string: 'every day at 8:30', is_recurring: true, lang: 'en' },
      },
      { ...task('four', 'Confirm the paper size', 'a2'), due: { date: '2026-12-11' } },
    ],
    labels: [],
  }
}

async function setup(t, locale) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  t.after(() => browser.close())
  const p = await browser.newPage({
    viewport: { width: 348, height: 720 },
    locale,
    timezoneId: 'America/Los_Angeles',
  })
  p.setDefaultTimeout(3000)
  const errors = [],
    writes = []
  p.on('pageerror', (e) => errors.push(e.message))
  t.after(() => assert.deepEqual(errors, []))
  await p.route(/^https?:/, (r) => r.abort())
  await p.clock.setFixedTime(new Date(today + 'T20:00:00Z'))
  // Queue the actual shape of a Todoist response. The mock never parses the text for the panel.
  const creations = []
  const deniedSchedules = new Set()
  const db = sample(),
    keys = new Map([
      ['one', 'a0'],
      ['two', 'a1'],
      ['three', 'a2'],
    ])
  await p.exposeFunction('mock', (data) => {
    const { action, id } = data
    const find = (table, key) => db[table].find((row) => row.id === key)
    if (action === 'status') return { ok: true, value: true }
    if (action === 'dayOrder') return { ok: true, value: [...keys] }
    if (action === 'list') return { ok: true, value: { items: db[data.resource], cursor: null } }
    const op = operation(action, data)
    writes.push(data)
    if (action === 'quick' || action === 'add') {
      const result = creations.shift()
      if (!result) throw new Error('Unexpected task creation')
      if (result.error) return { ok: false, message: result.error }
      const row = { project_id: 'i', labels: [], priority: 1, added_at: today + 'T20:00:00Z', ...result.task }
      if (!result.stale) db.tasks.push(row)
      return { ok: true, value: result.idOnly ? row.id : row }
    }
    if (action === 'close' || action === 'reopen') {
      const task = find('tasks', id)
      if (task.due?.is_recurring) task.due.date = '2026-12-11T08:30:00'
      else task.checked = action === 'close'
    } else if (action === 'edit') {
      const task = find('tasks', id)
      Object.assign(task, op.body)
      if (op.body.due_date) task.due = { date: op.body.due_date }
    } else if (action === 'projectColor') find('projects', id).color = op.body.color
    else if (action === 'project') db.projects.push({ ...op.body, id: 'new' })
    else if (action === 'move') {
      const task = find('tasks', id)
      task.section_id = op.body.section_id || null
      task.project_id = op.body.project_id || find('sections', task.section_id).project_id
    } else if (op.form?.commands) {
      const scheduled = []
      for (const { type, args } of JSON.parse(op.form.commands)) {
        if (action === 'scheduleMany') {
          if (deniedSchedules.has(args.id)) continue
          scheduled.push(args.id)
        }
        if (type === 'user_item_order_update') keys.set(args.item_id, args.order_key)
        else
          Object.assign(
            find(
              { section_update: 'sections', project_update: 'projects', item_update: 'tasks' }[type],
              args.id,
            ),
            args,
          )
      }
      if (action === 'scheduleMany') return { ok: true, value: scheduled }
    } else throw new Error('Unexpected write: ' + action)
    return { ok: true, value: action === 'project' ? 'new' : id }
  })
  await p.addInitScript(() => {
    window.orca = { plugin: { on() {}, request: (_name, data) => window.mock(data) } }
  })
  await p.goto(new URL('../src/panel/index.html', import.meta.url).href)
  const wait = () => p.waitForSelector('#app:not([aria-busy])')
  await wait()
  const screenshot = async (name) => {
    if (process.env.PANEL_SHOTS) await p.screenshot({ path: process.env.PANEL_SHOTS + '/' + name + '.png' })
  }
  const task = (id) => '[data-task="' + id + '"]'
  const project = (id) => '[data-project="' + id + '"]'
  const section = (id) => '[data-section="' + id + '"]'
  const nav = async (id) => {
    await p.click('[data-action=menu]')
    await p.click('[data-action=view][data-id="' + id + '"]')
    await wait()
  }
  const layout = async (value, sort = 'priority') => {
    await p.click('[data-action=settings]')
    await p.selectOption('#layout', value)
    await p.selectOption('#sort', sort)
    await p.click('[data-action=apply]')
    await wait()
  }
  const point = async (sel, ratio = 0.5) => {
    const box = await p.locator(sel).boundingBox()
    return [box.x + box.width / 2, box.y + box.height * ratio]
  }
  const start = async (from) => {
    await p.mouse.move(...(await point(from)))
    await p.mouse.down()
  }
  const over = async (to, ratio = 0.8) => p.mouse.move(...(await point(to, ratio)), { steps: 6 })
  const finish = async () => {
    await p.mouse.up()
    await wait()
  }
  const drag = async (from, to, ratio) => {
    await start(from)
    await over(to, ratio)
    await finish()
  }
  const sequence = () => p.locator('[data-task]').evaluateAll((rows) => rows.map((x) => x.dataset.task))
  return {
    p,
    writes,
    creations,
    deniedSchedules,
    db,
    wait,
    screenshot,
    task,
    project,
    section,
    nav,
    layout,
    start,
    over,
    finish,
    drag,
    sequence,
  }
}

test('priority sorting is the default and both forms append after tasks of the same priority', async (t) => {
  const { p, db, writes, wait, creations, screenshot, sequence } = await setup(t)
  await p.click('[data-action=settings]')
  assert.equal(await p.inputValue('#sort'), 'priority')
  await screenshot('priority-options')
  await p.click('[data-action=back]')
  const item = (id, priority, day, hour) => ({
    id,
    priority,
    content: id,
    project_id: 'i',
    labels: [],
    due: { date: day },
    added_at: today + 'T' + hour + ':00:00Z',
  })
  // A newer task with an earlier due time must remain below its peers.
  db.tasks.push(
    item('Pack bag', 2, today, '11'),
    item('Read draft', 3, today + 'T09:30:00', '13'),
    item('Book taxi', 3, today + 'T18:30:00', '12'),
  )
  await p.click('[data-action=refresh]')
  await wait()
  const first = ['one', 'Book taxi', 'Read draft']
  const rest = ['Pack bag', 'two', 'three']
  assert.deepEqual(await sequence(), [...first, ...rest])
  creations.push({ task: item('Call Lee', 3, today, '17') })
  await p.keyboard.press('c')
  await p.fill('#text', 'Call Lee today P2')
  await p.keyboard.press('Enter')
  await wait()
  assert.deepEqual(await sequence(), [...first, 'Call Lee', ...rest])
  creations.push({ task: item('Send copy', 3, today + 'T07:00:00', '18') })
  await p.keyboard.press('a')
  await p.fill('#name', 'Send copy today at 7am P2')
  await p.keyboard.press('Enter')
  await wait()
  await screenshot('priority-created')
  const expected = [...first, 'Call Lee', 'Send copy', ...rest]
  assert.deepEqual(await sequence(), expected)
  db.tasks.reverse()
  await p.reload()
  await wait()
  assert.deepEqual(await sequence(), expected)
  assert.deepEqual(
    writes.map((x) => x.action),
    ['quick', 'add'],
  )
})

test('priority order persists after a drag, a keyboard move, a new task and a reload', async (t) => {
  const { p, task, writes, wait, creations, sequence, drag, nav, layout } = await setup(t)
  await drag(task('three'), task('two'), 0.2)
  assert.deepEqual(await sequence(), ['one', 'three', 'two'])
  assert.equal(writes[0].kind, 'day')
  await p.focus(task('three') + ' .title')
  await p.keyboard.press('Alt+ArrowDown')
  await wait()
  assert.deepEqual(await sequence(), ['one', 'two', 'three'])
  assert.equal(await focusedTask(p), 'three')
  creations.push({ task: { id: 'fifth', content: 'Renew pass', due: { date: today } } })
  await p.keyboard.press('c')
  await p.fill('#text', 'Renew pass today')
  await p.keyboard.press('Enter')
  await wait()
  assert.deepEqual(await sequence(), ['one', 'two', 'three', 'fifth'])
  await drag(task('fifth'), task('three'), 0.2)
  assert.deepEqual(await sequence(), ['one', 'two', 'fifth', 'three'])
  creations.push({ task: { id: 'sixth', content: 'Check list', due: { date: today } } })
  await p.keyboard.press('q')
  await p.fill('#text', 'Check list today')
  await p.keyboard.press('Enter')
  await wait()
  const expected = ['one', 'two', 'fifth', 'three', 'sixth']
  assert.deepEqual(await sequence(), expected)
  await p.reload()
  await wait()
  assert.deepEqual(await sequence(), expected)
  await nav('upcoming')
  await layout('board')
  assert.deepEqual(await sequence(), [...expected, 'four'])
  assert.deepEqual(
    writes.map((x) => x.action),
    ['position', 'position', 'quick', 'position', 'quick'],
  )
})

test('priority order can move a task past 100 unplaced peers without touching other priorities', async (t) => {
  const { p, db, task, wait, sequence, writes } = await setup(t)
  const ids = Array.from({ length: 104 }, (_, i) => 'new' + i)
  db.tasks.push(...ids.map((id) => ({ ...db.tasks[0], id, priority: 3 })))
  await p.click('[data-action=refresh]')
  await wait()
  await p.focus(task('new103') + ' .title')
  await p.keyboard.press('Alt+ArrowUp')
  await wait()
  const expected = ['one', ...ids.slice(0, -2), 'new103', 'new102', 'two', 'three']
  assert.deepEqual(await sequence(), expected)
  assert.equal(await focusedTask(p), 'new103')
  assert.deepEqual(
    writes.flatMap((w) => [...w.seed, w.id]),
    [...ids.slice(0, -2), 'new103'],
  )
  assert.ok(writes.every((w) => w.kind === 'day' && w.seed.length < 100))
  await p.reload()
  await wait()
  assert.deepEqual(await sequence(), expected)
})

test('a priority boundary blocks dragging and keyboard reordering without changing any tasks', async (t) => {
  const { p, task, start, over, finish, writes, sequence, db } = await setup(t)
  const before = structuredClone(db.tasks)
  await start(task('one'))
  await over(task('three'))
  assert.equal(await p.locator('[data-drop]').count(), 0)
  await finish()
  assert.match(await p.innerText('#notice'), /same priority/)
  await p.focus(task('two') + ' .title')
  await p.keyboard.press('Alt+ArrowUp')
  assert.equal(await focusedTask(p), 'two')
  assert.deepEqual(await sequence(), ['one', 'two', 'three'])
  assert.deepEqual(db.tasks, before)
  assert.equal(writes.length, 0)
})

test('priority order is private in a project and keeps tasks in their sections', async (t) => {
  const { p, nav, task, db, drag, wait, sequence, writes } = await setup(t)
  const before = structuredClone(db.tasks)
  await nav('p:p')
  await drag(task('four'), task('two'), 0.15)
  assert.deepEqual(await sequence(), ['one', 'four', 'two'])
  await p.click('[data-action=refresh]')
  await wait()
  assert.deepEqual(await sequence(), ['one', 'four', 'two'])
  assert.deepEqual(
    writes.map((x) => x.kind),
    ['day'],
  )
  assert.deepEqual(db.tasks, before)
})

test('drag and keyboard reorder Today privately. Escape, a click and a sorted view do not write', async (t) => {
  const { p, writes, wait, screenshot, task, nav, layout, start, over, finish, drag, sequence } =
    await setup(t)
  await layout('list', 'manual')
  await screenshot('today')
  await start(task('one'))
  await over(task('two'))
  assert.equal(await p.getAttribute(task('two'), 'data-drop'), 'below')
  await screenshot('drag')
  await p.keyboard.press('Escape')
  await finish()
  assert.equal(writes.length, 0)
  await p.click(task('two') + ' .title')
  assert.ok(await p.locator('#editor').isVisible())
  await p.keyboard.press('Escape')
  await drag(task('one'), task('three'))
  assert.deepEqual(await sequence(), ['two', 'three', 'one'])
  assert.deepEqual(
    writes.map((x) => x.kind),
    ['day'],
  )
  await p.focus(task('one') + ' .title')
  await p.keyboard.press('Alt+ArrowUp')
  await wait()
  assert.deepEqual(await sequence(), ['two', 'one', 'three'])
  await nav('p:p')
  assert.deepEqual(await sequence(), ['one', 'two', 'four'])
  await layout('list', 'name')
  await drag(task('one'), task('two'))
  assert.equal(writes.length, 2)
})

test('drops into the exact section and project, including empty destinations', async (t) => {
  const { p, writes, screenshot, task, section, nav, start, over, finish, drag, sequence, layout } =
    await setup(t)
  await layout('list', 'manual')
  await nav('p:p')
  await drag(task('two'), task('one'), 0.2)
  assert.deepEqual(await sequence(), ['two', 'one', 'four'])
  await drag(task('one'), section('z'))
  assert.equal(writes.at(-1).section_id, 'z')
  assert.equal(await p.locator('[data-group="s:z"] ' + task('one')).count(), 1)
  await drag(section('z'), section('s'), 0.2)
  assert.equal(writes.at(-1).kind, 'section')
  await start(task('two'))
  await over('header', 0.5)
  await over('[data-to-project="a"]')
  await screenshot('move')
  await finish()
  assert.deepEqual(writes.at(-1), { action: 'move', id: 'two', project_id: 'a', section_id: '' })
  await nav('p:a')
  assert.deepEqual(await sequence(), ['two'])
})

test('shows the palette, cancels without writes and saves only the chosen project color', async (t) => {
  const { p, writes, screenshot, project, drag, wait } = await setup(t)
  await p.evaluate(() => {
    document.documentElement.className = 'dark'
    document.documentElement.style.cssText = '--orca-foreground:#ebebed;--orca-background:#202124;'
  })
  await p.click('[data-action=menu]')
  await screenshot('projects')
  assert.equal(await p.getAttribute(project('p') + ' .nav svg', 'stroke'), '#4180FF')
  assert.equal(await p.getAttribute(project('h') + ' .nav svg', 'stroke'), '#369307')
  await drag(project('p'), project('h'))
  assert.equal(writes.at(-1).kind, 'project')
  await p.click(project('p') + ' [data-action=color]')
  assert.equal(await p.locator('input[name=color]').count(), 20)
  await p.click('input[aria-label="Magenta"]')
  await screenshot('palette')
  await p.keyboard.press('Escape')
  assert.equal(writes.length, 1)
  await p.click(project('p') + ' .nav')
  await p.click('.project-color')
  await p.click('input[aria-label="Grape"]')
  await p.click('#color button[type=submit]')
  await wait()
  assert.deepEqual(writes.at(-1), { action: 'projectColor', id: 'p', color: 42 })
  assert.equal(await p.getAttribute('.project-color svg', 'stroke'), '#692EC2')
  await p.click('[data-action=menu]')
  await p.click('[data-action=project]')
  await p.fill('#name', 'New project')
  await p.click('input[aria-label="Red"]')
  await p.click('#create button[type=submit]')
  await wait()
  assert.equal(writes.at(-1).color, 31)
  assert.equal(await p.getAttribute('.project-color svg', 'stroke'), '#DC4C3E')
})

test('calendar drops retain recurrence and time. The board scrolls horizontally during a drag', async (t) => {
  const { p, writes, screenshot, task, nav, layout, start, over, finish, drag } = await setup(t)
  await layout('calendar')
  await drag(task('three'), '[data-action=day][data-id="2026-12-14"]')
  assert.deepEqual(writes.at(-1).due, {
    date: '2026-12-14T08:30:00',
    string: 'every day at 8:30',
    is_recurring: true,
    lang: 'en',
  })
  await nav('p:p')
  await layout('board')
  assert.ok((await p.locator(task('two')).boundingBox()).x < 100)
  await screenshot('board')
  await start(task('one'))
  const { y } = await p.locator(task('one')).boundingBox()
  await p.mouse.move(330, y + 8, { steps: 5 })
  await p.waitForFunction(() => document.querySelector('[data-section="r"]').getBoundingClientRect().x < 110)
  await over('[data-section="r"]')
  await finish()
  assert.equal(writes.at(-1).section_id, 'r')
  await p.setViewportSize({ width: 252, height: 640 })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('a project drop on a task moves it and places it in the target section', async (t) => {
  const { nav, drag, task, writes, db, sequence, layout } = await setup(t)
  await layout('list', 'manual')
  await nav('all')
  await drag(task('three'), task('two'), 0.25)
  assert.deepEqual(
    writes.map((x) => x.action),
    ['move', 'position'],
  )
  assert.equal(writes[0].section_id, 's')
  assert.equal(writes[1].kind, 'task')
  assert.deepEqual(await sequence(), ['one', 'three', 'two', 'four'])
  assert.equal(db.tasks.find((t) => t.id === 'three').due.is_recurring, true)
})

test('priority order allows an explicit project move and places the task beside its new peer', async (t) => {
  const { nav, drag, task, writes, db, sequence } = await setup(t)
  await nav('all')
  await drag(task('three'), task('two'), 0.2)
  assert.deepEqual(
    writes.map((w) => w.action),
    ['move', 'position'],
  )
  assert.equal(writes[0].section_id, 's')
  assert.equal(writes[1].kind, 'day')
  assert.deepEqual(await sequence(), ['one', 'three', 'two', 'four'])
  assert.equal(db.tasks.find((t) => t.id === 'three').priority, 1)
})

test('a failed daily read blocks reordering, a failed color change keeps the form open', async (t) => {
  const { p, nav, task, drag, writes, wait } = await setup(t)
  await p.evaluate(() => {
    const request = window.orca.plugin.request
    window.orca.plugin.request = (name, data) =>
      ['dayOrder', 'projectColor'].includes(data.action)
        ? Promise.resolve({ ok: false, message: 'Test error' })
        : request(name, data)
  })
  await p.click('[data-action=refresh]')
  await wait()
  assert.ok(await p.getByText(/Order unavailable/).isVisible())
  await drag(task('two'), task('three'))
  assert.equal(writes.length, 0)
  await nav('p:p')
  await p.click('.project-color')
  await p.click('input[aria-label="Orange"]')
  await p.click('#color button[type=submit]')
  await wait()
  assert.equal(await p.textContent('#dialogError'), 'Test error')
  await p.click('[data-action=cancelDialog]')
  assert.equal(await p.getAttribute('.project-color svg', 'stroke'), '#4180FF')
})

test('completion animates just the confirmed card, closes its gap and supports Undo', async (t) => {
  const { p, task, sequence, writes, wait } = await setup(t)
  const card = p.locator(task('two'))
  const next = p.locator(task('three'))
  const before = await next.boundingBox()
  await card.locator('.circle').click()
  await p.waitForSelector('.completing')
  const animations = await card.evaluate((el) =>
    el.getAnimations({ subtree: true }).map((a) => a.animationName),
  )
  assert.ok(animations.includes('card-wash'))
  assert.ok(animations.includes('draw-check'))
  assert.ok(animations.includes('strike-task'))
  assert.equal(await p.locator('.completing').count(), 1)
  await wait()
  assert.deepEqual(await sequence(), ['one', 'three'])
  assert.ok((await next.boundingBox()).y < before.y)
  const preview = next.locator('.circle svg')
  assert.equal(await preview.evaluate((el) => getComputedStyle(el).opacity), '0')
  await next.locator('.circle').hover({ position: { x: 6, y: 8 } })
  assert.equal(await preview.evaluate((el) => getComputedStyle(el).opacity), '1')
  await p.click('[data-action=undo]')
  await wait()
  assert.deepEqual(await sequence(), ['one', 'two', 'three'])
  assert.deepEqual(
    writes.map((x) => x.action),
    ['close', 'reopen'],
  )
})

test('a keyboard completion on the board respects reduced motion and recurring tasks', async (t) => {
  const { p, task, layout, sequence, wait } = await setup(t)
  await p.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await layout('board')
  await p.locator(task('three') + ' .circle').press('Space')
  await p.waitForSelector('.completing')
  const frames = await p
    .locator('.completing')
    .evaluate((el) => el.getAnimations({ subtree: true }).flatMap((a) => a.effect.getKeyframes()))
  assert.deepEqual(
    frames.map((k) => k.opacity),
    ['1', '0'],
  )
  assert.ok(frames.every((k) => !('height' in k || 'transform' in k)))
  await wait()
  assert.deepEqual(await sequence(), ['one', 'two'])
  assert.equal(await p.locator('[data-action=undo]').count(), 0)
})

test('a rejected completion keeps the task, with no success animation or duplicate request', async (t) => {
  const { p, task, wait, sequence } = await setup(t)
  await p.evaluate(() => {
    const request = window.orca.plugin.request
    window.attempts = 0
    window.orca.plugin.request = (_name, data) => {
      if (data.action !== 'close') return request(_name, data)
      window.attempts++
      return new Promise((resolve) => {
        window.fail = () => resolve({ ok: false, message: 'Unable to complete.' })
      })
    }
  })
  const circle = p.locator(task('two') + ' .circle')
  await circle.click()
  assert.equal(await circle.isDisabled(), true)
  assert.equal(await p.locator('.completing').count(), 0)
  await p.evaluate(() => window.fail())
  await wait()
  assert.equal(await p.evaluate(() => window.attempts), 1)
  assert.equal(await p.textContent('#error'), 'Unable to complete.')
  assert.deepEqual(await sequence(), ['one', 'two', 'three'])
  assert.equal(await circle.isEnabled(), true)
  assert.equal(await p.locator('.completing').count(), 0)
})

test('a failed refresh cannot restore a completed task', async (t) => {
  const { p, task, wait, sequence } = await setup(t)
  await p.evaluate(() => {
    const request = window.orca.plugin.request
    window.orca.plugin.request = (name, data) =>
      data.action === 'list' ? Promise.resolve({ ok: false, message: 'Offline' }) : request(name, data)
  })
  await p.locator(task('one') + ' .circle').click()
  await wait()
  assert.deepEqual(await sequence(), ['two', 'three'])
  assert.match(await p.textContent('#notice'), /Refresh/)
})

test('drag preview opens a gap without moving hit areas, then lands while Todoist responds', async (t) => {
  const { p, task, start, over, sequence, wait, writes, layout } = await setup(t)
  await layout('list', 'manual')
  const first = p.locator(task('one'))
  const second = p.locator(task('two'))
  const original = await first.boundingBox()
  const target = await second.boundingBox()
  await p.evaluate(() => {
    const request = window.orca.plugin.request
    window.orca.plugin.request = (name, data) =>
      data.action === 'position'
        ? new Promise((resolve) => {
            window.accept = () => resolve(request(name, data))
          })
        : request(name, data)
  })
  await start(task('one'))
  await over(task('two'))
  const floating = p.locator('.task-float')
  assert.equal(await floating.getAttribute('aria-hidden'), 'true')
  assert.equal(await floating.locator('.title').textContent(), 'Check the proofs')
  assert.equal(await floating.locator('[data-action]').count(), 0)
  assert.deepEqual(await sequence(), ['one', 'two', 'three'])
  assert.equal(writes.length, 0)
  await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
  assert.ok(Math.abs((await second.boundingBox()).y - original.y) < 1)
  assert.ok(Math.abs((await second.locator('..').boundingBox()).y - target.y) < 1)
  assert.equal(await second.getAttribute('data-drop'), 'below')
  await p.mouse.up()
  assert.deepEqual(await sequence(), ['two', 'one', 'three'])
  assert.ok(
    await first.evaluate((el) =>
      el.getAnimations().some((a) => a.effect.getKeyframes().some((k) => k.transform)),
    ),
  )
  await p.evaluate(() => window.accept())
  await wait()
  assert.deepEqual(await sequence(), ['two', 'one', 'three'])
  assert.equal(writes.length, 1)
  assert.equal(await p.locator('.task-float, .lifted, .sending, [data-drop]').count(), 0)
})

test('a canceled board drag restores the original cards without saving', async (t) => {
  const { p, task, layout, start, over, sequence, writes } = await setup(t)
  await layout('board')
  const first = p.locator(task('one'))
  const before = await first.boundingBox()
  await start(task('one'))
  await over(task('three'))
  assert.ok(await p.locator('.task-float.board-card').isVisible())
  await p.keyboard.press('Escape')
  await p.mouse.up()
  await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
  assert.deepEqual(await first.boundingBox(), before)
  assert.equal(await p.locator('.task-float, .lifted, [data-drop], .dragging').count(), 0)
  assert.deepEqual(await sequence(), ['one', 'two', 'three'])
  assert.equal(writes.length, 0)
})

test('a rejected drop restores the server order and leaves no layout offsets', async (t) => {
  const { p, task, drag, sequence } = await setup(t)
  await p.evaluate(() => {
    const request = window.orca.plugin.request
    window.orca.plugin.request = (name, data) =>
      data.action === 'position'
        ? Promise.resolve({ ok: false, message: 'Could not move this task.' })
        : request(name, data)
  })
  const before = await p.locator(task('three')).boundingBox()
  await drag(task('three'), task('two'), 0.15)
  await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
  assert.equal(await p.locator('#notice span').textContent(), 'Could not move this task.')
  assert.deepEqual(await sequence(), ['one', 'two', 'three'])
  assert.deepEqual(await p.locator(task('three')).boundingBox(), before)
})

test('reduced motion keeps sibling cards still and uses only opacity for confirmation', async (t) => {
  const { p, task, start, over, finish, sequence, layout } = await setup(t)
  await layout('list', 'manual')
  await p.emulateMedia({ reducedMotion: 'reduce' })
  const second = p.locator(task('two'))
  const box = await second.boundingBox()
  await start(task('one'))
  await over(task('two'))
  assert.equal(await second.getAttribute('data-drop'), 'below')
  assert.deepEqual(await second.boundingBox(), box)
  assert.equal(await p.locator('.task-float.compact').count(), 1)
  assert.equal(
    await p.evaluate(() =>
      document
        .getAnimations()
        .some((a) => a.effect.getKeyframes().some((k) => k.translate || k.transform || k.scale)),
    ),
    false,
  )
  await finish()
  assert.deepEqual(await sequence(), ['two', 'one', 'three'])
})

const focusedTask = (p) => p.evaluate(() => document.activeElement.closest('[data-task]')?.dataset.task)
test('both Add task buttons preview Quick Add and reveal the saved row on the correct day', async (t) => {
  const { p, writes, creations, wait, screenshot, task, nav } = await setup(t)
  const original = 'Review cover tomorrow at 9am P1'
  creations.push({
    task: { id: 'next', content: 'Review cover', priority: 4, due: { date: '2026-12-11T09:00:00' } },
  })
  await p.click('header [data-action=quick]')
  await p.fill('#text', original)
  const preview = p.locator('#quickPreview')
  assert.match(await preview.innerText(), /tomorrow at 9am/i)
  assert.match(await preview.innerText(), /P1/)
  assert.equal(writes.length, 0)
  await screenshot('quick')
  await p.click('#quick [type=submit]')
  await wait()
  assert.deepEqual(writes, [{ action: 'quick', text: original }])
  assert.equal(await p.innerText('h1'), 'Upcoming')
  assert.equal(await focusedTask(p), 'next')
  assert.equal(await p.innerText(task('next') + ' .title'), 'Review cover')
  assert.ok(await p.isVisible(task('next') + ' .p4'))
  await screenshot('created')
  await nav('today')
  await p.click('button.add[data-action=quick]')
  await p.fill('#text', 'Send proofs 2027-01-14 p2')
  assert.match(await preview.innerText(), /2027-01-14/)
  assert.match(await preview.innerText(), /P2/)
  creations.push({ task: { id: 'later', content: 'Send proofs', priority: 3, due: { date: '2027-01-14' } } })
  await p.keyboard.press('Enter')
  await wait()
  assert.deepEqual(writes[1], { action: 'quick', text: 'Send proofs 2027-01-14 p2' })
  assert.equal(await focusedTask(p), 'later')
  assert.equal(await p.innerText('h1'), 'Upcoming')
  assert.equal(await p.innerText(task('later') + ' .title'), 'Send proofs')
  await p.click('[data-action=refresh]')
  await wait()
  assert.equal(await p.locator(task('later')).count(), 1)
})

test('a new task without a date stays visible in Today, even in a collapsed group', async (t) => {
  const { p, creations, writes, wait, task } = await setup(t)
  await p.click('[data-action=group]')
  creations.push({ task: { id: 'plain', content: 'Read email' } })
  await p.click('button.add[data-action=quick]')
  await p.fill('#text', 'Read email')
  assert.match(await p.innerText('#quickPreview'), /Today/)
  await p.keyboard.press('Enter')
  await wait()
  assert.equal(await p.innerText('h1'), 'Today')
  assert.equal(await focusedTask(p), 'plain')
  assert.deepEqual(writes, [
    { action: 'quick', text: 'Read email' },
    { action: 'edit', id: 'plain', due_date: today },
  ])
  await p.click('[data-action=refresh]')
  await wait()
  assert.equal(await p.locator(task('plain')).count(), 1)
})

test('a new task uses the server response even if a list read would be stale', async (t) => {
  const { p, creations, writes, wait, task } = await setup(t)
  creations.push({ task: { id: 'late', content: 'Read letter', due: { date: today } }, stale: true })
  await p.keyboard.press('q')
  await p.fill('#text', 'Read letter today')
  await p.keyboard.press('Enter')
  await wait()
  assert.equal(await focusedTask(p), 'late')
  assert.equal(await p.locator(task('late')).count(), 1)
  assert.equal(writes.length, 1)
})

test('Quick Add honors the current project, a typed destination, and the selected calendar day', async (t) => {
  const { p, db, nav, creations, wait, writes, layout } = await setup(t)
  db.projects.find((x) => x.id === 'p').name = 'Print Studio'
  await p.click('[data-action=refresh]')
  await wait()
  await nav('p:p')
  await p.click('button.add[data-action=quick]')
  await p.fill('#text', 'Bind book P3')
  assert.match(await p.innerText('#quickPreview'), /Print Studio/)
  creations.push({ task: { id: 'book', project_id: 'p', content: 'Bind book', priority: 2 } })
  await p.keyboard.press('Enter')
  await wait()
  assert.equal(writes[0].text, '#Print\\ Studio Bind book P3')
  assert.equal(await focusedTask(p), 'book')
  await p.keyboard.press('q')
  await p.fill('#text', 'Sweep #Home')
  creations.push({ task: { id: 'sweep', project_id: 'h', content: 'Sweep' } })
  await p.keyboard.press('Enter')
  await wait()
  assert.equal(writes[1].text, 'Sweep #Home')
  assert.equal(await p.innerText('h1').then((s) => s.trim().split('\n').pop()), 'Home')
  assert.equal(await focusedTask(p), 'sweep')
  await nav('upcoming')
  await layout('calendar')
  await p.click('[data-action=day][data-id="2026-12-22"]')
  await p.keyboard.press('q')
  await p.fill('#text', 'Book taxi')
  creations.push({ task: { id: 'taxi', content: 'Book taxi' } })
  await p.keyboard.press('Enter')
  await wait()
  assert.equal(writes.at(-1).due_date, '2026-12-22')
  assert.equal(await focusedTask(p), 'taxi')
  await p.keyboard.press('q')
  await p.fill('#text', 'Catch flight January 12 p4')
  creations.push({ task: { id: 'flight', content: 'Catch flight', due: { date: '2027-01-12' } } })
  await p.keyboard.press('Enter')
  await wait()
  assert.equal(await focusedTask(p), 'flight')
  assert.ok(await p.isVisible('.days .primary[data-id="2027-01-12"]'))
})

test('task input maps date and priority to full form fields only for new tasks', async (t) => {
  const { p, creations, writes, wait, task, screenshot } = await setup(t)
  await p.keyboard.press('q')
  await p.fill('#text', 'Finish cover tomorrow at 4 pm P1')
  await p.click('[data-action=details]')
  assert.equal(await p.inputValue('#due'), 'tomorrow at 4 pm')
  assert.equal(await p.inputValue('#priority'), '4')
  await p.fill('#name', 'Finish cover')
  assert.equal(await p.inputValue('#due'), today)
  assert.equal(await p.inputValue('#priority'), '1')
  await p.fill('#name', 'P2 Finish cover 2027-01-15')
  assert.equal(await p.inputValue('#priority'), '3')
  assert.equal(await p.inputValue('#due'), '2027-01-15')
  await p.selectOption('#project', 'p')
  await p.selectOption('#section', 'r')
  await p.fill('#description', 'Review colors')
  await p.selectOption('#priority', '2')
  assert.equal(await p.inputValue('#name'), 'Finish cover')
  await p.fill('#name', 'Finish cover draft')
  assert.equal(await p.inputValue('#priority'), '2')
  assert.equal(await p.inputValue('#due'), '2027-01-15')
  await p.fill('#name', 'Finish cover')
  creations.push({
    task: {
      id: 'cover',
      content: 'Finish cover',
      project_id: 'p',
      section_id: 'r',
      priority: 2,
      due: { date: '2027-01-15' },
    },
    idOnly: true,
  })
  await screenshot('details')
  await p.click('#editor button[type=submit]')
  await wait()
  assert.equal(await focusedTask(p), 'cover')
  assert.equal(writes[0].content, 'Finish cover')
  assert.equal(writes[0].description, 'Review colors')
  assert.equal(writes[0].priority, 2)
  assert.equal(writes[0].due_date, '2027-01-15')
  assert.equal(writes[0].project_id, 'p')
  assert.equal(writes[0].section_id, 'r')
  await p.click(task('cover') + ' .title')
  await p.fill('#name', 'Literal tomorrow P1')
  assert.equal(await p.inputValue('#priority'), '2')
  assert.equal(await p.inputValue('#due'), '2027-01-15')
})

test('task input previews standalone tokens and leaves URLs, deadlines and descriptions alone', async (t) => {
  const { p, writes, screenshot } = await setup(t, 'en-GB')
  await p.setViewportSize({ width: 240, height: 540 })
  await p.evaluate(() => {
    document.documentElement.classList.add('dark')
    document.documentElement.style.setProperty('--orca-foreground', '#e8e9ec')
    document.documentElement.style.setProperty('--orca-background', '#202124')
  })
  await p.keyboard.press('a')
  for (const [input, date, level] of [
    ['Review on 14/12/2026 p3', '14/12/2026', '2'],
    ['Call Lee Dec 24, 2026 at 16:00 P4', 'Dec 24, 2026 at 16:00', '1'],
    ['Call Lee 24 December 2026 P1', '24 December 2026', '4'],
    ['Call Tom tomorrow P1', 'tomorrow', '4'],
    ['P2 Pay rent next Monday', 'next Monday', '3'],
    ['Test https://example.org/p1/tomorrow P10 #P1 {tomorrow} // tomorrow P1', today, '1'],
    ['Review design every Friday at 5pm !!1', 'every Friday at 5pm', '4'],
  ]) {
    await p.fill('#name', input)
    assert.equal(await p.inputValue('#due'), date)
    assert.equal(await p.inputValue('#priority'), level)
  }
  await p.keyboard.press('Escape')
  await p.keyboard.press('q')
  await p.fill('#text', 'Schedule design review 24 December 2026 at 16:30 P1')
  await screenshot('quick-dark')
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.equal(writes.length, 0)
})

test('Quick Add scrolls to a future card on the board without changing the recurrence from Todoist', async (t) => {
  const { p, creations, layout, writes, task, wait } = await setup(t)
  await layout('board', 'added')
  const text = 'Team lunch every second Tuesday at noon P2'
  creations.push({
    task: {
      id: 'lunch',
      content: 'Team lunch',
      priority: 3,
      due: { date: '2027-02-09T12:00:00', is_recurring: true, string: 'every second Tuesday at noon' },
    },
  })
  await p.click('header [data-action=quick]')
  await p.fill('#text', text)
  await p.keyboard.press('Enter')
  await wait()
  assert.deepEqual(writes, [{ action: 'quick', text }])
  assert.equal(await focusedTask(p), 'lunch')
  await p.waitForFunction(() => {
    const row = document.querySelector('[data-task=lunch]').getBoundingClientRect()
    return (
      row.left >= 0 &&
      row.right <= innerWidth &&
      row.bottom < document.querySelector('#notice').getBoundingClientRect().top
    )
  })
  await p.click(task('lunch') + ' .title')
  assert.equal(await p.inputValue('#due'), 'every second Tuesday at noon')
})

test('a new task in a project with a duplicate name uses the chosen ID and separate fields', async (t) => {
  const { p, db, wait, creations, nav, writes } = await setup(t)
  db.projects.push({ id: 'second', name: 'Studio' })
  await p.click('[data-action=refresh]')
  await wait()
  await nav('p:second')
  await p.click('button.add')
  await p.fill('#name', 'Call Tom on December 21 P1')
  creations.push({
    task: { id: 'call', content: 'Call Tom', project_id: 'second', due: { date: '2026-12-21' }, priority: 4 },
  })
  await p.keyboard.press('Enter')
  await wait()
  assert.equal(writes.length, 1)
  assert.equal(writes[0].project_id, 'second')
  assert.equal(writes[0].due_string, 'December 21')
  assert.equal(writes[0].priority, 4)
  assert.equal(writes[0].content, 'Call Tom')
  assert.equal(await focusedTask(p), 'call')
})

test('Quick Add keeps the draft on rejection and never repeats a successful create after a date failure', async (t) => {
  const { p, writes, creations, wait } = await setup(t)
  await p.keyboard.press('q')
  await p.fill('#text', 'Tomorrow P1')
  await p.keyboard.press('Enter')
  assert.equal(writes.length, 0)
  assert.match(await p.innerText('#error'), /task name/)
  creations.push({ error: 'Check the task details and date format.' })
  await p.fill('#text', 'Check invoice')
  await p.keyboard.press('Enter')
  await wait()
  assert.equal(await p.inputValue('#text'), 'Check invoice')
  assert.match(await p.innerText('#error'), /Check the task/)
  creations.push({ task: { id: 'invoice', content: 'Check invoice' } })
  await p.evaluate(() => {
    const request = orca.plugin.request
    orca.plugin.request = (name, data) =>
      data.action === 'edit' ? { ok: false, message: 'offline' } : request(name, data)
  })
  await p.keyboard.press('Enter')
  await wait()
  assert.equal(writes.length, 2)
  assert.equal(await p.innerText('h1'), 'Inbox')
  assert.equal(await focusedTask(p), 'invoice')
  assert.match(await p.innerText('#notice'), /without a date/)
})

test('C opens Quick Add from a task or the menu and waits for Enter to create the task', async (t) => {
  const { p, creations, writes, wait } = await setup(t)
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('c')
  assert.ok(await p.locator('#quick #text:focus').isVisible())
  await p.keyboard.type('check calendar tomorrow P1')
  assert.equal(await p.inputValue('#text'), 'check calendar tomorrow P1')
  await p.keyboard.press('Escape')
  await p.keyboard.press('m')
  await p.keyboard.press('c')
  assert.equal(await p.inputValue('#text'), '')
  assert.equal(writes.length, 0)
  creations.push({ task: { id: 'call', content: 'Call Lee', due: { date: today } } })
  await p.keyboard.type('Call Lee today')
  await p.keyboard.press('Enter')
  await wait()
  assert.deepEqual(writes, [{ action: 'quick', text: 'Call Lee today' }])
  assert.equal(await focusedTask(p), 'call')
})

test('footer hints follow the view and the full guide preserves task focus', async (t) => {
  const { p, writes, screenshot, start, over, finish, task, nav } = await setup(t)
  const keys = () => p.locator('#shortcut-hints kbd:visible').allTextContents()
  const taskKeys = ['↑↓', 'E', 'S', 'T', '1–4', '?']
  assert.deepEqual(await keys(), taskKeys)
  await p.keyboard.press('ArrowDown')
  await screenshot('hints')
  await p.locator('#shortcut-hints button:visible').click()
  assert.ok(await p.locator('dialog[open]').isVisible())
  const quickAdd = p.locator('dialog .row').filter({ hasText: 'Quick Add' })
  assert.deepEqual(await quickAdd.locator('kbd').allTextContents(), ['C', 'Q'])
  await p.keyboard.press('Escape')
  assert.equal(await focusedTask(p), 'one')
  await p.keyboard.press('m')
  assert.deepEqual(await keys(), ['↑↓', 'Enter', 'Esc'])
  await p.keyboard.press('Escape')
  await p.keyboard.press('/')
  await p.fill('#query', 'print')
  assert.deepEqual(await keys(), ['↓', 'Enter', 'Esc'])
  await p.keyboard.press('ArrowDown')
  assert.deepEqual(await keys(), taskKeys)
  await p.keyboard.press('Enter')
  assert.deepEqual(await keys(), ['Tab', 'Esc'])
  await p.keyboard.press('Escape')
  await p.keyboard.press('q')
  assert.deepEqual(await keys(), ['Enter', 'Esc'])
  await p.keyboard.press('Escape')
  await nav('today')
  const bar = p.locator('#shortcut-hints')
  const before = await bar.boundingBox()
  await start(task('one'))
  await over(task('two'))
  assert.deepEqual(await keys(), ['Esc'])
  assert.deepEqual(await bar.boundingBox(), before)
  await p.keyboard.press('Escape')
  await finish()
  assert.deepEqual(await keys(), taskKeys)
  await nav('p:a')
  assert.deepEqual(await keys(), ['C', '/', '?'])
  assert.equal(writes.length, 0)
})

test('footer hints fit the sidebar and leave the last task, Add task and Undo visible', async (t) => {
  const { p, db, wait, screenshot } = await setup(t)
  // Use a non-recurring P4 task for the last row so completion offers Undo.
  db.tasks.push(...Array.from({ length: 24 }, (_, i) => ({ ...db.tasks[0], priority: 1, id: 'extra' + i })))
  await p.click('[data-action=refresh]')
  await wait()
  const bar = p.locator('#shortcut-hints')
  for (const width of [220, 260, 311, 348, 460, 650]) {
    await p.setViewportSize({ width, height: 495 })
    await p.waitForFunction(
      () =>
        parseFloat(document.documentElement.style.getPropertyValue('--hint-height')) ===
        document.querySelector('#shortcut-hints').offsetHeight,
    )
    await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const box = await bar.boundingBox()
    assert.equal(box.y + box.height, 495)
    assert.ok(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth), 'hints overflow at ' + width)
    const add = await p.locator('button.add[data-action=quick]').boundingBox()
    assert.ok(add.y + add.height <= box.y)
    if ([220, 348, 650].includes(width)) await screenshot('hints-' + width)
  }
  await p.setViewportSize({ width: 348, height: 495 })
  await p.evaluate(() => window.scrollTo(0, 0))
  await p.keyboard.press('ArrowUp')
  const last = await p.locator('[data-task]:has(.title:focus)').boundingBox()
  assert.ok(last.y > 0 && last.y + last.height <= (await bar.boundingBox()).y)
  await p.keyboard.press('e')
  await wait()
  await p.waitForSelector('#notice [data-action=undo]')
  const notice = await p.locator('#notice').boundingBox()
  assert.ok(notice.y + notice.height <= (await bar.boundingBox()).y)
  await p.evaluate(() => {
    document.documentElement.classList.add('dark')
    document.documentElement.style.setProperty('--orca-foreground', '#e8e9ec')
    document.documentElement.style.setProperty('--orca-background', '#202124')
  })
  await screenshot('hints-undo')
})

test('arrow navigation, shortcut guide and task details restore focus without a write', async (t) => {
  const { p, writes, screenshot } = await setup(t)
  await p.keyboard.press('e')
  await p.keyboard.press('s')
  await p.keyboard.press('3')
  await p.keyboard.press('ArrowDown')
  assert.equal(await focusedTask(p), 'one')
  await p.keyboard.press('j')
  assert.equal(await focusedTask(p), 'two')
  await screenshot('focused')
  await p.keyboard.press('Shift+/')
  assert.ok(await p.locator('dialog[open]').isVisible())
  await screenshot('shortcuts')
  await p.keyboard.press('e')
  await p.keyboard.press('Escape')
  assert.equal(await focusedTask(p), 'two')
  await p.keyboard.press('Enter')
  assert.ok(await p.locator('#editor').isVisible())
  await p.keyboard.press('Escape')
  assert.equal(await focusedTask(p), 'two')
  await p.keyboard.press('ArrowUp')
  assert.equal(await focusedTask(p), 'one')
  await p.keyboard.press('k')
  assert.equal(await focusedTask(p), 'one')
  assert.equal(writes.length, 0)
})

test('number keys and the priority menu change only the chosen task and follow it through sorting', async (t) => {
  const { p, layout, wait, writes, task, screenshot } = await setup(t)
  await layout('list', 'priority')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('ArrowDown')
  const id = await focusedTask(p)
  for (const n of [1, 2, 3, 4]) {
    await p.keyboard.press(String(n))
    await wait()
    assert.deepEqual(writes.at(-1), { action: 'edit', id, priority: 5 - n })
    assert.equal(await focusedTask(p), id)
    assert.ok(await p.locator(task(id) + ' .circle.p' + (5 - n)).isVisible())
  }
  await p.keyboard.press('y')
  await screenshot('priorities')
  assert.equal(await p.getAttribute('dialog :focus', 'data-pick'), '4')
  await p.keyboard.press('ArrowUp')
  await p.keyboard.press('Enter')
  await wait()
  assert.deepEqual(writes.at(-1), { action: 'edit', id, priority: 2 })
  assert.equal(await focusedTask(p), id)
})

const moveToday = '[data-action=moveToday]'
const confirmToday = '#overdue [type=submit]'

test('Move to today works from a collapsed group and preserves local times, recurrence and deadlines', async (t) => {
  const { p, db, wait, writes, screenshot, task } = await setup(t)
  assert.equal(await p.locator(moveToday).count(), 0)
  db.tasks[0].due = { date: '2026-12-05' }
  db.tasks[0].deadline = { date: '2026-12-20' }
  // This is December 9 at 11 pm in Los Angeles.
  db.tasks[1].due = { date: '2026-12-10T07:00:00Z', timezone: 'America/Los_Angeles' }
  db.tasks[2].due.date = '2026-12-09T08:30:00'
  const recurring = { ...db.tasks[2].due, date: today + 'T08:30:00' }
  db.tasks.push(
    { ...db.tasks[0], id: 'earlier', due: { date: today + 'T07:00:00' } },
    { ...db.tasks[0], id: 'undated', due: null },
    { ...db.tasks[0], id: 'done', checked: true },
    { ...db.tasks[0], id: 'deleted', is_deleted: true },
  )
  await p.click('[data-action=refresh]')
  await wait()
  await p.click('[data-action=dismiss]')
  await screenshot('overdue')
  await p.click('[data-group=overdue] [data-action=group]')
  await p.click('[data-group="d:' + today + '"] [data-action=group]')
  await p.click(moveToday)
  assert.equal(await p.textContent('#overdueTitle'), 'Move 3 overdue tasks to today?')
  await screenshot('confirm-overdue')
  await p.keyboard.press('Escape')
  await p.click(moveToday)
  await p.click('#overdue [data-action=cancelDialog]')
  assert.equal(writes.length, 0)
  await p.click(moveToday)
  await p.click(confirmToday)
  await wait()
  assert.deepEqual(writes, [
    {
      action: 'scheduleMany',
      tasks: [
        { id: 'one', due: { date: today } },
        { id: 'two', due: { date: '2026-12-11T07:00:00Z', timezone: 'America/Los_Angeles' } },
        { id: 'three', due: recurring },
      ],
    },
  ])
  assert.equal(await p.locator(moveToday).count(), 0)
  assert.equal(await p.locator('[data-group="d:' + today + '"] [data-task]').count(), 4)
  assert.equal(db.tasks[0].deadline.date, '2026-12-20')
  assert.ok(await p.locator(task('one') + ' .circle.p4').isVisible())
  assert.match(await p.innerText('#notice'), /Moved 3 tasks to today/)
})

test('Upcoming board rechecks the confirmed tasks and skips changes from another client', async (t) => {
  const { p, db, wait, writes, nav, layout, screenshot } = await setup(t)
  for (const task of db.tasks.slice(0, 3)) task.due.date = '2026-12-07'
  await p.click('[data-action=refresh]')
  await wait()
  await nav('upcoming')
  await layout('board')
  await p.setViewportSize({ width: 240, height: 620 })
  await p.click('[data-action=dismiss]')
  await screenshot('overdue-board')
  await p.click(moveToday)
  db.tasks[0].checked = true
  db.tasks[1].due.date = '2026-12-17'
  db.tasks[2].due.date = '2026-12-08T14:00:00'
  db.tasks[3].due.date = '2026-12-09'
  await p.click(confirmToday)
  await wait()
  assert.deepEqual(writes, [
    {
      action: 'scheduleMany',
      tasks: [{ id: 'three', due: { ...db.tasks[2].due, date: today + 'T14:00:00' } }],
    },
  ])
  assert.equal(await p.locator('[data-group=overdue] [data-task=four]').count(), 1)
  await p.click(moveToday)
  assert.equal(await p.textContent('#overdueTitle'), 'Move 1 overdue task to today?')
  db.tasks[3].due = null
  await p.click(confirmToday)
  await wait()
  assert.equal(writes.length, 1)
  assert.equal(await p.locator(moveToday).count(), 0)
})

test('bulk rescheduling splits large groups and leaves failed tasks available for retry', async (t) => {
  const { p, db, wait, writes, deniedSchedules } = await setup(t)
  for (let i = 0; i < 101; i++) db.tasks.push({ ...db.tasks[0], id: 'old' + i, due: { date: '2026-12-01' } })
  deniedSchedules.add('old1')
  await p.click('[data-action=refresh]')
  await wait()
  await p.click(moveToday)
  await p.click(confirmToday)
  await wait()
  assert.deepEqual(
    writes.map((w) => w.tasks.length),
    [100, 1],
  )
  assert.equal(await p.locator('[data-group=overdue] [data-task]').count(), 1)
  assert.match(await p.innerText('#notice'), /Moved 100 of 101/)
  deniedSchedules.clear()
  await p.click(moveToday)
  await p.click(confirmToday)
  await wait()
  assert.deepEqual(writes[2].tasks, [{ id: 'old1', due: { date: today } }])
  assert.equal(await p.locator(moveToday).count(), 0)
})

test('a failed recheck or a change of day cannot move tasks', async (t) => {
  const { p, db, wait, writes } = await setup(t)
  db.tasks[0].due.date = '2026-12-08'
  await p.click('[data-action=refresh]')
  await wait()
  await p.click(moveToday)
  await p.evaluate(() => {
    const request = window.orca.plugin.request
    window.orca.plugin.request = (name, data) => {
      window.orca.plugin.request = request
      return { ok: false, message: 'Cannot read tasks.' }
    }
  })
  await p.click(confirmToday)
  await wait()
  assert.equal(await p.innerText('#dialogError'), 'Cannot read tasks.')
  await p.clock.setFixedTime(new Date('2026-12-11T10:00:00Z'))
  await p.click(confirmToday)
  await wait()
  assert.match(await p.innerText('#notice'), /date changed/)
  assert.equal(writes.length, 0)
})

test('a lost response refreshes the overdue group without repeating the write', async (t) => {
  const { p, db, wait, writes } = await setup(t)
  db.tasks[0].due.date = '2026-12-08'
  await p.click('[data-action=refresh]')
  await wait()
  await p.click(moveToday)
  await p.evaluate(() => {
    const request = window.orca.plugin.request
    window.orca.plugin.request = async (name, data) => {
      const reply = await request(name, data)
      return data.action === 'scheduleMany' ? { ok: false, message: 'Lost connection.' } : reply
    }
  })
  await p.click(confirmToday)
  await wait()
  assert.equal(writes.length, 1)
  assert.match(await p.innerText('#notice'), /Lost connection/)
  assert.equal(await p.locator(moveToday).count(), 0)
})

test('S snoozes until local tomorrow and E completes only the next task', async (t) => {
  const { p, wait, writes, sequence } = await setup(t)
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('s')
  await wait()
  assert.deepEqual(writes[0], { action: 'schedule', id: 'one', due: { date: '2026-12-11' } })
  assert.equal(await focusedTask(p), 'two')
  await p.keyboard.press('e')
  await wait()
  assert.deepEqual(writes[1], { action: 'close', id: 'two' })
  assert.deepEqual(await sequence(), ['three'])
  assert.equal(await focusedTask(p), 'three')
  assert.ok(await p.locator('[data-action=undo]').isVisible())
  await p.keyboard.press('s')
  await wait()
  assert.deepEqual(writes[2].due, {
    date: '2026-12-11T08:30:00',
    string: 'every day at 8:30',
    lang: 'en',
    is_recurring: true,
  })
  assert.deepEqual(await sequence(), [])
})

test('T supports a custom date and time, shortcuts for presets and cancellation', async (t) => {
  const { p, wait, writes, screenshot } = await setup(t)
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('t')
  await screenshot('snooze')
  await p.keyboard.press('Escape')
  assert.equal(await focusedTask(p), 'one')
  assert.equal(writes.length, 0)
  await p.keyboard.press('t')
  await p.keyboard.press('h')
  await wait()
  assert.deepEqual(writes[0], { action: 'schedule', id: 'one', due: { date: '2026-12-10T13:00:00' } })
  assert.equal(await focusedTask(p), 'two')
  await p.keyboard.press('t')
  await p.keyboard.press('d')
  assert.equal(await p.evaluate(() => document.activeElement.id), 'snoozeDate')
  await p.fill('#snoozeDate', '2026-12-18')
  await p.fill('#snoozeTime', '16:45')
  await p.keyboard.press('Enter')
  await wait()
  assert.deepEqual(writes[1], { action: 'schedule', id: 'two', due: { date: '2026-12-18T16:45:00' } })
  await p.keyboard.press('t')
  await p.keyboard.press('w')
  await wait()
  assert.equal(writes[2].due.date, '2026-12-17T08:30:00')
  assert.equal(writes[2].due.is_recurring, true)
})

test('board arrows move across dates and skip empty columns without moving tasks', async (t) => {
  const { p, nav, layout, writes } = await setup(t)
  await nav('upcoming')
  await layout('board')
  await p.keyboard.press('ArrowDown')
  assert.equal(await focusedTask(p), 'one')
  await p.keyboard.press('ArrowRight')
  assert.equal(await focusedTask(p), 'four')
  await p.keyboard.press('ArrowLeft')
  assert.equal(await focusedTask(p), 'one')
  await p.keyboard.press('ArrowDown')
  assert.equal(await focusedTask(p), 'two')
  assert.equal(writes.length, 0)
})

test('shortcuts do not run while typing, using modifiers or holding a key', async (t) => {
  const { p, writes, task } = await setup(t)
  await p.keyboard.press('ArrowDown')
  for (const key of ['e', 's', '1', 't', 'y', 'c']) {
    await p.dispatchEvent(task('one') + ' .title', 'keydown', { key, repeat: true })
    await p.dispatchEvent(task('one') + ' .title', 'keydown', { key, metaKey: true })
  }
  await p.dispatchEvent(task('one') + ' .title', 'keydown', { key: 'c', ctrlKey: true })
  assert.equal(await focusedTask(p), 'one')
  await p.keyboard.press('/')
  await p.keyboard.type('cste12y')
  assert.equal(await p.inputValue('#query'), 'cste12y')
  await p.fill('#query', 'print')
  await p.keyboard.press('ArrowDown')
  assert.equal(await focusedTask(p), 'two')
  await p.keyboard.press('Enter')
  await p.focus('#name')
  await p.keyboard.type('est4y')
  assert.equal(await p.locator('dialog[open]').count(), 0)
  assert.equal(writes.length, 0)
})

test('a narrow sidebar accepts a custom date and time entirely from the keyboard', async (t) => {
  const { p, wait, writes, screenshot } = await setup(t, 'en-GB')
  await p.setViewportSize({ width: 240, height: 565 })
  await p.evaluate(() => {
    document.documentElement.classList.add('dark')
    document.documentElement.style.cssText = '--orca-foreground:#e8e9ec;--orca-background:#202124;'
  })
  for (const key of ['ArrowDown', 'ArrowDown', 't', 'd', 'ArrowUp', 't']) await p.keyboard.press(key)
  await p.keyboard.type('1645')
  await screenshot('time240')
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await p.keyboard.press('Enter')
  await wait()
  assert.deepEqual(writes, [{ action: 'schedule', id: 'two', due: { date: '2026-12-11T16:45:00' } }])
  assert.equal(await focusedTask(p), 'three')
})

test('undo restores the completed task and failed changes keep the original focus', async (t) => {
  const { p, wait, writes, task } = await setup(t)
  await p.keyboard.press('j')
  await p.keyboard.press('e')
  await wait()
  await p.keyboard.press('Meta+z')
  await wait()
  assert.equal(await focusedTask(p), 'one')
  assert.deepEqual(
    writes.map((w) => w.action),
    ['close', 'reopen'],
  )
  await p.evaluate(() => {
    const request = window.orca.plugin.request
    window.orca.plugin.request = (name, data) =>
      ['edit', 'schedule'].includes(data.action)
        ? Promise.resolve({ ok: false, message: 'Settings unchanged.' })
        : request(name, data)
  })
  for (const key of ['s', '2']) {
    await p.keyboard.press(key)
    await wait()
    assert.equal(await focusedTask(p), 'one')
    assert.equal(await p.textContent('#error'), 'Settings unchanged.')
    assert.ok(await p.locator(task('one') + ' .circle.p4').isVisible())
  }
})
