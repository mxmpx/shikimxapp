import { describe, expect, it } from 'vitest'
import { formatKind, formatStatus, pluralize } from '../utils/formatters'

describe('formatters', () => {
  it('pluralizes Russian nouns accurately', () => {
    expect(pluralize(1, 'серия', 'серии', 'серий')).toBe('1 серия')
    expect(pluralize(2, 'серия', 'серии', 'серий')).toBe('2 серии')
    expect(pluralize(5, 'серия', 'серии', 'серий')).toBe('5 серий')
    expect(pluralize(11, 'серия', 'серии', 'серий')).toBe('11 серий')
    expect(pluralize(21, 'серия', 'серии', 'серий')).toBe('21 серия')
  })

  it('translates Shikimori kinds and statuses to Russian', () => {
    expect(formatKind('tv')).toBe('ТВ')
    expect(formatKind('light_novel')).toBe('Ранобэ')
    expect(formatKind(null, 'Аниме')).toBe('Аниме')
    expect(formatStatus('ongoing')).toBe('Онгоинг')
    expect(formatStatus('watching')).toBe('Смотрю')
  })
})
