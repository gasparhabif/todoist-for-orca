// Use DOM focus as the only active task. A hidden or stale selection must never receive a write.
const taskKeys = (() => {
  const rows = (scope = document) => [...scope.querySelectorAll('#tasks [data-task]')]
  const current = () => document.activeElement?.closest('#tasks [data-task]')
  const plain = (e) => !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey
  function focus(row) {
    if (!row) return
    row.querySelector('.title').focus({ preventScroll: true })
    row.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  function bookmark(row = current()) {
    if (!row) return null
    const list = rows()
    const index = list.indexOf(row)
    return {
      id: row.dataset.task,
      next: list[index + 1]?.dataset.task,
      prev: list[index - 1]?.dataset.task,
      index,
    }
  }
  function restore(cursor, advance = false) {
    if (!cursor) return
    const list = rows()
    const byId = (id) => id && list.find((row) => row.dataset.task === id)
    focus(
      (!advance && byId(cursor.id)) ||
        byId(cursor.next) ||
        byId(cursor.prev) ||
        list[Math.min(cursor.index, list.length - 1)],
    )
  }
  function step(items, active, delta) {
    const index = items.indexOf(active)
    return index < 0 ? items[delta > 0 ? 0 : items.length - 1] : items[index + delta] || active
  }
  function navigate(e, page) {
    if (!plain(e) || !['list', 'menu'].includes(page)) return false
    const key = e.key.toLowerCase()
    const delta = ['arrowdown', 'j'].includes(key) ? 1 : ['arrowup', 'k'].includes(key) ? -1 : 0
    if (
      e.target.closest('input,textarea,select,[contenteditable]') &&
      !(e.target.id === 'query' && key === 'arrowdown')
    )
      return false
    if (page === 'menu' && delta) {
      const choices = [...document.querySelectorAll('#app .nav')]
      step(choices, e.target, delta)?.focus()
    } else if (page === 'list' && delta && rows().length) {
      const here = current()
      const column = here?.closest('.board .group')
      focus(step(rows(column || document), here, delta))
    } else if (
      page === 'list' &&
      ['arrowleft', 'arrowright'].includes(key) &&
      document.querySelector('.board')
    ) {
      const here = current()
      const column = here?.closest('.group')
      const columns = [...document.querySelectorAll('.board .group')].filter((group) =>
        group.querySelector('[data-task]'),
      )
      const other = step(columns, column, key === 'arrowright' ? 1 : -1)
      if (!other) return false
      const list = rows(other)
      focus(list[Math.min(column ? rows(column).indexOf(here) : 0, list.length - 1)])
    } else return false
    e.preventDefault()
    return true
  }

  function popup(title, html, task, choose) {
    const dialog = document.createElement('dialog')
    dialog.className = 'shortcut-dialog'
    dialog.setAttribute('aria-labelledby', 'shortcutTitle')
    dialog.innerHTML = `<div class="row"><h2 id="shortcutTitle">${title}</h2>
      <button type="button" class="icon push" aria-label="Close">${icon('close')}</button></div>
      ${task ? '<p class="shortcut-task muted"></p>' : ''}${html}`
    if (task) dialog.querySelector('p').textContent = task.content
    const close = () => {
      dialog.close()
      dialog.remove()
    }
    dialog.querySelector('.icon').onclick = close
    dialog.onclose = () => dialog.remove()
    function pick(value) {
      const form = dialog.querySelector('form')
      const values = form ? new FormData(form) : null
      close()
      choose(value, values)
    }
    dialog.querySelectorAll('[data-pick]').forEach((el) => {
      el.onclick = () => pick(el.dataset.pick)
    })
    dialog.onsubmit = (e) => {
      e.preventDefault()
      e.stopPropagation()
      pick('custom')
    }
    dialog.onkeydown = (e) => {
      if (e.isComposing || !plain(e)) return
      if (e.target.matches('input') && !['d', 't'].includes(e.key.toLowerCase())) {
        if (e.key === 'Enter') {
          e.preventDefault()
          if (!e.repeat) e.target.form.requestSubmit()
        }
        return
      }
      const choices = [...dialog.querySelectorAll('[data-pick]')]
      if (choices.length && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault()
        step(choices, e.target, e.key === 'ArrowDown' ? 1 : -1)?.focus()
        return
      }
      const shortcut = dialog.querySelectorAll('[data-key]')
      const target = [...shortcut].find((el) => el.dataset.key === e.key.toLowerCase())
      if (target) {
        e.preventDefault()
        if (e.repeat) return
        if (target.matches('input')) target.focus()
        else target.click()
      }
    }
    document.getElementById('app').append(dialog)
    dialog.showModal()
    const selected = dialog.querySelector('[aria-pressed="true"]') || dialog.querySelector('[data-pick]')
    selected?.focus()
  }
  function installHints() {
    const bar = document.getElementById('shortcut-hints')
    const all = ['?', 'All keys']
    const hints = {
      tasks: [
        ['↑↓', 'Focus'],
        ['E', 'Complete'],
        ['S', 'Tomorrow'],
        ['T', 'Date & time'],
        ['1–4', 'Priority'],
        all,
      ],
      empty: [['C', 'Quick Add'], ['/', 'Search'], all],
      menu: [
        ['↑↓', 'Focus'],
        ['Enter', 'Open'],
        ['Esc', 'Back'],
      ],
      search: [
        ['↓', 'Results'],
        ['Enter', 'Filter'],
        ['Esc', 'Back'],
      ],
      quick: [
        ['Enter', 'Add task'],
        ['Esc', 'Cancel'],
      ],
      editor: [
        ['Tab', 'Next field'],
        ['Esc', 'Back'],
      ],
      drag: [['Esc', 'Cancel drag']],
    }
    bar.innerHTML = Object.entries(hints)
      .map(([context, entries]) => {
        const items = entries.map(([key, label]) => {
          const text = `<kbd>${key}</kbd> ${label}`
          return key === '?'
            ? `<button type="button" data-action="shortcuts">${text}</button>`
            : `<span>${text}</span>`
        })
        return `<div class="hints-${context}">${items.join('')}</div>`
      })
      .join('')
    // Opening the guide with a mouse should keep the user's place in the list.
    bar.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) e.preventDefault()
    })
    new ResizeObserver(([entry]) => {
      document.documentElement.style.setProperty('--hint-height', entry.contentRect.height + 'px')
    }).observe(bar)
  }
  installHints()

  function help() {
    const entries = [
      ['Move between tasks', '↑', '↓'],
      ['Move between columns', '←', '→'],
      ['Open task', 'Enter'],
      ['Complete task', 'E'],
      ['Undo completion', '⌘ Z'],
      ['Snooze until tomorrow', 'S'],
      ['Choose a date and time', 'T'],
      ['Set priority', '1–4'],
      ['Choose priority', 'Y'],
      ['Reorder task', '⌥ ↑', '⌥ ↓'],
      ['Menu', 'M'],
      ['Search', '/'],
      ['Quick Add', 'C', 'Q'],
      ['Close', 'Esc'],
    ]
    popup(
      'Keyboard shortcuts',
      `<dl>${entries
        .map(
          ([label, ...keys]) =>
            `<div class="row"><dt>${label}</dt><dd class="push">${keys.map((k) => `<kbd>${k}</kbd>`).join('')}</dd></div>`,
        )
        .join('')}</dl>`,
    )
  }
  function priority(task, choose) {
    popup(
      'Set priority',
      [1, 2, 3, 4]
        .map(
          (
            n,
          ) => `<button class="choice" type="button" data-pick="${n}" data-key="${n}" aria-pressed="${task.priority === 5 - n}">
      <span class="p${5 - n}">${icon('flag', 16)}</span>Priority ${n} ${task.priority === 5 - n ? icon('check', 15) : ''}
      <kbd class="push">${n}</kbd></button>`,
        )
        .join(''),
      task,
      choose,
    )
  }
  function snooze(task, day, time, choose) {
    const choices = [
      ['h', 'clock', 'In 1 hour'],
      ['s', 'today', 'Tomorrow'],
      ['w', 'calendar', 'In 1 week'],
    ]
    popup(
      'Snooze task',
      choices
        .map(
          ([key, image, text]) => `<button type="button" class="choice" data-key="${key}" data-pick="${key}">
      ${icon(image, 16)}${text}<kbd class="push">${key.toUpperCase()}</kbd></button>`,
        )
        .join('') +
        `<form class="form" id="snooze">
        <label for="snoozeDate">Date <kbd>D</kbd></label>
        <input id="snoozeDate" name="date" type="date" data-key="d" value="${day}" required>
        <label for="snoozeTime">Time <kbd>T</kbd></label>
        <input id="snoozeTime" name="time" type="time" data-key="t" value="${time}">
        <div class="actions"><button class="primary" type="submit">Snooze ${icon('right', 14)}</button></div>
      </form>`,
      task,
      choose,
    )
  }
  return { navigate, current, bookmark, restore, help, priority, snooze }
})()
