import { describe, expect, test } from 'bun:test'
import { engineFromPrefixIds, gameStatusFlags, prefixIdsNamed } from './prefixes'

describe('gameStatusFlags', () => {
  test('reads status from F95 prefix ids without a live catalog', () => {
    expect(gameStatusFlags([3, 18])).toEqual({ completed: true, abandoned: false, onHold: false })
    expect(gameStatusFlags([7, 22])).toEqual({ completed: false, abandoned: true, onHold: false })
    expect(gameStatusFlags([14, 20])).toEqual({ completed: false, abandoned: false, onHold: true })
    expect(gameStatusFlags([7, 13])).toEqual({ completed: false, abandoned: false, onHold: false })
  })
})

describe('prefixIdsNamed', () => {
  test('returns the status prefix ids', () => {
    expect(prefixIdsNamed([], 'completed')).toEqual([18])
    expect(prefixIdsNamed([], 'abandoned')).toEqual([22])
    expect(prefixIdsNamed([], 'onHold')).toEqual([20])
  })
})

describe('engineFromPrefixIds', () => {
  test('reads the engine from F95 prefix ids without a live catalog', () => {
    expect(engineFromPrefixIds([7, 13])).toBe("Ren'Py")
    expect(engineFromPrefixIds([3, 18])).toBe('Unity')
    expect(engineFromPrefixIds([2])).toBe('RPG Maker')
    expect(engineFromPrefixIds([4])).toBe('HTML')
    expect(engineFromPrefixIds([31])).toBe('Unreal')
    expect(engineFromPrefixIds([116, 22])).toBe('Godot')
    expect(engineFromPrefixIds([13])).toBe('VN')
    expect(engineFromPrefixIds([14])).toBe('')
  })
})
