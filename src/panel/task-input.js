// Quick Add sends the original text to Todoist. Use these matches for the local
// preview and to fill the separate fields when the user opens the full form.
const taskInput = (() => {
  const month =
    '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
  const day = '(?:[12]?\\d|3[01])(?:st|nd|rd|th)?'
  const weekday =
    '(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)'
  const clock = '(?:[01]?\\d|2[0-3])(?::[0-5]\\d(?: ?(?:am|pm))?| ?(?:am|pm))'
  const when = [
    'no date|today|tomorrow|tonight|next week|next month',
    'in \\d+ (?:minute|hour|day|week|month|year)s?',
    `every!? (?:(?:\\d+ )?(?:day|week|month|year|weekday)s?|${weekday})`,
    `(?:next |this )?${weekday}`,
    '\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.]\\d{1,2}(?:[/.]\\d{2,4})?',
    `(?:${month}\\.? ${day}|${day} ${month}\\.?)(?:,? \\d{4})?`,
  ].join('|')
  const datePattern = new RegExp(
    `(?<!\\S)(?:on )?((?:${when})(?: (?:at )?${clock})?|(?:at )?${clock})(?!\\S)`,
    'i',
  )
  const priorityPattern = /(?<!\S)(?:p|!!)([1-4])(?!\S)/i

  function parse(text) {
    // Preserve offsets while skipping deadlines, project names and descriptions.
    const visible = text
      .split(/\s+\/\/(?:\s|$)/, 1)[0]
      .replace(/\{[^}]*\}|(?:^|\s)[#@](?:\\ |[^\s])+/g, (token) => ' '.repeat(token.length))
    const date = visible.match(datePattern)
    const priority = visible.match(priorityPattern)
    const content = [date, priority]
      .filter(Boolean)
      .sort((a, b) => b.index - a.index)
      .reduce((value, match) => {
        const before = value.slice(0, match.index)
        const after = value.slice(match.index + match[0].length)
        return before + (/\s$/.test(before) ? after.replace(/^[ \t]/, '') : after)
      }, text)
      .trim()
    return { content, date: date?.[1], priority: priority ? 5 - Number(priority[1]) : null }
  }
  return { parse }
})()
