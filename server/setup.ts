import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createWriteStream } from 'node:fs'
import { access, mkdir, rename, rm } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { execFileSync } from 'node:child_process'

const release = '0.42.6'
const binaries: Record<string, [string, string]> = {
  x64: ['amd64', 'fd64dfc85b4b199fd034b6a53a1846c2b1e08784ed2b767e576529ea92f19451'],
  arm64: ['arm64', '49e9675b46bfaf79b6628bb6d5085a8b80c9c27d8c6736d8a5b092bec2b4d2dd'],
}

export async function ensureWaza() {
  const dir = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'playbook', 'waza-' + release)
  const bin = process.env.WAZA_BIN ? resolve(process.env.WAZA_BIN) : join(dir, 'waza')
  if (!process.env.WAZA_BIN) {
    try {
      await access(bin)
    } catch {
      const binary = binaries[process.arch]
      if (!binary || process.platform !== 'linux')
        throw new Error('Utilisez WAZA_BIN pour indiquer le chemin de Waza sur cette plateforme.')
      const [arch, digest] = binary
      console.log('Installation de Waza ' + release + ' dans ' + dir + '…')
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const temp = bin + '.' + randomUUID()
      try {
        const response = await fetch(
          'https://github.com/microsoft/waza/releases/download/v' + release + '/waza-linux-' + arch,
          { signal: AbortSignal.timeout(180000) },
        )
        if (!response.ok || !response.body)
          throw new Error('Téléchargement de Waza impossible (HTTP ' + response.status + ').')
        const hash = createHash('sha256')
        await pipeline(
          response.body,
          async function* (source) {
            for await (const block of source) {
              hash.update(block)
              yield block
            }
          },
          createWriteStream(temp, { flags: 'wx', mode: 0o700 }),
        )
        if (hash.digest('hex') !== digest) throw new Error('Empreinte SHA-256 de Waza incorrecte.')
        await rename(temp, bin)
      } finally {
        await rm(temp, { force: true })
      }
    }
  }
  const version = execFileSync(bin, ['--version'], {
    encoding: 'utf8',
    timeout: 7000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
  if (version !== 'waza version ' + release)
    throw new Error('Waza ' + release + ' requis. Version détectée : ' + version)
  return { bin, version: release }
}
