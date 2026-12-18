import { constants } from 'node:fs'
import { createHash } from 'node:crypto'
import { open, readdir, realpath } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { parse } from 'yaml'
import type { AgentList } from '../shared/types.js'
import { AppError } from './schema.js'

const suffix = '.agent.md'
const ignored = new Set(['.git', '.playbook', 'node_modules', '.cache', '.venv', 'dist', 'build', 'coverage'])
const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

export function agentHash(text: string) {
  return createHash('sha256').update(text).digest('hex').slice(0, 10)
}

export function stripFrontmatter(text: string) {
  return text.replace(frontmatter, '').replace(/^\r?\n/, '')
}

export function parseAgent(text: string) {
  try {
    const header = text.match(frontmatter)
    const meta = header && parse(header[1], { maxAliasCount: 0 })
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new Error()
    const name = meta.name ?? ''
    if (typeof name !== 'string' || (name && !name.trim()) || /[\/\r\n]/.test(name)) throw new Error()
    return {
      text,
      hash: agentHash(text),
      name,
      tools: meta.tools as unknown,
      description: typeof meta.description === 'string' ? meta.description.trim() : '',
    }
  } catch {
    throw new AppError('Vérifiez l’en-tête YAML de votre fichier .agent.md (name, description et tools).')
  }
}

export class AgentCatalog {
  private readonly data: string
  readonly linked: string | null

  constructor(
    private readonly root: string,
    dataDir: string,
    linked: string | null = null,
  ) {
    this.data = relative(root, dataDir)
    const local = linked && relative(root, linked)
    this.linked = local && !this.excluded(local) ? local : linked
  }

  private excluded(source: string) {
    const parts = source.split('/')
    if (parts.some((part) => part === '..' || ignored.has(part))) return true
    if (!this.data) return parts[0] === 'books' || parts[0] === 'runs'
    return source === this.data || source.startsWith(this.data + '/')
  }

  private resolveSource(source: string) {
    const path = resolve(this.root, source)
    const local = relative(this.root, path)
    const explicit = source === this.linked
    // Playbooks created with older versions of --agent store absolute paths.
    if (
      !source.endsWith(suffix) ||
      /[\x00-\x1f]/.test(source) ||
      (!explicit && ((source !== local && source !== path) || this.excluded(local)))
    )
      throw new AppError('Choisissez un fichier .agent.md du dépôt ou indiquez son chemin avec --agent.')
    return { path, explicit }
  }

  // Only --agent can grant access to a file outside the directory where serve started.
  async read(source: string) {
    const { path, explicit } = this.resolveSource(source)
    try {
      if (!explicit && (await realpath(path)) !== path) throw new AppError('Lien symbolique non autorisé.')
      const file = await open(
        path,
        constants.O_RDONLY | constants.O_NONBLOCK | (explicit ? 0 : constants.O_NOFOLLOW),
      )
      try {
        const stat = await file.stat()
        if (!stat.isFile() || stat.size > 128000)
          throw new AppError('Le fichier agent est absent ou dépasse 128 ko.')
        return parseAgent(await file.readFile('utf8'))
      } finally {
        await file.close()
      }
    } catch (e) {
      if (e instanceof AppError) throw e
      throw new AppError('Fichier agent inaccessible. Actualisez la liste ou choisissez un autre agent.')
    }
  }

  async write(source: string, text: string, expectedHash: string) {
    if (Buffer.byteLength(text, 'utf8') > 128000)
      throw new AppError('Le fichier agent ne peut pas dépasser 128 ko.')
    const parsed = parseAgent(text)
    const { path, explicit } = this.resolveSource(source)
    try {
      if (!explicit && (await realpath(path)) !== path) throw new AppError('Lien symbolique non autorisé.')
      const file = await open(
        path,
        constants.O_RDWR | constants.O_NONBLOCK | (explicit ? 0 : constants.O_NOFOLLOW),
      )
      try {
        const stat = await file.stat()
        if (!stat.isFile() || stat.size > 128000)
          throw new AppError('Le fichier agent est absent ou dépasse 128 ko.')
        const current = await file.readFile('utf8')
        const full = createHash('sha256').update(current).digest('hex')
        if (!full.startsWith(expectedHash) || (expectedHash.length !== 10 && expectedHash.length !== 64))
          throw new AppError(
            'Le fichier a été modifié ailleurs depuis sa lecture. Rechargez-le avant d’enregistrer.',
            409,
          )
        const buf = Buffer.from(text, 'utf8')
        await file.truncate(0)
        await file.write(buf, 0, buf.length, 0)
        return parsed
      } finally {
        await file.close()
      }
    } catch (e) {
      if (e instanceof AppError) throw e
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
        throw new AppError('Impossible d’écrire dans ce fichier agent (permissions insuffisantes).', 403)
      throw new AppError('Fichier agent inaccessible. Actualisez la liste ou choisissez un autre agent.')
    }
  }

  async list(): Promise<AgentList> {
    const agents: AgentList['agents'] = []
    const skipped: AgentList['skipped'] = []
    const add = async (source: string) => {
      try {
        const { name, description } = await this.read(source)
        agents.push({ source, name: name || basename(source, suffix), description })
      } catch (e) {
        if (!(e instanceof AppError)) throw e
        skipped.push({ source, message: e.message })
      }
    }
    const visit = async (dir: string) => {
      const entries = await readdir(join(this.root, dir), { withFileTypes: true }).catch(() => {
        skipped.push({ source: dir || '.', message: 'Dossier inaccessible.' })
        return []
      })
      for (const entry of entries) {
        const source = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (!this.excluded(source)) await visit(source)
        } else if (entry.isFile() && entry.name.endsWith(suffix) && source !== this.linked) {
          await add(source)
        }
      }
    }
    await visit('')
    if (this.linked) await add(this.linked)
    agents.sort((a, b) => a.name.localeCompare(b.name, 'fr') || a.source.localeCompare(b.source, 'fr'))
    return { agents, linked: this.linked, skipped }
  }
}
