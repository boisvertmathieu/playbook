import { z } from 'zod'
import { definitions, graderTypes, newGrader } from '../shared/graders.js'
import type { Book } from '../shared/types.js'

export class AppError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message)
  }
}

const line = (length: number) =>
  z
    .string()
    .max(length)
    .regex(/^[^\x00-\x1f]*$/)
export const modelId = z
  .string()
  .max(200)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9.:_/+-]*$/)
export const id = z.uuid()
export const provider = z.enum(['copilot', 'ollama'])
export const grader = z
  .strictObject({
    type: z.enum(graderTypes),
    config: z.record(z.string(), z.string().max(16000)),
  })
  .refine(
    ({ type, config }) =>
      Object.entries(config).every(([key, value]) => {
        const field = definitions[type].fields.find((f) => f.key === key)
        return field && (!field.options || Object.hasOwn(field.options, value))
      }),
    'Champ inconnu ou option incorrecte pour ce grader.',
  )

export const tag = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^\x00-\x1f,]+$/)
export const graderList = z.array(grader).min(1).max(12)
export const sharedGraderList = z.array(grader).max(12)
export const scenario = z.object({
  id,
  name: line(140),
  prompt: z.string().max(16000),
  graders: graderList,
  tags: z.array(tag).max(10).optional(),
  enabled: z.boolean().optional(),
})

// Upgrade old drafts and historical snapshots in memory. Only an edit rewrites the file.
const savedScenario = z.union([
  scenario,
  scenario
    .omit({ graders: true })
    .extend({
      graders: z.never().optional(),
      criterion: z.string().max(8000),
      contains: z.string().max(2000),
    })
    .transform(({ criterion, contains, ...row }) => {
      const graders = [newGrader('prompt', { criterion })]
      if (contains.trim()) graders.push(newGrader('text', { contains: contains.trim() }))
      return { ...row, graders }
    }),
])
function unique(list: string[]) {
  return new Set(list).size === list.length
}

export const bookSchema: z.ZodType<Book> = z.object({
  id,
  name: line(100).trim().min(1),
  description: line(240),
  source: line(4096).nullable(),
  instructions: z.string().max(64000),
  provider,
  model: modelId.or(z.literal('')),
  judges: z
    .array(modelId.or(z.literal('')))
    .max(5)
    .refine(unique),
  trials: z.int().min(1).max(10),
  timeout: z.int().min(15).max(1800),
  parallel: z.boolean().optional(),
  workers: z.int().min(1).max(8).optional(),
  graders: sharedGraderList.optional(),
  scenarios: z
    .array(savedScenario)
    .max(100)
    .refine((items) => unique(items.map((s) => s.id))),
})
export const writeSchema = z.object({ book: bookSchema, revision: z.int().nonnegative() })
export const generateSchema = z
  .object({
    provider,
    model: modelId,
    instructions: z.string().max(128000),
    goal: z.string().trim().max(4000),
    count: z.int().min(1).max(10),
    keep: z.boolean().default(false),
    graders: graderList.default([newGrader('prompt')]),
    message: z.string().trim().min(1).max(16000).optional(),
    description: line(240).optional(),
  })
  .refine(
    (input) => (input.message ? input.count === 1 : !!input.goal),
    'Indiquez un objectif ou un message à évaluer.',
  )

export const generatePlaybookSchema = z.object({
  provider,
  model: modelId,
  instructions: z.string().trim().min(1).max(128000),
  goal: z.string().trim().max(4000).default(''),
  count: z.int().min(2).max(10).default(5),
  hasTools: z.boolean().default(false),
})

export const improveAgentSchema = z.object({
  provider,
  model: modelId,
  agent: z.string().trim().min(1).max(128000),
  hasFrontmatter: z.boolean().default(false),
  note: z.string().trim().max(4000).optional(),
  passedNames: z.array(line(140)).max(50).optional(),
  failures: z
    .array(
      z.object({
        name: line(140),
        prompt: z.string().max(16000),
        response: z.string().max(16000),
        verdicts: z
          .array(
            z.object({
              name: z.string().max(120),
              type: z.string().max(60),
              passed: z.boolean(),
              feedback: z.string().max(4000),
            }),
          )
          .max(30),
      }),
    )
    .min(1)
    .max(10),
})

export const agentWriteSchema = z.object({
  source: line(4096).min(1),
  text: z.string().max(128000),
  expectedHash: z.string().regex(/^[0-9a-f]{10,64}$/),
})

export const runStartSchema = z.object({
  revision: z.int().positive(),
  scenario: id.optional(),
  scenarios: z.array(id).min(1).max(100).refine(unique).optional(),
  models: z.array(modelId).min(1).max(4).refine(unique).optional(),
  label: line(80).trim().optional(),
})

export const runPatchSchema = z.object({
  label: line(80).trim().nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
  pinned: z.boolean().optional(),
})

export const regradeSchema = z.object({
  revision: z.int().positive(),
  label: line(80).trim().optional(),
})

export const importSchema = z.object({
  name: line(100).trim().optional(),
  data: z.string().min(1).max(3_600_000),
})
