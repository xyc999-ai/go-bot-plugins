import { mkdir, lstat, readlink, symlink, chmod, rmdir } from 'node:fs/promises'
import path from 'node:path'

export function nativeDirectory() {
  return path.join(process.env.HOME || '/root', '.config', 'gh')
}

export async function prepareCredentials() {
  const native = nativeDirectory()
  const directory = path.resolve(process.env.DSH_HOME || '/root/harness/.dsh', 'credentials', 'github')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  if (!(await lstat(directory)).isDirectory()) throw new Error('The persistent GitHub credential directory is not a directory.')
  await chmod(directory, 0o700)
  await mkdir(path.dirname(native), { recursive: true, mode: 0o700 })
  try {
    const info = await lstat(native)
    if (info.isDirectory()) {
      try { await rmdir(native) } catch { throw new Error('Refusing to replace an existing GitHub CLI configuration directory.') }
      await symlink(directory, native, 'dir')
    } else if (!info.isSymbolicLink() || path.resolve(path.dirname(native), await readlink(native)) !== directory) {
      throw new Error('Refusing to replace an unrelated GitHub CLI configuration location.')
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    await symlink(directory, native, 'dir')
  }
  return directory
}
