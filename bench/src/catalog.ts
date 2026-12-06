/**
 * Forty tools that have nothing to do with the questions. A real server or gateway offers many tools
 * of which a task needs few; without these, "load every definition" and "search for definitions"
 * would be the same thing. Calling one returns an error.
 */
import type { ToolDef } from './data.ts'

const AREAS: [string, string, string[]][] = [
  ['calendar', 'calendar event', ['calendarId', 'start', 'end', 'attendee']],
  ['mail', 'email message', ['folder', 'from', 'subject', 'after']],
  ['drive', 'file in shared storage', ['folderId', 'mimeType', 'owner', 'modifiedAfter']],
  ['repo', 'pull request in a code repository', ['repository', 'author', 'state', 'label']],
  ['deploy', 'deployment of a service', ['service', 'environment', 'version', 'region']],
  ['hr', 'employee record', ['department', 'manager', 'location', 'startedAfter']],
  ['inventory', 'warehouse stock item', ['warehouse', 'sku', 'belowQuantity', 'supplier']],
  ['campaign', 'marketing campaign', ['channel', 'audience', 'startedAfter', 'budgetAbove']],
]

/**
 * More areas of the same shape, for runs that vary how many unrelated tools surround the real ones.
 * The first eight above are the forty tools of the published run and are never reordered.
 */
const MORE_NOUNS: [string, string][] = [
  ['wiki', 'wiki page'], ['chat', 'chat channel message'], ['contract', 'signed contract'], ['vendor', 'vendor record'],
  ['expense', 'expense report'], ['payroll', 'payroll run'], ['asset', 'company asset'], ['room', 'meeting room booking'],
  ['survey', 'survey response'], ['course', 'training course'], ['incident', 'production incident'], ['alert', 'monitoring alert'],
  ['runbook', 'operations runbook'], ['secret', 'stored credential entry'], ['domain', 'registered domain'], ['cert', 'TLS certificate'],
  ['queue', 'message queue'], ['job', 'scheduled job'], ['build', 'CI build'], ['release', 'software release'],
  ['feature', 'feature flag'], ['experiment', 'A/B experiment'], ['dashboard', 'analytics dashboard'], ['report', 'saved report'],
  ['lead', 'sales lead'], ['deal', 'sales deal'], ['quote', 'price quote'], ['shipment', 'outbound shipment'],
  ['return', 'product return'], ['supplier', 'supplier'], ['purchase', 'purchase order'], ['budget', 'department budget'],
]
const MORE: typeof AREAS = MORE_NOUNS.map(([area, noun]) => [area, noun, ['owner', 'status', 'createdAfter', 'tag']])
const VERBS: [string, (noun: string) => string][] = [
  ['list', (n) => `List every ${n} that matches the filters, 50 per page. Returns {items, nextCursor}.`],
  ['get', (n) => `Fetch one ${n} by id with all of its fields.`],
  ['search', (n) => `Full-text search over every ${n}. Returns the ten best matches with a relevance score.`],
  ['create', (n) => `Create a new ${n}. Returns the created record with its id.`],
  ['update', (n) => `Change fields of an existing ${n}. Fields left out keep their value.`],
]

const unrelated = (areas: typeof AREAS): ToolDef[] =>
  areas.flatMap(([area, noun, fields]) =>
  VERBS.map(([verb, describe]) => ({
    name: `${area}_${verb}`,
    description: describe(noun),
    input_schema: {
      type: 'object' as const,
      properties: {
        ...(verb === 'get' || verb === 'update' ? { id: { type: 'string', description: `Id of the ${noun}` } } : {}),
        ...(verb === 'search' ? { query: { type: 'string', description: 'Words to look for' } } : {}),
        ...Object.fromEntries(fields.map((f) => [f, { type: 'string', description: `Filter or value: ${f}` }])),
        ...(verb === 'list' ? { cursor: { type: 'string', description: 'nextCursor of the previous page' } } : {}),
      },
      ...(verb === 'get' || verb === 'update' ? { required: ['id'] } : verb === 'search' ? { required: ['query'] } : {}),
      additionalProperties: false as const,
    },
  })),
  )

export const DISTRACTORS: ToolDef[] = unrelated(AREAS)
/** Every unrelated tool there is: the forty of the published run first, then 160 more. */
export const ALL_DISTRACTORS: ToolDef[] = [...DISTRACTORS, ...unrelated(MORE)]
/** The first `n` unrelated tools. 40 is the published run. */
export const distractors = (n: number): ToolDef[] => ALL_DISTRACTORS.slice(0, n)

/** A definition as one line a program author can read: name(args) and what it returns. */
export function signature(d: ToolDef): string {
  const req = new Set(d.input_schema.required ?? [])
  const args = Object.entries(d.input_schema.properties)
    .map(([k, v]) => {
      const s = v as { type?: string; enum?: string[] }
      return `${k}${req.has(k) ? '' : '?'}: ${s.enum ? s.enum.map((e) => `'${e}'`).join('|') : (s.type ?? 'unknown')}`
    })
    .join(', ')
  return `${d.name}({${args}}) - ${d.description}`
}
