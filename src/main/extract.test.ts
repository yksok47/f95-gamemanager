import { execFileSync } from 'child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { path7za } from '7zip-bin'
import { describe, expect, test } from 'bun:test'
import { extractArchive } from './extract'

async function extractFixture(
  files: string[],
  check: (dest: string) => Promise<void>
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'extract-'))
  try {
    const source = join(root, 'source')
    for (const file of files) {
      const path = join(source, file)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, file)
    }
    const archive = join(root, 'game.zip')
    execFileSync(path7za, ['a', archive, '.'], { cwd: source, stdio: 'ignore' })
    const dest = join(root, 'dest')
    await extractArchive(archive, dest)
    await check(dest)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe('extractArchive', () => {
  test('unwraps nested folders that share the same name', async () => {
    await extractFixture(['Game-pc/Game-pc/Game.exe', 'Game-pc/Game-pc/game/script.rpy'], async (dest) => {
      expect((await readdir(dest)).sort()).toEqual(['Game.exe', 'game'])
      expect(await readFile(join(dest, 'game', 'script.rpy'), 'utf8')).toBe(
        'Game-pc/Game-pc/game/script.rpy'
      )
    })
  })

  test('keeps a file that shares its wrapper folder name', async () => {
    await extractFixture(['Demo/Demo', 'Demo/data.bin'], async (dest) => {
      expect((await readdir(dest)).sort()).toEqual(['Demo', 'data.bin'])
      expect(await readFile(join(dest, 'Demo'), 'utf8')).toBe('Demo/Demo')
    })
  })

  test('unwraps nested folders with different names', async () => {
    await extractFixture(['Outer/Inner/Game.exe', 'Outer/Inner/game/script.rpy'], async (dest) => {
      expect((await readdir(dest)).sort()).toEqual(['Game.exe', 'game'])
    })
  })

  test('keeps a lone game folder in place', async () => {
    await extractFixture(['game/script.rpy'], async (dest) => {
      expect(await readdir(dest)).toEqual(['game'])
    })
  })
})
