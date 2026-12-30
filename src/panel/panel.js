;(() => {
  'use strict'
  const root = document.getElementById('app')
  const notice = document.getElementById('notice')
  const $ = (id) => document.getElementById(id)
  const esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    )
  const button = (action, label, extra = '', id = '') =>
    `<button type="button" class="${extra}" data-action="${action}" data-id="${esc(id)}">${label}</button>`
  const tool = (action, image, label, extra = '', id = '') =>
    `<button type="button" class="icon ${extra}" data-action="${action}" data-id="${esc(id)}" title="${esc(label)}" aria-label="${esc(label)}">${icon(image)}</button>`
  const iso = (date) =>
    [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    ].join('-')
  const now = () => iso(new Date())
  const dateAt = (day) => new Date(day + 'T12:00:00')
  const shift = (day, delta) => {
    const date = dateAt(day)
    date.setDate(date.getDate() + delta)
    return iso(date)
  }
  const displayDate = (day) =>
    dateAt(day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  const due = (task) => task.due?.datetime || task.due?.date || ''
  const dayOf = (task) => {
    const value = due(task)
    return value.includes('T') ? iso(new Date(value)) : value
  }
  function dateLabel(task) {
    const day = dayOf(task)
    const name = day === now() ? 'Today' : day === shift(now(), 1) ? 'Tomorrow' : displayDate(day)
    const time = due(task).includes('T')
      ? ' ' + new Date(due(task)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : ''
    return name + time
  }
  const find = (items, id) => items.find((x) => x.id === id)
  const project = (id) => find(db.projects, id)
  const inbox = () => db.projects.find((p) => p.inbox_project || p.is_inbox_project)
  const initialData = () => ({ tasks: [], projects: [], sections: [], labels: [] })
  let db = initialData()
  let dayKeys = null
  const daily = () => view === 'today' || view === 'upcoming'
  const isActive = (task) => !task.checked && !task.is_deleted
  const isOverdue = (task, today) => {
    const day = dayOf(task)
    return day && day < today
  }
  const grip = `<span class="grip" aria-hidden="true">${icon('grip', 17)}</span>`

  // Keys use ASCII order. Alphabetical collation puts some keys in the wrong position.
  const byKey = (a, b) => (a === b || (!a && !b) ? 0 : !a ? 1 : !b ? -1 : a < b ? -1 : 1)
  const byPosition = (a, b) =>
    byKey(a.order_key, b.order_key) ||
    (a.child_order ?? a.section_order ?? 0) - (b.child_order ?? b.section_order ?? 0)
  const byDay = (a, b) =>
    byKey(dayKeys?.get(a.id), dayKeys?.get(b.id)) ||
    (a.day_order ?? -1) - (b.day_order ?? -1) ||
    due(a).localeCompare(due(b))
  // Keep sub-tasks under their parents. Siblings in different sections can have the same key.
  function treeOrder(items) {
    const children = new Map(),
      result = [],
      seen = new Set()
    for (const item of items) {
      if (!children.has(item.parent_id)) children.set(item.parent_id, [])
      children.get(item.parent_id).push(item)
    }
    function visit(item) {
      if (seen.has(item.id)) return
      seen.add(item.id)
      result.push(item)
      children.get(item.id)?.forEach(visit)
    }
    for (const item of items) if (!item.parent_id) visit(item)
    items.forEach(visit)
    return result
  }
  let view = 'today',
    page = 'list',
    selected = '',
    layout = 'list',
    sort = 'priority'
  let query = '',
    filtered = null,
    completed = [],
    date = now(),
    month = now().slice(0, 7)
  let busy = false,
    connected = false,
    epoch = 0,
    lastSync = 0,
    timer,
    undo,
    editorCursor,
    editId,
    editParent,
    commentList = 0
  let adding = false,
    collapsed = new Set(),
    returnScroll = 0
  const info = {
    today: ['Today', 'today'],
    inbox: ['Inbox', 'inbox'],
    upcoming: ['Upcoming', 'calendar'],
    search: ['Search', 'search'],
    all: ['All tasks', 'list'],
    completed: ['Completed', 'done'],
  }

  async function call(action, fields = {}) {
    const result = await orca.plugin.request('todoist', { ...fields, action })
    if (!result.ok) throw new Error(result.message)
    return result.value
  }
  async function collect(resource, params = {}) {
    const items = []
    let cursor = null
    const seen = new Set()
    do {
      const result = await call('list', { resource, ...params, cursor })
      items.push(...result.items)
      cursor = result.cursor
      if (seen.has(cursor)) throw new Error('Refresh to load the complete list.')
      seen.add(cursor)
    } while (cursor)
    return items
  }
  async function refresh() {
    const version = ++epoch
    const resources = Object.keys(db)
    const [responses, positions] = await Promise.all([
      Promise.all(resources.map((r) => collect(r))),
      call('dayOrder').catch(() => null),
    ])
    const history =
      view === 'completed'
        ? await collect('tasks/completed/by_completion_date', {
            since: new Date(Date.now() - 7 * 86400000).toISOString(),
            until: new Date().toISOString(),
          })
        : []
    const matches = view === 'search' && filtered && query ? await collect('tasks/filter', { query }) : null
    if (version !== epoch) return
    db = Object.fromEntries(resources.map((r, i) => [r, responses[i]]))
    db.tasks = db.tasks.filter(isActive)
    dayKeys = positions ? new Map(positions) : null
    db.projects = treeOrder([
      ...db.projects.filter((p) => !p.workspace_id).sort(byPosition),
      ...db.projects.filter((p) => p.workspace_id),
    ])
    db.sections.sort(byPosition)
    completed = history
    filtered = matches
    lastSync = Date.now()
  }
  function dismiss() {
    clearTimeout(timer)
    notice.hidden = true
    notice.replaceChildren()
    undo = null
  }
  function message(text, reverse = null) {
    dismiss()
    undo = reverse
    notice.hidden = false
    notice.innerHTML =
      `<span>${esc(text)}</span>` + (reverse ? button('undo', 'Undo') : tool('dismiss', 'close', 'Dismiss'))
    timer = setTimeout(dismiss, reverse ? 8500 : 6000)
  }
  function errorText(err) {
    const text = err?.message || 'Cannot reach Todoist. Refresh the panel.'
    if ($('dialogError') || $('error')) ($('dialogError') || $('error')).textContent = text
    else message(text)
  }
  async function run(fn) {
    if (busy) return
    busy = true
    const form = root.querySelector('form')
    const submit = form?.querySelector('button[type=submit]')
    root.setAttribute('aria-busy', 'true')
    if ($('dialogError') || $('error')) ($('dialogError') || $('error')).textContent = ''
    if (submit) submit.disabled = true
    try {
      await fn()
    } catch (err) {
      errorText(err)
    } finally {
      if (submit) submit.disabled = false
      busy = false
      root.removeAttribute('aria-busy')
    }
  }
  const errorBox = '<div role="alert" id="error"></div>'
  function login() {
    epoch++
    connected = false
    dayKeys = null
    page = 'login'
    view = 'today'
    db = initialData()
    filtered = null
    completed = []
    query = ''
    adding = false
    dismiss()
    root.innerHTML = `<section class="login">
    <div class="logo"><svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
      <path d="M0 9l9 5 19-10 M0 16l9 5 19-10 M0 23l9 5 19-10" fill="none" stroke="white" stroke-width="2.6" stroke-linejoin="round"/></svg></div>
    <h1>Connect Todoist</h1>
    <p>Use your personal API token to see and manage your tasks in this sidebar.</p>
    <form class="form" id="connect">
      <label for="token">API token</label>
      <input id="token" type="password" required autocomplete="off" spellcheck="false" placeholder="Paste your token">
      ${errorBox}
      <button class="primary" type="submit">Connect</button>
    </form>
    ${button('tokenHelp', 'Find my API token ' + icon('link', 14), 'plain')}
    <p class="row hint">${icon('lock', 15)}<span>Orca encrypts your token on this Mac. The plugin sends it only to Todoist.</span></p>
  </section>`
  }
  async function load() {
    connected = true
    page = 'loading'
    root.innerHTML = '<div class="loading" role="status">Loading your tasks…</div>'
    try {
      await refresh()
    } catch (e) {
      root.innerHTML = `<h1>Todoist</h1>${errorBox}<div class="actions">${button('disconnect', 'Disconnect')}${button('retry', 'Try again', 'primary')}</div>`
      throw e
    }
    if (connected) render()
  }
  function nav(key, label, image, count = '') {
    return button(
      'view',
      (key.startsWith('p:') ? projectMark(project(key.slice(2))) : icon(image)) +
        `<span class="name">${esc(label)}</span><small>${count || ''}</small>`,
      'nav' + (key === view ? ' current' : ''),
      key,
    )
  }
  function menu() {
    page = 'menu'
    const group = (title, action) =>
      `<div class="row nav-group"><h2>${title}</h2>${tool(action, 'plus', 'Add ' + action, 'push')}</div>`
    const counts = {
      today: db.tasks.filter((t) => dayOf(t) && dayOf(t) <= now()).length,
      inbox: db.tasks.filter((t) => t.project_id === inbox()?.id).length,
    }
    root.innerHTML = `<header><strong>Todoist</strong>${tool('back', 'close', 'Close menu', 'push')}</header>
    ${button('quick', icon('plus') + 'Add task', 'nav red')}
    ${['search', 'inbox', 'today', 'upcoming', 'all', 'completed'].map((k) => nav(k, ...info[k], counts[k])).join('')}
    ${group('My Projects', 'project')}
    ${db.projects
      .filter((p) => p !== inbox())
      .map(
        (
          p,
        ) => `<div class="project-entry row ${p.parent_id ? 'nested' : ''}" ${p.workspace_id ? '' : `data-project="${esc(p.id)}"`}>
      ${p.workspace_id ? '' : grip}
      ${nav('p:' + p.id, p.name, 'hash', db.tasks.filter((t) => t.project_id === p.id).length)}
      ${tool('color', 'more', 'Change color for ' + p.name, '', p.id)}</div>`,
      )
      .join('')}
    ${group('Labels', 'label')}
    ${db.labels.map((l) => nav('l:' + l.id, l.name, 'label')).join('')}
    <div class="sep">${button('settings', icon('settings') + 'Settings', 'nav')}</div>`
    window.scrollTo(0, 0)
  }
  function showDialog(titleId, html) {
    const dialog = document.createElement('dialog')
    dialog.setAttribute('aria-labelledby', titleId)
    dialog.innerHTML = html
    // The dialog lives in the same panel. Native focus management also handles Esc.
    dialog.querySelector('#error').id = 'dialogError'
    dialog.oncancel = (e) => {
      if (busy) e.preventDefault()
    }
    root.append(dialog)
    dialog.onclose = () => dialog.remove()
    dialog.showModal()
  }
  function changeColor(p) {
    showDialog(
      'projectName',
      `<form class="form" id="color" data-id="${esc(p.id)}">
      <h2 class="row" id="projectName">${projectMark(p)} ${esc(p.name)}</h2>${palette(p)}
      ${errorBox}<div class="actions">${button('cancelDialog', 'Cancel', 'secondary')}${submit('Save')}</div></form>`,
    )
  }
  function settings() {
    page = 'settings'
    root.innerHTML = `<header>${tool('back', 'back', 'Back')}<strong>View options</strong></header>
  <div class="form"><label for="layout">Layout</label><select id="layout">
    ${options(
      [
        ['list', 'List'],
        ['board', 'Board'],
        ['calendar', 'Calendar'],
      ],
      layout,
    )}</select>
    <label for="sort">Sort by</label><select id="sort">
    ${options(
      [
        ['priority', 'Priority (default)'],
        ['manual', 'Manual'],
        ['date', 'Date'],
        ['name', 'Name'],
        ['added', 'Date added'],
      ],
      sort,
    )}</select>
    <div class="actions">${button('apply', 'Apply', 'primary')}</div></div>
    <div class="sep">${button('refresh', icon('refresh') + 'Sync now', 'nav')}
    ${button('disconnect', icon('logout') + 'Disconnect Todoist', 'nav danger')}</div>
    <p class="muted">Disconnecting removes the token from this Mac. Your tasks stay in Todoist.</p>${errorBox}`
  }
  const projectId = () => (view === 'inbox' ? inbox()?.id : view.startsWith('p:') ? selected : null)
  function tasksInView() {
    const tasks = db.tasks
    if (view === 'today') return tasks.filter((t) => dayOf(t) && dayOf(t) <= now())
    if (view === 'upcoming') return tasks.filter((t) => dayOf(t))
    if (view === 'completed') return completed
    if (view === 'search') {
      const lower = query.trim().toLowerCase()
      return (
        filtered ??
        (lower
          ? tasks.filter((t) =>
              [t.content, t.description, project(t.project_id)?.name, ...t.labels].some((x) =>
                x?.toLowerCase().includes(lower),
              ),
            )
          : [])
      )
    }
    if (projectId()) return tasks.filter((t) => t.project_id === projectId())
    if (view.startsWith('l:')) return tasks.filter((t) => t.labels.includes(find(db.labels, selected)?.name))
    return view === 'all' ? tasks : []
  }
  function sortTasks(tasks) {
    const byDate = (a, b) => (due(a) || 'z').localeCompare(due(b) || 'z')
    // The private order is shared across views. New tasks have no position, so
    // they follow the positioned tasks in creation order, regardless of due time.
    const byPriority = (a, b) =>
      b.priority - a.priority ||
      byKey(dayKeys?.get(a.id), dayKeys?.get(b.id)) ||
      (Date.parse(a.added_at) || 0) - (Date.parse(b.added_at) || 0)
    const orders = {
      date: byDate,
      priority: byPriority,
      name: (a, b) => a.content.localeCompare(b.content),
      added: (a, b) => (b.added_at || '').localeCompare(a.added_at || ''),
    }
    const order =
      orders[sort] ||
      (daily()
        ? byDay
        : view === 'completed'
          ? (a, b) => b.completed_at.localeCompare(a.completed_at)
          : byPosition)
    return tasks.slice().sort(order)
  }
  function taskRow(t) {
    const done = view === 'completed'
    const day = dayOf(t)
    const badges = []
    const badge = (image, text, cls = '') => `<span class="${cls}">${icon(image, 13)}${esc(text)}</span>`
    if (done) badges.push(badge('done', new Date(t.completed_at).toLocaleDateString()))
    if (t.parent_id) badges.push(badge('sub', find(db.tasks, t.parent_id)?.content || 'Sub-task'))
    if (day && !done)
      badges.push(
        badge(
          t.due?.is_recurring ? 'repeat' : 'calendar',
          dateLabel(t),
          day < now() ? 'overdue' : day === now() ? 'today' : '',
        ),
      )
    if (t.deadline?.date) badges.push(badge('flag', displayDate(t.deadline.date)))
    if (t.note_count) badges.push(badge('comment', t.note_count))
    for (const l of t.labels || []) badges.push(badge('label', l))
    if (!projectId() && project(t.project_id))
      badges.push(
        `<span class="project">${esc(project(t.project_id).name)} ${projectMark(project(t.project_id), 14)}</span>`,
      )
    const draggable = !done && page === 'list'
    return `<article class="task ${done ? 'done' : ''}" ${draggable ? `data-task="${esc(t.id)}"` : ''}>
    ${draggable ? grip : ''}
    <button type="button" class="circle p${Number(t.priority)}" data-action="${done ? 'reopen' : 'close'}" data-id="${esc(t.id)}" aria-label="${done ? 'Reopen' : 'Complete'} ${esc(t.content)}"><span>${icon('check', 14)}</span></button>
    <div class="task-body">${done ? `<span class="title">${esc(t.content)}</span>` : button('edit', '<span>' + esc(t.content) + '</span>', 'title', t.id)}
    ${t.description ? `<div class="description muted">${esc(t.description)}</div>` : ''}
    ${badges.length ? `<div class="meta">${badges.join('')}</div>` : ''}</div></article>`
  }
  function calendar(tasks) {
    const start = dateAt(month + '-01')
    const first = shift(iso(start), -((start.getDay() + 6) % 7))
    const dates = new Set(tasks.map(dayOf))
    const days = Array.from({ length: 42 }, (_, i) => {
      const key = shift(first, i)
      if (!key.startsWith(month)) return '<span></span>'
      return button(
        'day',
        String(Number(key.slice(8))) + (dates.has(key) ? '<i></i>' : ''),
        key === date ? 'primary' : key === now() ? 'red' : '',
        key,
      )
    })
    return `<div class="row calendar-nav"><h2>${start.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>${tool('prev', 'back', 'Previous month', 'push')}${button('reset', 'Today')}${tool('next', 'right', 'Next month')}</div>
  <div class="days">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => '<small>' + d + '</small>').join('')}${days.join('')}</div>`
  }

  function paintTasks(revealId) {
    const tasks = sortTasks(tasksInView())
    const groups = new Map()
    const group = (key, name, task) => {
      if (!groups.has(key)) groups.set(key, { name, items: [] })
      if (task) groups.get(key).items.push(task)
    }
    const calendarMode = layout === 'calendar' && !['today', 'completed', 'search'].includes(view)
    const board = layout === 'board'
    const today = now()
    const dayGroup = (day, task) =>
      day < today
        ? group('overdue', 'Overdue', task)
        : group(
            'd:' + day,
            (day === today ? 'Today · ' : day === shift(today, 1) ? 'Tomorrow · ' : '') + displayDate(day),
            task,
          )
    if (calendarMode) {
      group('d:' + date, displayDate(date))
      tasks.filter((t) => dayOf(t) === date).forEach((t) => group('d:' + date, '', t))
    } else if (daily()) {
      if (tasks.length) {
        tasks.filter((t) => isOverdue(t, today)).forEach((t) => dayGroup(dayOf(t), t))
        dayGroup(today)
        if (view === 'upcoming') dayGroup(shift(today, 1))
        tasks
          .filter((t) => dayOf(t) >= today)
          .sort((a, b) => dayOf(a).localeCompare(dayOf(b)))
          .forEach((t) => dayGroup(dayOf(t), t))
      }
    } else if (projectId()) {
      const sections = db.sections.filter((s) => s.project_id === projectId())
      const unsectioned = tasks.some((t) => !t.section_id)
      if (unsectioned) group('s:', sections.length ? 'No section' : '')
      for (const s of sections) group('s:' + s.id, s.name)
      if (!unsectioned && sections.length) group('s:', 'No section')
      for (const t of tasks) group('s:' + (t.section_id || ''), 'No section', t)
    } else if (view === 'all' || board) {
      const active = new Set(tasks.map((t) => t.project_id))
      for (const p of db.projects) if (active.has(p.id)) group('p:' + p.id, p.name)
      if (view === 'all' && board)
        for (const p of db.projects) if (!active.has(p.id)) group('p:' + p.id, p.name)
      for (const t of tasks) group('p:' + t.project_id, project(t.project_id)?.name || 'Tasks', t)
    } else for (const t of tasks) group('', '', t)
    $('count').textContent =
      tasks.length +
      (tasks.length === 1 ? ' task' : ' tasks') +
      (view === 'completed' ? ' in the last 7 days' : '')
    let html = calendarMode ? calendar(tasks) : ''
    if (!groups.size) {
      const title =
        view === 'search'
          ? query
            ? 'No results'
            : 'Find a task'
          : view === 'today'
            ? 'All done for today'
            : 'No tasks here'
      const hint =
        view === 'search'
          ? 'Search by name or description. Press Enter to run a Todoist filter.'
          : view === 'completed'
            ? 'This list shows the last seven days.'
            : 'Use Add task or press C.'
      html += `<div class="empty">${icon(view === 'search' ? 'search' : 'done', 30)}<h2>${title}</h2><p>${hint}</p></div>`
    }
    html += `<div class="${board ? 'board' : ''}">`
    for (const [key, { name, items }] of groups) {
      const manual = sort === 'manual' && (projectId() || view === 'all') && !calendarMode
      if (manual && view === 'all') {
        const rank = new Map(db.sections.map((s, i) => [s.id, i]))
        items.sort((a, b) => (rank.get(a.section_id) ?? -1) - (rank.get(b.section_id) ?? -1))
      }
      const rows = manual ? treeOrder(items) : items
      if (revealId && items.some((t) => t.id === revealId)) collapsed.delete(key)
      const hidden = collapsed.has(key)
      const header = name || (board ? 'Tasks' : '')
      const section = key.startsWith('s:') && key.length > 2
      const mark = key.startsWith('p:') ? projectMark(project(key.slice(2)), 16) : ''
      const empty = !hidden && !items.length && (projectId() || view === 'all' || daily())
      html += `<section class="group" data-group="${esc(key)}">${
        header
          ? `<div class="group-title" ${section ? `data-section="${esc(key.slice(2))}"` : ''}>
      ${section ? grip : ''}
      ${button('group', icon(hidden ? 'right' : 'down', 15) + mark + esc(header) + ' <small>' + items.length + '</small>', key === 'overdue' ? 'red' : '', key)}
      ${key === 'overdue' ? button('moveToday', 'Move to today', 'move-today red', today) : ''}
      </div>`
          : ''
      }${hidden ? '' : rows.map((t) => `<div class="task-slot">${taskRow(t)}</div>`).join('')}${empty ? '<div class="drop-space muted">Drop task here</div>' : ''}</section>`
    }
    $('tasks').innerHTML = html + '</div>'
    for (const el of $('tasks').querySelectorAll('[data-task] .title')) {
      el.setAttribute('aria-keyshortcuts', 'E S T Y 1 2 3 4')
    }
  }
  function render(restore = false, revealId) {
    if (!connected) return
    const cursor = restore && page === 'editor' ? editorCursor : null
    editorCursor = null
    const boardX = restore ? root.querySelector('.board')?.scrollLeft : 0
    page = 'list'
    const title =
      info[view]?.[0] ?? (view.startsWith('p:') ? project(selected)?.name : find(db.labels, selected)?.name)
    const canAdd = view !== 'completed'
    root.innerHTML = `<header>
    ${tool('menu', 'menu', 'Open menu')}${tool('search', 'search', 'Search', 'push')}
    ${tool('refresh', 'refresh', 'Sync now')}${tool('settings', 'settings', 'View options')}
    ${canAdd ? tool('quick', 'plus', 'Add task', 'red') : ''}
    </header>
    <h1>${view.startsWith('p:') ? button('color', projectMark(project(selected), 23) + '<span class="sr-only">Change project color</span>', 'project-color', selected) : ''}${esc(title)}</h1>
    <div class="summary row muted">${icon('done', 15)}<span id="count"></span>${tool('shortcuts', 'keyboard', 'Keyboard shortcuts (?)', 'push key-help')}</div>
    ${view === 'search' ? `<form id="search"><input id="query" aria-label="Search tasks or run a filter" type="search" placeholder="Search or filter" value="${esc(query)}"></form>` : ''}
    ${errorBox}
    ${!dayKeys && (daily() || sort === 'priority') && canAdd ? '<p class="muted" role="status">Order unavailable. Select Sync now to try again.</p>' : ''}
    <div id="tasks"></div>
    ${canAdd ? button('quick', icon('plus', 19) + 'Add task <kbd aria-hidden="true">C</kbd>', 'add') : ''}
    ${projectId() ? button('section', icon('plus', 16) + 'Add section', 'plain muted') : ''}`
    for (const add of root.querySelectorAll('[data-action="quick"]')) {
      add.setAttribute('aria-keyshortcuts', 'C Q')
    }
    paintTasks(revealId)
    if (boardX && root.querySelector('.board')) root.querySelector('.board').scrollLeft = boardX
    window.scrollTo(0, restore ? returnScroll : 0)
    if (cursor) taskKeys.restore(cursor)
  }
  function options(items, selectedId) {
    return items
      .map(
        ([id, name]) =>
          `<option value="${esc(id)}"${String(id) === String(selectedId) ? ' selected' : ''}>${esc(name)}</option>`,
      )
      .join('')
  }
  function sections(pid, sid) {
    return options(
      [['', 'No section'], ...db.sections.filter((s) => s.project_id === pid).map((s) => [s.id, s.name])],
      sid,
    )
  }
  const submit = (label) => `<button type="submit" class="primary">${label}</button>`
  const cancel = () => button('back', 'Cancel', 'secondary')
  function defaultDate() {
    if (view === 'today') return now()
    if (layout === 'calendar' && !['search', 'completed'].includes(view)) return date
    return view === 'upcoming' ? now() : ''
  }
  function quickContext(text) {
    // Quick Add addresses projects by name. Respect a destination typed by the user.
    const name = text.split(/\s+\/\/(?:\s|$)/, 1)[0]
    const target = /(?:^|\s)#\S/.test(name) ? null : project(projectId() || inbox()?.id)
    const label = view.startsWith('l:') ? find(db.labels, selected)?.name : ''
    return { target, label }
  }
  function previewQuick() {
    const text = $('text').value
    const parsed = taskInput.parse(text)
    const { target, label } = quickContext(text)
    const day = parsed.date || defaultDate()
    const shown = day === now() ? 'Today' : day
    const preview = [
      shown && `<span class="today">${icon('calendar', 15)}${esc(shown)}</span>`,
      parsed.priority &&
        `<span class="p${parsed.priority}">${icon('flag', 15)}P${5 - parsed.priority}</span>`,
      target && `<span>${projectMark(target, 15)}${esc(target.name)}</span>`,
      label && `<span>${icon('label', 15)}${esc(label)}</span>`,
    ]
      .filter(Boolean)
      .join('')
    // Do not announce the same values on every keystroke.
    if ($('quickPreview').innerHTML !== preview) $('quickPreview').innerHTML = preview
  }
  function quick() {
    const current = project(projectId())
    // With duplicate project names only the full form can address the project by ID.
    if (
      current &&
      current !== inbox() &&
      (current.name.includes('\\') ||
        db.projects.some((p) => p !== current && p.name.toLowerCase() === current.name.toLowerCase()))
    )
      return editor()
    page = 'quick'
    dismiss()
    root.innerHTML = `<header>${tool('back', 'back', 'Back')}<strong>Quick Add</strong></header>
    <form class="editor form" id="quick">
    <textarea id="text" class="large name-input" rows="2" aria-label="Task name" required placeholder="Task name"></textarea>
    <div class="muted quick-example">Try “Call Sam tomorrow at 9am P1”</div>
    <div id="quickPreview" class="muted" role="status" aria-live="polite"></div>${errorBox}
    <div class="actions">${button('details', 'Details', 'plain')}${cancel()}${submit('Add task')}</div></form>`
    previewQuick()
    window.scrollTo(0, 0)
    $('text').focus()
  }
  function editor(task, parent, draft = '') {
    page = 'editor'
    adding = !task
    editId = task?.id
    editParent = parent?.id
    const pid = task?.project_id ?? parent?.project_id ?? projectId() ?? inbox()?.id
    const sid = task?.section_id ?? parent?.section_id
    const labels = task?.labels || (view.startsWith('l:') ? [find(db.labels, selected)?.name] : [])
    const initialDue = task ? task.due?.string || due(task) : defaultDate()
    const children = task ? db.tasks.filter((t) => t.parent_id === task.id) : []
    root.innerHTML = `<header>${tool('back', 'back', 'Back')}<strong>${task ? 'Task details' : parent ? 'Add sub-task' : 'Add task'}</strong>
    ${task ? tool('remove', 'trash', 'Delete task', 'push') : ''}</header>
    ${parent ? `<p class="muted">${icon('sub', 14)} ${esc(parent.content)}</p>` : ''}
    <form class="form" id="editor">
      <textarea class="large name-input" rows="2" id="name" aria-label="Task name" required placeholder="Task name">${esc(task?.content ?? draft)}</textarea>
      <textarea class="large" rows="3" id="description" aria-label="Description" placeholder="Description">${esc(task?.description)}</textarea>
      <div class="field-pair"><div><label for="project">Project <span id="projectMark">${projectMark(project(pid), 15)}</span></label><select id="project" ${parent ? 'disabled' : ''}>
        ${options(
          db.projects.map((p) => [p.id, p.name]),
          pid,
        )}</select></div>
        <div><label for="section">Section</label><select id="section" ${parent ? 'disabled' : ''}>${sections(pid, sid)}</select></div></div>
      <label for="due">Date</label><input id="due" placeholder="Tomorrow at 4pm" value="${esc(initialDue)}">
      <div class="field-pair"><div><label for="priority">Priority</label>
        <select id="priority">${options(
          [4, 3, 2, 1].map((p) => [p, 'Priority ' + (5 - p)]),
          task?.priority || 1,
        )}</select></div>
        <div><label for="deadline">Deadline</label><input type="date" id="deadline" value="${esc(task?.deadline?.date)}"></div></div>
      <label for="labels">Labels</label><input id="labels" list="choices" value="${esc(labels.join(', '))}" placeholder="Separate with commas">
      <datalist id="choices">${options(db.labels.map((l) => [l.name, l.name]))}</datalist>
      ${errorBox}<div class="actions">${cancel()}${submit(task ? 'Save' : 'Add task')}</div>
    </form>
    ${
      task
        ? `<section class="sep"><h2>Sub-tasks</h2>${children.map(taskRow).join('')}
      ${button('sub', icon('plus') + 'Add sub-task', 'add', task.id)}</section>
    <section class="sep"><h2>Comments</h2><div id="comments"></div>
      <form id="comment" class="form"><textarea id="note" placeholder="Add a comment" aria-label="Add a comment" required rows="2"></textarea>
      <div class="actions">${submit('Comment')}</div></form></section>`
        : ''
    }`
    window.scrollTo(0, 0)
    if (!task) {
      const name = $('name'),
        dueField = $('due'),
        priority = $('priority')
      let chosenDate = initialDue,
        chosenPriority = priority.value
      function detect() {
        const parsed = taskInput.parse(name.value)
        dueField.value = parsed.date || chosenDate
        priority.value = parsed.priority || chosenPriority
      }
      // Once the user sets either field explicitly, keep the values there.
      // Otherwise editing the title again would restore an old inline priority or date.
      function keepFields() {
        const parsed = taskInput.parse(name.value)
        if (parsed.content && (parsed.date || parsed.priority)) name.value = parsed.content
        chosenDate = dueField.value
        chosenPriority = priority.value
      }
      name.oninput = detect
      dueField.oninput = keepFields
      priority.onchange = keepFields
      detect()
      name.focus()
    } else if (task.note_count) void comments(task.id).catch(errorText)
  }
  async function comments(id) {
    const target = $('comments')
    const token = ++commentList
    target.textContent = 'Loading…'
    const items = await collect('comments', { id })
    if (target !== $('comments') || token !== commentList) return
    target.innerHTML = items
      .map(
        (c) =>
          `<p class="comment">${esc(c.content || c.file_attachment?.file_name)}<small>${esc(new Date(c.posted_at).toLocaleString())}</small></p>`,
      )
      .join('')
  }
  function confirmAction(action, title, text, label) {
    page = 'confirm'
    root.innerHTML = `<h1>${title}</h1><p>${esc(text)}</p>${errorBox}
    <div class="actions">${cancel()}${button(action, label, 'primary')}</div>`
    window.scrollTo(0, 0)
  }
  function create(kind) {
    page = 'new'
    root.innerHTML = `<header>${tool('back', 'back', 'Back')}<strong>Add ${kind}</strong></header>
    <form class="form" id="create" data-kind="${kind}"><label for="name">Name</label><input id="name" required>
    ${kind === 'project' ? palette() : ''}
    ${errorBox}<div class="actions">${cancel()}${submit('Add ' + kind)}</div></form>`
    $('name').focus()
  }

  async function saved(text, reverse, exit) {
    // Keep the outgoing row mounted during sync. Retire editors immediately to prevent resubmission.
    adding = false
    if (!exit) render(true)
    try {
      await refresh()
    } catch {
      text += ' Refresh to see the change.'
    }
    if (exit) await exit
    if (!connected) return
    render(true)
    message(text, reverse)
  }
  async function saveQuick() {
    const text = $('text').value.trim()
    const parsed = taskInput.parse(text)
    if (!parsed.content) throw new Error('Enter a task name.')
    const { target, label } = quickContext(text)
    const prefix = []
    if (target && target !== inbox()) prefix.push('#' + target.name.replaceAll(' ', '\\ '))
    if (label && !text.split(/\s+/).includes('@' + label)) prefix.push('@' + label)
    const created = await call('quick', { text: [...prefix, text].join(' ') })
    return showCreated(created, parsed.date ? '' : defaultDate())
  }

  async function showCreated(created, fallbackDate) {
    // Never resubmit a successful create, even if the next read fails.
    adding = false
    if (!connected) return
    let task = created
    if (!task?.content) {
      render(true)
      try {
        await refresh()
        task = find(db.tasks, created?.id ?? created)
      } catch {
        task = null
      }
      if (!connected) return
      if (!task) {
        render(true)
        return message('Task added. Sync to see it.')
      }
    }
    let warning = ''
    // Let Todoist parse all languages and recurring dates first. Supply the view
    // default only when Quick Add did not assign a date.
    if (fallbackDate && !dayOf(task)) {
      try {
        await call('edit', { id: task.id, due_date: fallbackDate })
        task.due = { date: fallbackDate }
      } catch {
        warning = 'Task added without a date. Set the date in task details.'
      }
    }
    if (!connected) return
    task.added_at ||= new Date().toISOString()
    const existing = find(db.tasks, task.id)
    if (existing) Object.assign(existing, task)
    else db.tasks.push(task)
    const day = dayOf(task)
    if (!find(tasksInView(), task.id)) {
      const target = project(task.project_id)
      view = day && daily() ? 'upcoming' : !target ? 'all' : target === inbox() ? 'inbox' : 'p:' + target.id
      selected = view.slice(2)
      collapsed.clear()
    }
    if (layout === 'calendar') {
      if (day) {
        date = day
        month = day.slice(0, 7)
      } else layout = 'list'
    }
    render(true, task.id)
    taskKeys.restore({ id: task.id })
    const row = taskKeys.current()
    row?.classList.add('created')
    row?.addEventListener('focusout', () => row.classList.remove('created'), { once: true })
    message(warning || (day ? `Task added · ${dateLabel(task)}` : 'Task added.'))
  }

  async function saveTask() {
    const task = find(db.tasks, editId)
    const values = {
      content: adding ? taskInput.parse($('name').value).content : $('name').value.trim(),
      description: $('description').value,
      labels: $('labels')
        .value.split(',')
        .map((v) => v.trim())
        .filter(Boolean),
      priority: Number($('priority').value),
    }
    const pid = $('project').value
    const sid = $('section').value
    const dateText = $('due').value.trim()
    const deadline = $('deadline').value
    if (!values.content) throw new Error('Enter a task name.')
    if (!adding && !task) throw new Error('Refresh to check this task.')
    if (adding ? Boolean(dateText) : dateText !== $('due').defaultValue) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateText)) values.due_date = dateText
      else values.due_string = dateText || 'no date'
    }
    if (deadline !== $('deadline').defaultValue) values.deadline_date = deadline || null
    if (adding) {
      const created = await call('add', {
        ...values,
        project_id: pid,
        section_id: sid,
        parent_id: editParent,
      })
      return showCreated(created)
    }
    const changes = Object.fromEntries(
      Object.entries(values).filter(([k, v]) => JSON.stringify(task[k]) !== JSON.stringify(v)),
    )
    if (Object.keys(changes).length) await call('edit', { ...changes, id: task.id })
    if (pid !== task.project_id || sid !== (task.section_id || '')) {
      try {
        await call('move', { id: task.id, project_id: pid, section_id: sid })
      } catch (e) {
        if (Object.keys(changes).length) return saved('Task saved. The move failed.')
        throw e
      }
    }
    await saved('Task saved.')
  }
  async function navigate(key) {
    const previous = view
    view = key
    selected = key.slice(2)
    if (key === 'search') {
      query = ''
      filtered = null
    }
    collapsed.clear()
    if (key === 'completed') {
      try {
        await refresh()
      } catch (err) {
        view = previous
        selected = view.slice(2)
        throw err
      }
    }
    render()
    $('query')?.focus()
  }
  function resumeHover() {
    root.classList.remove('after-completion')
  }
  async function finishCard(row) {
    if (!row?.isConnected || document.hidden) return
    // The next checkbox can slide under a stationary pointer.
    root.classList.add('after-completion')
    document.addEventListener('pointermove', resumeHover, { once: true })
    row.classList.add('completing')
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const frames = reduced
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          { height: row.getBoundingClientRect().height + 'px', opacity: 1 },
          { height: '0px', marginTop: '0px', paddingBlock: '0px', borderBottomWidth: '0px', opacity: 0 },
        ]
    const exit = row.animate(frames, {
      delay: reduced ? 110 : 245,
      duration: reduced ? 110 : 185,
      easing: 'cubic-bezier(.32, 0, .18, 1)',
      fill: 'forwards',
    })
    // An inactive sidebar can stop drawing frames. Never make sync depend on a paint.
    await Promise.race([exit.finished, new Promise((resolve) => setTimeout(resolve, 550))])
  }
  async function complete(action, id, button) {
    const task = find(db.tasks, id)
    await call(action, { id })
    if (action === 'reopen') return saved('Task reopened.')
    const exit = finishCard(button.closest('.task')).catch(() => {})
    // Do not bring the completed occurrence back if the follow-up read fails.
    db.tasks = db.tasks.filter((t) => t.id !== id)
    if (filtered) filtered = filtered.filter((t) => t.id !== id)
    await saved('Task completed.', task?.due?.is_recurring ? null : id, exit)
  }

  async function act(action, id, el) {
    if (page === 'list' && action !== 'back') returnScroll = window.scrollY
    switch (action) {
      case 'shortcuts':
        return taskKeys.help()
      case 'color':
        return changeColor(project(id))
      case 'moveToday':
        return confirmOverdue(id)
      case 'cancelDialog':
        return el.closest('dialog').close()
      case 'dismiss':
        return dismiss()
      case 'undo': {
        const task = undo
        dismiss()
        if (task) return complete('reopen', task)
        return
      }
      case 'tokenHelp': {
        const result = await orca.shell.openExternal('https://app.todoist.com/app/settings/integrations')
        if (!result.opened) throw new Error('In Todoist, open Settings, then Integrations, then Developer.')
        return
      }
      case 'retry':
        return load()
      case 'menu':
        return menu()
      case 'settings':
        return settings()
      case 'back':
        return render(true)
      case 'view':
        return navigate(id)
      case 'search':
        return navigate('search')
      case 'group':
        if (collapsed.has(id)) collapsed.delete(id)
        else collapsed.add(id)
        return paintTasks()
      case 'apply':
        layout = $('layout').value
        sort = $('sort').value
        if (layout === 'calendar' && view === 'today') view = 'upcoming'
        return render()
      case 'prev':
      case 'next': {
        const next = dateAt(month + '-01')
        next.setMonth(next.getMonth() + (action === 'prev' ? -1 : 1))
        date = iso(next)
        month = date.slice(0, 7)
        return paintTasks()
      }
      case 'day':
      case 'reset':
        date = action === 'day' ? id : now()
        month = date.slice(0, 7)
        return paintTasks()
      case 'refresh':
        el.disabled = true
        try {
          await refresh()
          render(true)
          message('Up to date.')
        } finally {
          el.disabled = false
        }
        return
      case 'disconnect':
        return confirmAction(
          'forget',
          'Disconnect Todoist?',
          'Orca will remove the token from this Mac. Your tasks will stay in Todoist.',
          'Disconnect',
        )
      case 'forget':
        await call('disconnect')
        return login()
      case 'quick':
        return quick()
      case 'details':
        return editor(null, null, $('text').value)
      case 'add':
        return editor()
      case 'edit':
        return editor(find(db.tasks, id))
      case 'sub':
        return editor(null, find(db.tasks, id))
      case 'remove':
        return confirmAction(
          'delete',
          'Delete task?',
          'Todoist will delete this task and its sub-tasks. You cannot undo this action.',
          'Delete',
        )
      case 'delete':
        await call('delete', { id: editId, confirm: true })
        return saved('Task deleted.')
      case 'close':
      case 'reopen':
        el.disabled = true
        try {
          return await complete(action, id, el)
        } finally {
          el.disabled = false
        }
      case 'project':
      case 'section':
      case 'label':
        return create(action)
    }
  }

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]')
    if (el && el.dataset.action === 'edit' && e.detail === 0 && page === 'list')
      editorCursor = taskKeys.bookmark()
    if (el) void run(() => act(el.dataset.action, el.dataset.id, el))
  })
  root.addEventListener('input', (e) => {
    if (e.target.id === 'text') previewQuick()
    if (e.target.id === 'query') {
      query = e.target.value
      filtered = null
      paintTasks()
    }
  })
  root.addEventListener('change', (e) => {
    if (e.target.id === 'project') {
      $('section').innerHTML = sections(e.target.value)
      $('projectMark').innerHTML = projectMark(project(e.target.value), 15)
    }
    if (e.target.name === 'color') {
      const color = Number(e.target.value)
      $('colorName').textContent = projectColor({ color }).name
      if ($('projectName')) $('projectName').querySelector('svg').outerHTML = projectMark({ color })
    }
  })
  root.addEventListener('submit', (e) => {
    e.preventDefault()
    const form = e.target
    void run(async () => {
      switch (form.id) {
        case 'connect': {
          const token = $('token').value.trim()
          $('token').value = ''
          await call('connect', { token })
          return load()
        }
        case 'quick':
          return saveQuick()
        case 'editor':
          return saveTask()
        case 'overdue':
          return moveOverdue(form)
        case 'comment':
          await call('comment', { id: editId, content: $('note').value })
          $('note').value = ''
          find(db.tasks, editId).note_count++
          message('Comment added.')
          return comments(editId)
        case 'color': {
          const id = form.dataset.id
          const color = Number(form.elements.color.value)
          const p = project(id)
          if (projectColor(p).id === color) return form.closest('dialog').close()
          await call('projectColor', { id, color })
          p.color = color
          form.closest('dialog').close()
          if (page === 'menu') {
            const y = window.scrollY
            menu()
            window.scrollTo(0, y)
          } else render(true)
          return message('Project color saved.')
        }
        case 'create': {
          const kind = form.dataset.kind
          const id = await call(kind, {
            name: $('name').value,
            project_id: projectId(),
            color: kind === 'project' ? Number(form.elements.color.value) : undefined,
          })
          if (id && kind !== 'section') {
            view = (kind === 'project' ? 'p:' : 'l:') + id
            selected = id
          }
          return saved('Added ' + kind + '.')
        }
        case 'search': {
          const term = query
          const matches = term.trim() ? await collect('tasks/filter', { query: term }) : null
          if (query === term) {
            filtered = matches
            paintTasks()
          }
          return
        }
      }
    })
  })
  document.addEventListener('keydown', (e) => {
    if (
      root.querySelector('dialog[open]') ||
      busy ||
      e.isComposing ||
      e.defaultPrevented ||
      !connected ||
      page === 'loading'
    )
      return
    if (taskKeys.navigate(e, page)) return
    const field = e.target.closest('input,textarea,select,[contenteditable]')
    if (
      !field &&
      page === 'list' &&
      undo &&
      (e.metaKey || e.ctrlKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === 'z'
    ) {
      e.preventDefault()
      if (!e.repeat)
        void run(async () => {
          const id = undo
          await act('undo')
          taskKeys.restore({ id, index: 0 })
        })
      return
    }
    if (!field && page === 'list' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault()
        if (!e.repeat) taskKeys.help()
        return
      }
      const row = taskKeys.current()
      const key = e.key.toLowerCase()
      if (row && !e.shiftKey && /^[esty1-4]$/.test(key)) {
        e.preventDefault()
        if (!e.repeat) taskShortcut(key, row)
        return
      }
    }
    if (e.key === 'Escape' && page !== 'list') {
      e.preventDefault()
      render(true)
    } else if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      (field?.id === 'text' || field?.id === 'name' || (field?.id === 'note' && e.metaKey))
    ) {
      e.preventDefault()
      field.form.requestSubmit()
    } else if (!field && !e.metaKey && !e.ctrlKey && !e.altKey && ['list', 'menu'].includes(page)) {
      const action = {
        c: 'quick',
        q: 'quick',
        a: 'add',
        m: page === 'menu' ? 'back' : 'menu',
        '/': 'search',
        f: 'search',
      }[e.shiftKey ? e.key : e.key.toLowerCase()]
      if (action) {
        e.preventDefault()
        if (!e.repeat) void run(() => act(action))
      }
    } else if (e.key === 'Escape' && view === 'search') {
      e.preventDefault()
      void run(() => navigate('today'))
    }
  })
  function position(kind, item, items, target, after) {
    if (kind === 'day' && !dayKeys) return { error: 'Sync now to load your task order.' }
    if (item === target) return null
    const peers = items.filter((p) => p !== item)
    const index = target ? peers.indexOf(target) + (after ? 1 : 0) : peers.length
    if ((target && !peers.includes(target)) || items.indexOf(item) === index) return null
    const key = (p) => (kind === 'day' ? dayKeys.get(p?.id) : p?.order_key)
    let start = index
    while (start && !key(peers[start - 1])) start--
    if (kind !== 'day' && index - start >= 100)
      return { error: 'Move this item closer to the start of the list first.' }
    return {
      action: 'position',
      kind,
      id: item.id,
      prev: key(peers[start - 1]) || null,
      next: key(peers[index]) || null,
      seed: peers.slice(start, index).map((p) => p.id),
    }
  }

  function localTime(at) {
    return [at.getHours(), at.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')
  }
  function newDue(t, day, time) {
    const old = due(t)
    let stamp = day
    if (time !== undefined) {
      if (time) {
        stamp = day + 'T' + time + ':00'
        const at = new Date(stamp)
        if (iso(at) !== day || localTime(at) !== time)
          throw new Error('This time does not exist on that date.')
        if (t.due?.timezone || /(Z|[+-]\d\d:\d\d)$/.test(old)) stamp = at.toISOString().replace('.000Z', 'Z')
      }
    } else if (old.includes('T')) {
      if (/(Z|[+-]\d\d:\d\d)$/.test(old)) {
        // The calendar displays local time. Use that same clock on the new date, including across DST.
        const at = new Date(old)
        const local = dateAt(day)
        local.setHours(at.getHours(), at.getMinutes(), at.getSeconds(), 0)
        if (local.getHours() !== at.getHours()) throw new Error('This time does not exist on that date.')
        stamp = local.toISOString().replace('.000Z', 'Z')
      } else stamp = day + old.slice(10)
    }
    const result = { ...t.due, date: stamp }
    delete result.datetime
    if (!result.is_recurring) delete result.string
    if (!stamp.includes('T')) delete result.timezone
    return result
  }

  function confirmOverdue(day) {
    if (day !== now()) return render(true)
    const count = db.tasks.filter((task) => isOverdue(task, day)).length
    showDialog(
      'overdueTitle',
      `<form id="overdue" data-day="${day}">
      <h2 id="overdueTitle">Move ${count} overdue ${count === 1 ? 'task' : 'tasks'} to today?</h2>
      <p class="muted">Due times, repeat schedules, and deadlines stay the same.</p>
      ${errorBox}<div class="actions">${button('cancelDialog', 'Cancel', 'secondary')}${submit('Move to today')}</div>
    </form>`,
    )
  }

  async function moveOverdue(form) {
    const { day } = form.dataset
    const ids = new Set(db.tasks.filter((task) => isOverdue(task, day)).map((task) => task.id))
    // Recheck the confirmed group. Another client may have completed or moved a task.
    const latest = (await collect('tasks')).filter(isActive)
    if (!connected) return
    if (day !== now()) {
      render(true)
      return message('The date changed. Check the overdue list again.')
    }
    const tasks = latest.filter((task) => ids.has(task.id) && isOverdue(task, day))
    const updates = new Map(tasks.map((task) => [task.id, newDue(task, day)]))
    db.tasks = latest
    let moved = 0
    let error
    const progress = form.querySelector('[type=submit]')
    form.querySelector('[data-action=cancelDialog]').disabled = true
    try {
      for (let i = 0; i < tasks.length; i += 100) {
        if (!connected) return
        if (day !== now()) throw new Error('The date changed. Check the overdue list again.')
        progress.textContent = tasks.length > 100 ? `Moving tasks (${i}/${tasks.length})…` : 'Moving…'
        const batch = tasks.slice(i, i + 100)
        const changes = batch.map(({ id }) => ({ id, due: updates.get(id) }))
        const applied = new Set(await call('scheduleMany', { tasks: changes }))
        for (const task of batch) {
          if (!applied.has(task.id)) continue
          task.due = updates.get(task.id)
          moved++
        }
      }
    } catch (err) {
      // A connection error can occur after Todoist applied part of a batch.
      error = err.message
      try {
        const fresh = await collect('tasks')
        if (connected) db.tasks = fresh.filter(isActive)
      } catch {
        error += ' Sync now to check the result.'
      }
    }
    if (!connected) return
    if (moved) collapsed.delete('d:' + day)
    render()
    root
      .querySelector('[data-action=moveToday], [data-group="d:' + day + '"] [data-action=group]')
      ?.focus({ preventScroll: true })
    if (error) return message(error)
    if (!tasks.length) return message('These tasks are no longer overdue.')
    if (moved < tasks.length) return message(`Moved ${moved} of ${tasks.length} to today. Check Overdue.`)
    message(`Moved ${moved} ${moved === 1 ? 'task' : 'tasks'} to today.`)
  }

  function taskShortcut(key, row) {
    const id = row.dataset.task
    const task = find(db.tasks, id)
    if (!task) return message('Sync now to load this task.')
    const cursor = taskKeys.bookmark(row)
    returnScroll = window.scrollY
    if (key === 'e')
      return void run(async () => {
        await act('close', id, row.querySelector('.circle'))
        taskKeys.restore(cursor, true)
      })
    const update = (fields, text) =>
      run(async () => {
        const scheduling = !!fields.due
        await call(scheduling ? 'schedule' : 'edit', { id, ...fields })
        // Reflect the confirmed change even if the next read fails.
        Object.assign(task, fields)
        const match = filtered && find(filtered, id)
        if (match) Object.assign(match, fields)
        // Only a server-side search can change membership in ways we cannot infer here.
        if (filtered) await saved(text)
        else {
          render(true)
          message(text)
        }
        taskKeys.restore(cursor, scheduling)
      })
    const priority = (n) => {
      if (task.priority === 5 - Number(n)) return
      return update({ priority: 5 - Number(n) }, 'Priority ' + n + ' set.')
    }
    if (key === 'y') return taskKeys.priority(task, priority)
    if (/^[1-4]$/.test(key)) return priority(key)

    const snooze = (choice, form) => {
      let day = shift(now(), choice === 'w' ? 7 : 1)
      let time
      if (choice === 'h') {
        const later = new Date(Date.now() + 3600000)
        day = iso(later)
        time = localTime(later)
      } else if (choice === 'custom') {
        day = form.get('date')
        time = form.get('time')
      }
      try {
        const next = newDue(task, day, time)
        const label = dateLabel({ due: next })
        if (due(task) === next.date) return message('Already scheduled for ' + label + '.')
        return update({ due: next }, 'Scheduled for ' + label + '.')
      } catch (err) {
        message(err.message)
      }
    }
    if (key === 's') return snooze(key)
    const day = dayOf(task)
    const time = due(task).includes('T') ? localTime(new Date(due(task))) : ''
    taskKeys.snooze(task, /^\d{4}-\d\d-\d\d$/.test(day) && day >= now() ? day : shift(now(), 1), time, snooze)
  }

  function priorityPosition(task, target, group, after) {
    if (task.priority !== target.priority) return { error: 'Choose a task with the same priority.' }
    // Only use the visible rows in this group. Never seed another priority's
    // positions or change the shared order of a project.
    const byId = new Map(db.tasks.map((t) => [t.id, t]))
    const peers = [...group.querySelectorAll('[data-task]')]
      .map((row) => byId.get(row.dataset.task))
      .filter((t) => t?.priority === task.priority)
    const plan = position('day', task, peers, target, after)
    // With no positioned neighbor, append after existing private keys to avoid
    // reusing the position of a task outside this group.
    if (plan && !plan.error && !plan.prev && !plan.next) {
      for (const key of dayKeys.values()) if (!plan.prev || key > plan.prev) plan.prev = key
    }
    return plan
  }

  function dropPlan(source, target, after) {
    if (source === target) return null
    if (target.matches('[data-group]') && source.closest('[data-group]') === target) return null
    if (source.dataset.project) {
      const from = project(source.dataset.project)
      const to = project(target.dataset.project)
      if (!to || to.workspace_id || (to.parent_id || '') !== (from.parent_id || '')) return null
      const peers = db.projects.filter(
        (p) => p !== inbox() && !p.workspace_id && (p.parent_id || '') === (from.parent_id || ''),
      )
      return position('project', from, peers, to, after)
    }
    if (source.dataset.section) {
      const peers = db.sections.filter((s) => s.project_id === projectId())
      const to = find(peers, target.dataset.section)
      return to && position('section', find(peers, source.dataset.section), peers, to, after)
    }
    const t = find(db.tasks, source.dataset.task)
    if (!t) return null
    const id = t.id
    const to = find(db.tasks, target.dataset.task)
    const group = target.closest('[data-group]')
    const key = group?.dataset.group || ''
    if (sort === 'priority' && to && group === source.closest('[data-group]')) {
      return priorityPosition(t, to, group, after)
    }
    const projectTarget = target.dataset.toProject
    const day =
      target.dataset.action === 'day' ? target.dataset.id : key.startsWith('d:') ? key.slice(2) : null
    if (target.dataset.action === 'day' && day === dayOf(t)) return null
    if (day && day !== dayOf(t)) return { action: 'schedule', id, day }
    if (!projectTarget && (key === 'overdue' || day)) {
      if (!daily() || (key === 'overdue' && dayOf(t) >= now())) return null
      if (sort !== 'manual') return { error: 'Choose Priority or Manual in Sort by to reorder tasks.' }
      const peers = db.tasks
        .filter((p) => dayOf(p) && (day ? dayOf(p) === day : dayOf(p) < now()))
        .sort(byDay)
      return position('day', t, peers, to, after)
    }
    const inProject = key.startsWith('s:')
    const inAll = view === 'all' && key.startsWith('p:')
    if (!projectTarget && !inProject && !inAll) return null
    const pid = projectTarget || (inProject ? projectId() : key.slice(2))
    if (!project(pid)) return null
    if (projectTarget && pid === t.project_id) return null
    const sid = inProject ? key.slice(2) : to?.section_id || ''
    const moving = pid !== t.project_id || sid !== (t.section_id || '')
    if (moving && t.parent_id) return { error: 'Use task details to move a sub-task to another list.' }
    if (moving && sort === 'priority' && to?.priority === t.priority && dayKeys) {
      const plan = priorityPosition(t, to, group, after)
      if (plan && !plan.error) plan.move = { id, project_id: pid, section_id: sid }
      return plan
    }
    if (moving && (!to || sort !== 'manual')) return { action: 'move', id, project_id: pid, section_id: sid }
    if (to && (t.parent_id || '') !== (to.parent_id || '')) return null
    if (sort !== 'manual') return { error: 'Choose Priority or Manual in Sort by to reorder tasks.' }
    if (!to && (!inProject || t.parent_id)) return null
    const peers = db.tasks
      .filter(
        (p) =>
          p.project_id === pid && (p.section_id || '') === sid && (p.parent_id || '') === (t.parent_id || ''),
      )
      .sort(byPosition)
    const plan = position('task', t, peers, to, after)
    if (moving && plan && !plan.error) plan.move = { id, project_id: pid, section_id: sid }
    return plan
  }

  async function savePrivateOrder({ id, kind, seed, prev, next }) {
    // Each request accepts up to 100 positions. Continue from the actual
    // position Todoist assigned, since it may resolve a concurrent move.
    let start = 0
    while (seed.length - start >= 100) {
      const last = seed[start + 99]
      await call('position', { kind, id: last, prev, next, seed: seed.slice(start, start + 99) })
      const keys = new Map(await call('dayOrder'))
      prev = keys.get(last)
      if (!prev) throw new Error('Sync now to check the task order.')
      start += 100
    }
    return call('position', { kind, id, prev, next, seed: seed.slice(start) })
  }

  async function commitDrop(plan, source, keyboard, landing) {
    if (plan.error) return message(plan.error)
    const menuOpen = page === 'menu'
    const y = window.scrollY
    const x = root.querySelector('.board')?.scrollLeft || 0
    const { action, move, day, ...fields } = plan
    let text = day
      ? 'Moved to ' + displayDate(day) + '.'
      : action === 'move' || move
        ? 'Task moved.'
        : 'Order saved.'
    let moved = false
    try {
      if (day) fields.due = newDue(find(db.tasks, fields.id), day)
      if (move) {
        await call('move', move)
        moved = true
      }
      if (action === 'position' && fields.kind === 'day') await savePrivateOrder(fields)
      else await call(action, fields)
    } catch (err) {
      text = (moved ? 'Task moved. ' : '') + err.message
    }
    try {
      await refresh()
    } catch {
      text += ' Sync now to check the result.'
    }
    if (landing) await landing
    if (!connected) return
    const before = source.dataset.task ? taskMotion.positions(root) : null
    if (menuOpen) menu()
    else render()
    const board = root.querySelector('.board')
    if (board) board.scrollLeft = x
    window.scrollTo(0, y)
    if (keyboard) {
      const attr = source.dataset.project ? 'project' : source.dataset.section ? 'section' : 'task'
      const row = [...root.querySelectorAll('[data-' + attr + ']')].find(
        (el) => el.dataset[attr] === fields.id,
      )
      const focus = row?.querySelector('.title, .nav, [data-action="group"]')
      focus?.focus({ preventScroll: true })
      focus?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    if (before) taskMotion.settle(root, before)
    message(text)
  }

  const dragging = watchDrag({
    root,
    enabled: () =>
      !busy && connected && !root.querySelector('dialog[open]') && (page === 'list' || page === 'menu'),
    plan: dropPlan,
    commit: (...args) => void run(() => commitDrop(...args)),
    projects: () =>
      db.projects
        .map((p) => `<div class="nav" data-to-project="${esc(p.id)}">${projectMark(p)}${esc(p.name)}</div>`)
        .join(''),
  })

  function syncWhenIdle() {
    if (
      busy ||
      dragging() ||
      root.querySelector('dialog[open]') ||
      !connected ||
      page !== 'list' ||
      view === 'search' ||
      document.hidden ||
      Date.now() - lastSync < 60000 ||
      document.activeElement?.matches('input,textarea,select')
    )
      return
    returnScroll = window.scrollY
    lastSync = Date.now()
    void run(async () => {
      await refresh()
      if (page === 'list') {
        const cursor = taskKeys.bookmark()
        render(true)
        taskKeys.restore(cursor)
      }
    })
  }
  window.addEventListener('focus', syncWhenIdle)
  document.addEventListener('visibilitychange', syncWhenIdle)
  setInterval(syncWhenIdle, 60000)
  orca.plugin.on('disconnected', login)
  void run(async () => {
    try {
      if (await call('status')) return load()
      login()
    } catch (error) {
      login()
      errorText(error)
    }
  })
})()
