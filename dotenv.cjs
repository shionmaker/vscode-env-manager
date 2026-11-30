function entries(source) {
  const assignments = /(?:^|(?<=\n))[\t \uFEFF]*(?:export[\t ]+)?([A-Za-z_][A-Za-z0-9_.-]*)[\t ]*=/g
  const result = []
  for (const match of source.matchAll(assignments)) {
    if (match.index < (result.at(-1)?.end ?? 0)) continue
    const afterEquals = match.index + match[0].length
    let start = afterEquals
    while (source[start] === ' ' || source[start] === '\t') start++
    const quote = source[start]
    let end = start
    let quoted = false
    if (quote === '"' || quote === "'" || quote === '`') {
      for (let i = start + 1; i < source.length; i++) {
        if (source[i] === '\\' && (source[i + 1] === quote || source[i + 1] === '\\')) {
          i++
          continue
        }
        if (source[i] === quote) {
          end = i + 1
          quoted = true
          break
        }
      }
    }
    if (!quoted) {
      while (end < source.length && !['#', '\r', '\n'].includes(source[end])) end++
      while (end > start && /[\t ]/.test(source[end - 1])) end--
      if (end === start) start = end = afterEquals
    }
    const raw = source.slice(start, end)
    let value = quoted ? raw.slice(1, -1) : raw
    value = value.replace(/\r\n/g, '\n')
    if (quoted && quote === '"') value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r')
    result.push({ key: match[1], value, offset: match.index, end })
  }
  return result
}

const assignments = source => new Map(entries(source).map(entry => [entry.key, entry]))
const missingKeys = (current, template) => template ? [...template.keys()].filter(key => !current.has(key)) : []
const blankAssignments = (keys, newline) => keys.map(key => key + '=' + newline).join('')

module.exports = { entries, assignments, missingKeys, blankAssignments }
