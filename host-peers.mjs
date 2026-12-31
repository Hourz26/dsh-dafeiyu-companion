import fs from 'node:fs'
import path from 'node:path'
import { createRequire, registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'

const installed = Symbol.for('dsh-dafeiyu-companion.host-peer-resolution')

export function installHostPeerResolution() {
  if (globalThis[installed]) return globalThis[installed]
  const locations = []
  const add = file => {
    if (typeof file !== 'string' || !path.isAbsolute(file)) return
    try {
      if (fs.statSync(file).isFile()) locations.push(file)
    } catch {}
  }
  add(process.argv[1])
  const resources = [
    process.resourcesPath,
    process.platform === 'darwin'
      ? path.resolve(path.dirname(process.execPath), '../Resources')
      : path.join(path.dirname(process.execPath), 'resources'),
  ]
  for (const root of resources.filter(Boolean)) {
    add(path.join(root, 'app.asar', 'dsh', 'package.json'))
    add(path.join(root, 'app', 'dsh', 'package.json'))
  }
  const hostRequires = [...new Set(locations)].map(file => createRequire(pathToFileURL(file)))
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context)
      } catch (error) {
        if (error?.code !== 'ERR_MODULE_NOT_FOUND' || !/^@deepseek-ai\/(?:dsh-[a-z0-9-]+|cordis)(?:\/|$)/.test(specifier)) {
          throw error
        }
        for (const hostRequire of hostRequires) {
          let target
          try { target = hostRequire.resolve(specifier) } catch { continue }
          return nextResolve(pathToFileURL(target).href, context)
        }
        throw error
      }
    },
  })
  globalThis[installed] = hook
  return hook
}

installHostPeerResolution()
