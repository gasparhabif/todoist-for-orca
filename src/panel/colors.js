// Todoist accepts both names and numeric IDs. Colors start at ID 30.
const colors = [
  ['berry_red', 'B8255F'],
  ['red', 'DC4C3E'],
  ['orange', 'C77100'],
  ['yellow', 'B29104'],
  ['olive_green', '949C31'],
  ['lime_green', '65A33A'],
  ['green', '369307'],
  ['mint_green', '42A393'],
  ['teal', '148FAD'],
  ['sky_blue', '319DC0'],
  ['light_blue', '6988A4'],
  ['blue', '4180FF'],
  ['grape', '692EC2'],
  ['violet', 'CA3FEE'],
  ['lavender', 'A4698C'],
  ['magenta', 'E05095'],
  ['salmon', 'C9766F'],
  ['charcoal', '808080'],
  ['grey', '999999'],
  ['taupe', '8F7A69'],
].map(([key, hex], i) => ({
  id: i + 30,
  key,
  hex: '#' + hex,
  name: (key[0].toUpperCase() + key.slice(1)).replaceAll('_', ' '),
}))

function projectColor(p) {
  return colors.find((c) => c.key === p?.color || String(c.id) === String(p?.color)) ?? colors[17]
}

function projectMark(p, size = 18) {
  if (p?.inbox_project || p?.is_inbox_project) return icon('inbox', size)
  return icon('hash', size)
    .replace('stroke="currentColor"', `stroke="${projectColor(p).hex}"`)
    .replace('stroke-width="1.7"', 'stroke-width="2.5"')
}

function palette(p) {
  const selected = projectColor(p)
  return `<fieldset class="palette"><legend>Project color</legend>
    <div class="swatches">${colors
      .map(
        (c) => `<label title="${c.name}">
    <input type="radio" name="color" value="${c.id}" aria-label="${c.name}" ${c === selected ? 'checked' : ''}>
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="${c.hex}"/><path fill="none" stroke="white" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 12l3 3 7-7"/></svg></label>`,
      )
      .join('')}</div>
    <output class="muted" id="colorName">${selected.name}</output></fieldset>`
}
