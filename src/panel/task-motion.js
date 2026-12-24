// A slot keeps its original hit area while its card moves. Crossing a midpoint
// never changes the target under a stationary pointer.
const taskMotion = (() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const easing = 'cubic-bezier(.2, .78, .24, 1)'
  function positions(root) {
    const boxes = new Map()
    for (const row of root.querySelectorAll('[data-task]')) {
      const box = row.getBoundingClientRect()
      if (box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth)
        boxes.set(row.dataset.task, box)
    }
    return boxes
  }

  // Use the card's last painted position, including interrupted transitions.
  // This also covers keyboard moves and a server rejecting a drop.
  function settle(root, before, picked) {
    if (!before?.size || document.hidden) return
    const runs = []
    const after = positions(root)
    for (const row of root.querySelectorAll('[data-task]')) {
      const old = before.get(row.dataset.task)
      const box = after.get(row.dataset.task)
      if (!old || !box) continue
      const dx = old.left - box.left,
        dy = old.top - box.top
      const landing = picked === row.dataset.task
      if (!landing && (reduced.matches || Math.abs(dx) + Math.abs(dy) < 1)) continue
      if (Math.abs(dy) > innerHeight || Math.abs(dx) > innerWidth) continue
      const start = reduced.matches ? { opacity: 0.75 } : { transform: `translate(${dx}px, ${dy}px)` }
      if (landing && !reduced.matches) {
        start.boxShadow = '0 6px 18px #0002'
        start.borderRadius = '8px'
        start.backgroundColor = 'color-mix(in srgb, var(--blue) 9%, var(--bg))'
        row.style.zIndex = '1'
      }
      const motion = row.animate([start, {}], {
        duration: reduced.matches ? 100 : landing ? 200 : 165,
        easing,
      })
      runs.push(
        motion.finished
          .catch(() => {})
          .then(() => {
            if (landing) row.style.removeProperty('z-index')
          }),
      )
    }
    if (runs.length)
      return Promise.race([Promise.all(runs), new Promise((resolve) => setTimeout(resolve, 260))])
  }

  function lift(source, startX, startY) {
    const slot = source.parentElement
    const rect = source.getBoundingClientRect()
    const card = source.cloneNode(true)
    card.removeAttribute('data-task')
    card.querySelectorAll('[data-action]').forEach((el) => el.removeAttribute('data-action'))
    card.inert = true
    card.setAttribute('aria-hidden', 'true')
    card.classList.add('task-float')
    const board = source.closest('.board')
    if (board) card.classList.add('board-card')
    // Add breathing room around list rows without shifting the text or wrapping the title.
    const inset = board ? 0 : 5
    card.style.width = rect.width + inset * 2 + 'px'
    document.body.append(card)
    const gripX = startX - rect.left + inset
    const gripY = Math.min(startY - rect.top, card.offsetHeight - 8)
    let offsets = new Map()
    let anchor, below
    function follow(x, y, compact) {
      // Keep the project, date or stationary insertion marker visible.
      const small = reduced.matches || !!compact
      card.classList.toggle('compact', small)
      const left = small
        ? Math.max(5, document.body.clientWidth - card.offsetWidth - 10)
        : Math.max(3, Math.min(x - gripX, innerWidth - rect.width - inset * 2 - 3))
      const top = small
        ? y + card.offsetHeight + 15 < innerHeight
          ? y + 12
          : y - card.offsetHeight - 12
        : y - gripY
      card.style.transform = `translate3d(${left}px,${top}px,0)`
    }
    function preview(target, after) {
      const next = target?.closest('.task-slot')
      if (next === anchor && after === below) return
      anchor = next
      below = after
      const shifts = new Map()
      if (next && next.parentElement === slot.parentElement && !reduced.matches) {
        const original = slot.getBoundingClientRect(),
          dest = next.getBoundingClientRect()
        const edge = after ? dest.bottom : dest.top
        const down = edge > original.top
        shifts.set(source, edge - (down ? original.bottom : original.top))
        const first = down ? slot.nextElementSibling : after ? next.nextElementSibling : next
        const stop = down ? (after ? next.nextElementSibling : next) : slot
        for (let node = first; node && node !== stop; node = node.nextElementSibling) {
          const row = node.querySelector('[data-task]')
          if (row) shifts.set(row, down ? -original.height : original.height)
        }
      }
      for (const row of offsets.keys()) if (!shifts.has(row)) row.style.removeProperty('translate')
      for (const [row, delta] of shifts) {
        if (offsets.get(row) !== delta) row.style.translate = '0 ' + delta + 'px'
      }
      offsets = shifts
    }
    function release(root, accepted, destination) {
      const before = positions(root)
      const dropBox = card.getBoundingClientRect()
      document.body.classList.remove('dragging-task')
      const group = destination?.closest('[data-group]')
      const external = accepted && !anchor && (!group || !group.querySelector('.task-slot,.drop-space'))
      if (accepted && anchor) {
        if (below) anchor.after(slot)
        else anchor.before(slot)
      } else if (accepted && group && !external) {
        group.append(slot)
        const empty = group.querySelector('.drop-space')
        if (empty) empty.hidden = true
      }
      for (const row of offsets.keys()) row.style.removeProperty('translate')
      source.classList.remove('lifted')
      if (external) {
        source.classList.add('sending')
        const exit = card.animate([{ opacity: 0.86 }, { opacity: 0 }], { duration: 120, easing })
        exit.finished.then(
          () => card.remove(),
          () => card.remove(),
        )
        return
      }
      before.set(source.dataset.task, { left: dropBox.left + inset, top: dropBox.top })
      card.remove()
      return settle(root, before, source.dataset.task)
    }
    return { follow, preview, release }
  }
  return { lift, positions, settle }
})()
