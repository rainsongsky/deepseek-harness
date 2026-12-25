import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { userWorkspacePaths } from '../src/user-workspace-paths.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe('userWorkspacePaths', () => {
  it('allocates a stable, separate account root for each tenant', async () => {
    const documentsDirectory = await mkdtemp(join(tmpdir(), 'dsh-user-workspace-paths-'))
    roots.push(documentsDirectory)
    const signal = new AbortController().signal

    const first = await userWorkspacePaths(documentsDirectory, 'u2', 'tenant-a', 'https://work.example', signal)
    const repeated = await userWorkspacePaths(documentsDirectory, 'u2', 'tenant-a', 'https://work.example', signal)
    const second = await userWorkspacePaths(documentsDirectory, 'u2', 'tenant-b', 'https://work.example', signal)
    const anotherOrigin = await userWorkspacePaths(documentsDirectory, 'u2', 'tenant-a', 'https://other.example', signal)

    expect(repeated).toEqual(first)
    expect(first.root).not.toBe(second.root)
    expect(first.defaultPath).not.toBe(second.defaultPath)
    expect(first.root).not.toBe(anotherOrigin.root)
    expect(first.defaultPath).toContain(join('accounts', ''))
    expect(first.defaultPath.endsWith(join('default-workspace'))).toBe(true)
  })
})
