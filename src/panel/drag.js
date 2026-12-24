// Use pointer capture so dragging never exports private task text to another app.
function watchDrag({ root, enabled, plan, commit, projects }) {
  let state,
    frame,
    suppressClick = false
  const selector = '[data-task],[data-project],[data-section]'
  const title = (row) => row.querySelector('.title, .name, [data-action="group"]')?.textContent.trim()
  const one = (row) =>
    row.dataset.project ? '[data-project]' : row.dataset.section ? '[data-section]' : '[data-task]'
  function clear(accepted = false) {
    if (!state) return
    const { source, pointer, ghost, targets, indicator, motion } = state
    state = null
    cancelAnimationFrame(frame)
    if (root.hasPointerCapture(pointer)) root.releasePointerCapture(pointer)
    const landing = motion?.release(root, accepted === true, indicator)
    source.classList.remove('lifted')
    indicator?.removeAttribute('data-drop')
    ghost?.remove()
    targets?.remove()
    document.body.classList.remove('dragging', 'dragging-task')
    if (ghost || motion) suppressClick = true
    return landing
  }
  function begin() {
    const { source, pointer } = state
    root.setPointerCapture(pointer)
    document.body.classList.add('dragging')
    if (source.dataset.task) {
      state.motion = taskMotion.lift(source, state.startX, state.startY)
      document.body.classList.add('dragging-task')
      const targets = (state.targets = document.createElement('aside'))
      targets.className = 'destinations'
      targets.hidden = true
      targets.innerHTML = projects()
      document.body.append(targets)
    } else {
      const ghost = (state.ghost = document.createElement('div'))
      ghost.className = 'ghost'
      ghost.textContent = title(source)
      document.body.append(ghost)
    }
    source.classList.add('lifted')
    frame = requestAnimationFrame(scrollEdges)
  }

  function scrollEdges() {
    const { x, y, targets } = state
    const edge = (pos, min, max) => (pos < min + 28 ? -8 : pos > max - 28 ? 8 : 0)
    const board = root.querySelector('.board')
    const scrollY = window.scrollY,
      boardX = board?.scrollLeft,
      trayY = targets?.scrollTop
    if (x > 0 && y > 0 && x < innerWidth && y < innerHeight) {
      if (targets && !targets.hidden) {
        const rect = targets.getBoundingClientRect()
        targets.scrollTop += edge(y, rect.top, rect.bottom)
      } else {
        const bottom = document.getElementById('shortcut-hints').getBoundingClientRect().top
        if (y > 46) window.scrollBy(0, edge(y, 46, bottom))
        if (board) {
          const rect = board.getBoundingClientRect()
          if (y > rect.top && y < rect.bottom) board.scrollLeft += edge(x, rect.left, rect.right)
        }
      }
      if (window.scrollY !== scrollY || board?.scrollLeft !== boardX || targets?.scrollTop !== trayY)
        preview()
    }
    frame = requestAnimationFrame(scrollEdges)
  }

  function preview() {
    const { x, y, ghost, targets, source, indicator, motion } = state
    const hit = document.elementFromPoint(x, y)
    if (targets) {
      if (hit?.closest('header')) targets.hidden = false
      else if (!targets.contains(hit)) targets.hidden = true
      motion.follow(x, y, !targets.hidden || hit?.closest('[data-action="day"]'))
    } else {
      const top = y + 50 > innerHeight ? y - 46 : y + 14
      ghost.style.transform = `translate(${Math.min(x + 9, innerWidth - ghost.offsetWidth - 8)}px,${top}px)`
    }
    const slot = motion && hit?.closest('.task-slot')
    const row = slot ? slot.querySelector('[data-task]') : hit?.closest(one(source))
    const target = row || (motion && hit?.closest('[data-to-project], [data-action="day"], [data-group]'))
    const horizontal = source.dataset.section && source.closest('.board')
    const rect = (slot || target)?.getBoundingClientRect()
    const after = rect && (horizontal ? x > rect.left + rect.width / 2 : y > rect.top + rect.height / 2)
    if (state.target === target && state.after === after) return
    state.target = target
    state.after = after
    indicator?.removeAttribute('data-drop')
    state.indicator = null
    const change = target && target !== source ? plan(source, target, after) : null
    state.change = change
    const line = row && change?.action === 'position'
    motion?.preview(line ? row : null, after)
    if (!change || change.error) return
    const mark = (state.indicator = horizontal
      ? target.closest('.group')
      : row && !line
        ? target.closest('.group')
        : target)
    mark.dataset.drop = !line ? 'inside' : horizontal ? (after ? 'right' : 'left') : after ? 'below' : 'above'
  }

  document.addEventListener('pointerdown', (e) => {
    suppressClick = false
    if (!root.contains(e.target)) return
    if (!e.isPrimary || e.button !== 0 || !enabled() || e.target.closest('.circle,.icon')) return
    const source = e.target.closest(selector)
    if (!source || (e.pointerType === 'touch' && !e.target.closest('.grip'))) return
    clear()
    state = { source, pointer: e.pointerId, startX: e.clientX, startY: e.clientY }
  })
  document.addEventListener('pointermove', (e) => {
    if (state?.pointer !== e.pointerId) return
    if (!(e.buttons & 1)) return clear()
    state.x = e.clientX
    state.y = e.clientY
    if (!state.ghost && !state.motion) {
      if (Math.hypot(state.x - state.startX, state.y - state.startY) < 6) return
      if (!enabled() || !state.source.isConnected) return clear()
      begin()
    }
    e.preventDefault()
    preview()
  })
  document.addEventListener('pointerup', (e) => {
    if (state?.pointer !== e.pointerId) return
    if (!state.ghost && !state.motion) return clear()
    state.x = e.clientX
    state.y = e.clientY
    preview()
    const { source, change } = state
    const apply = change && enabled()
    const landing = clear(Boolean(apply && !change.error))
    if (apply) commit(change, source, false, landing)
  })
  document.addEventListener(
    'click',
    (e) => {
      if (!suppressClick || e.detail === 0) return
      e.preventDefault()
      e.stopImmediatePropagation()
    },
    true,
  )
  root.addEventListener('lostpointercapture', (e) => {
    if (state?.pointer === e.pointerId) clear()
  })
  document.addEventListener('pointercancel', clear)
  window.addEventListener('blur', clear)
  document.addEventListener('visibilitychange', clear)
  document.addEventListener(
    'keydown',
    (e) => {
      if (state) {
        e.preventDefault()
        if (e.key === 'Escape') clear()
        return
      }
      if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key) || !enabled()) return
      const source = e.target.closest(selector)
      if (!source || e.target.closest('.circle, .icon')) return
      e.preventDefault()
      const scope = source.dataset.task ? source.closest('.group') : root
      const rows = [...scope.querySelectorAll(one(source))]
      const after = e.key === 'ArrowDown'
      const target = rows[rows.indexOf(source) + (after ? 1 : -1)]
      if (!target) return
      const change = plan(source, target, after)
      if (change && !change.move && change.action !== 'move') commit(change, source, true)
    },
    true,
  )
  return () => Boolean(state)
}
