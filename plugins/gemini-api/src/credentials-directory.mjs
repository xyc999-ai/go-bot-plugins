import { mkdir, lstat, readlink, symlink, chmod, rmdir } from 'node:fs/promises'
import path from 'node:path'

export async function nativeDirectory(id, nativePath) {
  const root = path.resolve(process.env.DSH_HOME || '/root/harness/.dsh', 'credentials', id)
  await mkdir(root,{recursive:true,mode:0o700}); await chmod(root,0o700)
  await mkdir(path.dirname(nativePath),{recursive:true,mode:0o700})
  try {
    const info = await lstat(nativePath)
    if(info.isDirectory()) {
      // Some official CLI version checks create an empty default directory.
      // rmdir is atomic and refuses nonempty directories; never move/delete
      // unknown credential data to make activation appear successful.
      try { await rmdir(nativePath) } catch { throw new Error(`Refusing to replace an existing native credential location: ${nativePath}`) }
      await symlink(root,nativePath,'dir')
    } else if (!info.isSymbolicLink() || path.resolve(path.dirname(nativePath),await readlink(nativePath)) !== root) throw new Error(`Refusing to replace an existing native credential location: ${nativePath}`)
  } catch (error) {
    if(error.code !== 'ENOENT') throw error
    await symlink(root,nativePath,'dir')
  }
  return root
}

export async function prepareCredentials() {
  return nativeDirectory('gemini-api', path.join(process.env.HOME || '/root', '.config', 'gemini-api'))
}
